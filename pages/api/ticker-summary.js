import { createClient } from '@supabase/supabase-js'
import { setCors } from '../../lib/cors'
import { getQuote } from '../../lib/yahooQuote'
import { accountPortfolios, accountCapital, buildPortfolio, tickerLines } from '../../lib/tickerSummary'

const adminSupabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
const ADMIN_EMAIL = 'gogoaheadgo@gmail.com'

// Ticker-wise Summary for the mobile app — same numbers as the web Dashboard.
// Columns: the user's Risk Management portfolios; a subscriber without any gets one per own account.
// → { portfolios: [{ id, name, size }], lines: [{ symbol, cells: { [id]: { open, gross, size } } }] }
export default async function handler(req, res) {
  setCors(res)
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })

  const token = req.headers.authorization?.replace('Bearer ', '')
  if (!token) return res.status(401).json({ error: 'No token' })
  const { data: { user }, error } = await supabase.auth.getUser(token)
  if (error || !user) return res.status(401).json({ error: 'Auth failed' })
  const isAdmin = user.email === ADMIN_EMAIL
  const uid = user.id

  const [{ data: pData }, { data: inputRows }, { data: accRows }] = await Promise.all([
    adminSupabase.from('risk_portfolios').select('*').eq('user_id', uid).order('created_at'),
    adminSupabase.from('risk_trade_inputs').select('*').eq('user_id', uid),
    adminSupabase.from('accounts').select('name').eq('user_id', uid),
  ])
  let portfolios = (pData || []).map(p => ({
    ...p,
    // Only the admin may look into other users' accounts
    members: (p.members || []).filter(m => isAdmin || m.owner_id === uid),
  }))

  // Trades, sells and fund flows of every account owner involved
  const owners = [...new Set([uid, ...portfolios.flatMap(p => p.members.map(m => m.owner_id))])]
  const perOwner = await Promise.all(owners.map(async id => {
    const [{ data: tr }, { data: ex }, { data: fl }] = await Promise.all([
      adminSupabase.from('trades').select('*').eq('user_id', id),
      adminSupabase.from('executions').select('*').eq('user_id', id),
      adminSupabase.from('fund_flows').select('*').eq('user_id', id),
    ])
    return [id, { trades: tr || [], execs: ex || [], flows: fl || [] }]
  }))
  const byOwner = Object.fromEntries(perOwner)

  if (!portfolios.length && !isAdmin) {
    portfolios = accountPortfolios(uid, [...(accRows || []).map(a => a.name), ...byOwner[uid].trades.map(t => t.account)])
  }
  if (!portfolios.length) return res.status(200).json({ portfolios: [], lines: [] })

  const execsByTrade = {}
  Object.values(byOwner).forEach(o => o.execs.forEach(e => { (execsByTrade[e.trade_id] = execsByTrade[e.trade_id] || []).push(e) }))
  const inputs = Object.fromEntries((inputRows || []).map(i => [i.trade_id, i]))
  const memberTrades = m => (byOwner[m.owner_id]?.trades || []).filter(t => t.account === m.account).map(t => ({ ...t, _accountLabel: m.account }))
  const memberCapital = m => { const o = byOwner[m.owner_id]; return o ? accountCapital(o.flows, o.trades, execsByTrade, m.account) : 0 }

  // Live prices for open trades (a few at a time so Yahoo doesn't throttle)
  const tickers = [...new Set(portfolios.flatMap(p => p.members.flatMap(m => memberTrades(m).filter(t => t.status !== 'CLOSED').map(t => t.ticker))))]
  const livePrices = {}
  for (let i = 0; i < tickers.length; i += 10) {
    const part = tickers.slice(i, i + 10)
    const quotes = await Promise.all(part.map(s => getQuote(s).catch(() => null)))
    part.forEach((s, j) => { if (quotes[j]?.price) livePrices[s] = quotes[j].price })
  }

  const portfolioData = {}
  portfolios.forEach(p => {
    portfolioData[p.id] = buildPortfolio(p, { memberTrades, memberCapital, execsByTrade, inputs, livePrices, refTrades: byOwner[uid].trades })
  })
  const lines = tickerLines(portfolios, portfolioData)
  res.setHeader('Cache-Control', 'private, no-store')
  return res.status(200).json({
    portfolios: portfolios.map(p => ({ id: p.id, name: p.name, size: portfolioData[p.id].summary.capital > 0 ? portfolioData[p.id].summary.capital : null })),
    lines,
  })
}
