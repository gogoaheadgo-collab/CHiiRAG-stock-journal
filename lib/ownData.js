import { supabase } from './supabase'
import { cached } from './clientCache'

// The signed-in user's trades, accounts and executions — shared by Dashboard and Accounts,
// reused for 15 min across page visits; any save clears it.
export function getOwnData(uid, opts) {
  return cached(`own-trades:${uid}`, async () => {
    const [{ data: tData }, { data: aData }, { data: eData }] = await Promise.all([
      supabase.from('trades').select('*').eq('user_id', uid).order('entry_date', { ascending: false }),
      supabase.from('accounts').select('*').eq('user_id', uid).order('name'),
      supabase.from('executions').select('*').eq('user_id', uid).order('date', { ascending: true }),
    ])
    if (!Array.isArray(tData)) throw new Error('load failed')
    return { tData, aData: aData || [], eData: eData || [] }
  }, opts).catch(() => ({}))
}
