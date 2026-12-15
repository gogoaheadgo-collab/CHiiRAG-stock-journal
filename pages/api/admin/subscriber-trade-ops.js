import { createClient } from '@supabase/supabase-js'
import { setCors } from '../../../lib/cors'
import { updateMfeMaeForTrade } from '../../../lib/updateTradeMfeMae'
import { autoCloseIfFullySold } from '../../../lib/autoCloseTrade'

const adminSupabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
const ADMIN_EMAIL = 'gogoaheadgo@gmail.com'

// Admin-only: create/edit trades and add/remove sell executions in a subscriber's account.
// Body: { user_id: <subscriber id>, entity: 'trade' | 'execution', ...fields }
//   POST   trade      → new entry      (fields = trade columns)
//   PUT    trade      → edit / close   ({ id, ...updates })
//   DELETE trade      → delete a trade and its sells ({ id })
//   POST   execution  → exit (sell)    ({ trade_id, type, quantity, price, date })
//   DELETE execution  → remove a sell  ({ id })
//   POST   account    → new account    ({ name })
//   PUT    account    → rename         ({ old_name, name }) — its trades and fund flows follow
//   DELETE account    → delete account with all its trades and sells ({ name })
export default async function handler(req, res) {
  setCors(res)
  if (req.method === 'OPTIONS') return res.status(200).end()

  const token = req.headers.authorization?.replace('Bearer ', '')
  if (!token) return res.status(401).json({ error: 'No token' })
  const { data: { user }, error } = await supabase.auth.getUser(token)
  if (error || !user) return res.status(401).json({ error: 'Auth failed' })
  if (user.email !== ADMIN_EMAIL) return res.status(403).json({ error: 'Admin only' })

  // Never let the body override ownership columns
  const { user_id: subscriberId, entity, id, created_at, ...fields } = req.body || {}
  delete fields.user_id
  if (!subscriberId) return res.status(400).json({ error: 'user_id required' })

  if (entity === 'trade') {
    if (req.method === 'POST') {
      const { data, error: e } = await adminSupabase
        .from('trades').insert([{ ...fields, user_id: subscriberId }]).select().single()
      if (e) return res.status(500).json({ error: e.message })
      return res.status(200).json(data)
    }
    if (req.method === 'PUT') {
      if (!id) return res.status(400).json({ error: 'ID required' })
      const { data, error: e } = await adminSupabase
        .from('trades').update(fields).eq('id', id).eq('user_id', subscriberId).select().single()
      if (e) return res.status(500).json({ error: e.message })
      if (fields.status === 'CLOSED' || fields.exit_date) updateMfeMaeForTrade(adminSupabase, data.id)
      return res.status(200).json(data)
    }
    if (req.method === 'DELETE') {
      if (!id) return res.status(400).json({ error: 'ID required' })
      const { data: t } = await adminSupabase.from('trades').select('id').eq('id', id).eq('user_id', subscriberId).single()
      if (!t) return res.status(404).json({ error: 'Trade not found for subscriber' })
      await adminSupabase.from('executions').delete().eq('trade_id', id).eq('user_id', subscriberId)
      const { error: e } = await adminSupabase.from('trades').delete().eq('id', id).eq('user_id', subscriberId)
      if (e) return res.status(500).json({ error: e.message })
      return res.status(200).json({ success: true })
    }
  }

  if (entity === 'account' && req.method === 'POST') {
    const name = String(fields.name || '').trim().toUpperCase()
    if (!name) return res.status(400).json({ error: 'Name required' })
    const { data: dup } = await adminSupabase.from('accounts').select('id').eq('user_id', subscriberId).eq('name', name).maybeSingle()
    if (dup) return res.status(400).json({ error: `Account ${name} already exists` })
    const { data, error: e } = await adminSupabase.from('accounts').insert([{ user_id: subscriberId, name, available_fund: 0 }]).select().single()
    if (e) return res.status(500).json({ error: e.message })
    return res.status(200).json(data)
  }

  if (entity === 'account' && req.method === 'PUT') {
    const oldName = String(fields.old_name || '').trim()
    const name = String(fields.name || '').trim().toUpperCase()
    if (!oldName || !name) return res.status(400).json({ error: 'old_name and name required' })
    if (oldName === name) return res.status(200).json({ success: true })
    const { data: dup } = await adminSupabase.from('accounts').select('id').eq('user_id', subscriberId).eq('name', name).maybeSingle()
    if (dup) return res.status(400).json({ error: `Account ${name} already exists` })
    const { data: acc } = await adminSupabase.from('accounts').select('id').eq('user_id', subscriberId).eq('name', oldName).maybeSingle()
    const steps = [
      acc ? adminSupabase.from('accounts').update({ name }).eq('id', acc.id)
          : adminSupabase.from('accounts').insert([{ user_id: subscriberId, name, available_fund: 0 }]),
      adminSupabase.from('trades').update({ account: name }).eq('user_id', subscriberId).eq('account', oldName),
      adminSupabase.from('fund_flows').update({ account_name: name }).eq('user_id', subscriberId).eq('account_name', oldName),
    ]
    const results = await Promise.all(steps)
    const err = results.slice(0, 2).find(r => r.error)
    if (err) return res.status(500).json({ error: err.error.message })
    return res.status(200).json({ success: true })
  }

  if (entity === 'account' && req.method === 'DELETE') {
    const name = String(fields.name || '').trim()
    if (!name) return res.status(400).json({ error: 'Name required' })
    const { data: tr } = await adminSupabase.from('trades').select('id').eq('user_id', subscriberId).eq('account', name)
    const ids = (tr || []).map(t => t.id)
    if (ids.length) {
      const { error: e1 } = await adminSupabase.from('executions').delete().in('trade_id', ids).eq('user_id', subscriberId)
      if (e1) return res.status(500).json({ error: e1.message })
      const { error: e2 } = await adminSupabase.from('trades').delete().eq('user_id', subscriberId).eq('account', name)
      if (e2) return res.status(500).json({ error: e2.message })
    }
    const { error: e3 } = await adminSupabase.from('accounts').delete().eq('user_id', subscriberId).eq('name', name)
    if (e3) return res.status(500).json({ error: e3.message })
    return res.status(200).json({ success: true, deletedTrades: ids.length })
  }

  if (entity === 'execution') {
    if (req.method === 'POST') {
      const { trade_id, type, quantity, price, date, actual_investment } = fields
      if (!trade_id || !type || !quantity || !price || !date) return res.status(400).json({ error: 'Missing execution fields' })
      // Ensure the trade belongs to this subscriber
      const { data: t } = await adminSupabase.from('trades').select('id').eq('id', trade_id).eq('user_id', subscriberId).single()
      if (!t) return res.status(404).json({ error: 'Trade not found for subscriber' })
      const { data, error: e } = await adminSupabase
        .from('executions')
        .insert([{ trade_id, type, quantity, price, date, actual_investment: actual_investment || null, user_id: subscriberId }])
        .select().single()
      if (e) return res.status(500).json({ error: e.message })
      await autoCloseIfFullySold(adminSupabase, trade_id, subscriberId)
      return res.status(200).json(data)
    }
    if (req.method === 'DELETE') {
      if (!id) return res.status(400).json({ error: 'ID required' })
      const { error: e } = await adminSupabase.from('executions').delete().eq('id', id).eq('user_id', subscriberId)
      if (e) return res.status(500).json({ error: e.message })
      return res.status(200).json({ success: true })
    }
  }

  res.status(405).json({ error: 'Unsupported operation' })
}
