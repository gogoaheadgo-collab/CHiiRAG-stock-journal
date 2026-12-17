import { supabase } from './supabase'

const BASE_URL = process.env.EXPO_PUBLIC_API_URL || 'https://smk-stock-journal.vercel.app'

// ── Core fetch wrapper ───────────────────────────────────────────────────────
async function apiFetch(path: string, options: RequestInit = {}) {
  const { data: { session } } = await supabase.auth.getSession()
  const token = session?.access_token
  if (!token) throw new Error('Not authenticated')

  const res = await fetch(`${BASE_URL}/api/${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
      ...options.headers,
    },
  })

  const json = await res.json()
  if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`)
  return json
}

// ── Trades ───────────────────────────────────────────────────────────────────
export const getTrades = async () => {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) throw new Error('Not authenticated')
  const { data, error } = await supabase.from('trades').select('*').eq('user_id', session.user.id).order('entry_date', { ascending: false })
  if (error) throw new Error(error.message)
  return data || []
}
export const createTrade  = (body: any) => apiFetch('trades', { method: 'POST', body: JSON.stringify(body) })
export const updateTrade  = (body: any) => apiFetch('trades', { method: 'PUT',  body: JSON.stringify(body) })
export const deleteTrade  = (id: string) => apiFetch('trades', { method: 'DELETE', body: JSON.stringify({ id }) })

// ── Executions ───────────────────────────────────────────────────────────────
export const getExecutions = async (trade_id: string) => {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) throw new Error('Not authenticated')
  const { data, error } = await supabase.from('executions').select('*').eq('trade_id', trade_id).eq('user_id', session.user.id).order('date', { ascending: true })
  if (error) throw new Error(error.message)
  return data || []
}
// Fetch executions for many trades in a few requests (chunks of 200 ids)
// instead of one request per trade. Returns a map of trade_id -> executions,
// each list ordered by date ascending, same as getExecutions.
export const getExecutionsForTrades = async (trade_ids: string[]): Promise<Record<string, any[]>> => {
  const map: Record<string, any[]> = {}
  trade_ids.forEach(id => { map[id] = [] })
  if (trade_ids.length === 0) return map
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) throw new Error('Not authenticated')
  const batchSize = 200
  for (let i = 0; i < trade_ids.length; i += batchSize) {
    const { data, error } = await supabase.from('executions').select('*')
      .in('trade_id', trade_ids.slice(i, i + batchSize))
      .eq('user_id', session.user.id)
      .order('date', { ascending: true })
    if (error) throw new Error(error.message)
    ;(data || []).forEach((e: any) => {
      if (map[e.trade_id]) map[e.trade_id].push(e)
      else map[e.trade_id] = [e]
    })
  }
  return map
}
export const createExecution = (body: any)        => apiFetch('executions', { method: 'POST', body: JSON.stringify(body) })
export const deleteExecution = (id: string)       => apiFetch('executions', { method: 'DELETE', body: JSON.stringify({ id }) })

// ── Accounts ─────────────────────────────────────────────────────────────────
export const getAccounts = async () => {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) throw new Error('Not authenticated')
  const { data, error } = await supabase.from('accounts').select('*').eq('user_id', session.user.id).order('name')
  if (error) throw new Error(error.message)
  return data || []
}
export const createAccount = (name: string, available_fund?: number) => apiFetch('accounts', { method: 'POST', body: JSON.stringify({ name, available_fund: available_fund || 0 }) })
export const topupAccountFund = (id: string, add_amount: number) => apiFetch('accounts', { method: 'PATCH', body: JSON.stringify({ id, add_amount }) })
export const deleteAccount = (id: string, name: string) => apiFetch('accounts', { method: 'DELETE', body: JSON.stringify({ id, name }) })

// ── Ticker Search ────────────────────────────────────────────────────────────
export const searchTicker = (q: string) => apiFetch(`ticker-search?q=${encodeURIComponent(q)}`)

// ── Stock Price ──────────────────────────────────────────────────────────────
export const getStockPrice = (symbol: string) => apiFetch(`stock/${symbol}`)

// Live prices for many tickers in one request, kept 15 min in memory so switching tabs
// doesn't re-fetch. Returns { TICKER: price }.
const PRICE_TTL = 15 * 60 * 1000
const priceMem: Record<string, { ts: number; price: number }> = {}
export const getStockPrices = async (tickers: string[], force = false): Promise<Record<string, number>> => {
  const want = [...new Set(tickers.filter(Boolean).map(t => t.toUpperCase()))]
  const now = Date.now()
  const stale = want.filter(t => force || !priceMem[t] || now - priceMem[t].ts >= PRICE_TTL)
  for (let i = 0; i < stale.length; i += 50) {
    const part = stale.slice(i, i + 50).sort()
    try {
      const d = await apiFetch(`prices?symbols=${encodeURIComponent(part.join(','))}`)
      Object.entries(d || {}).forEach(([t, q]: [string, any]) => { if (q?.price) priceMem[t] = { ts: Date.now(), price: q.price } })
    } catch {}
  }
  const out: Record<string, number> = {}
  want.forEach(t => { if (priceMem[t]) out[t] = priceMem[t].price })
  return out
}

// ── Access / Approval ────────────────────────────────────────────────────────
export const checkAccess   = () => apiFetch('access')
export const checkApproval = () => apiFetch('check-approval', { method: 'POST' })

// ── Strategies ───────────────────────────────────────────────────────────────
export const getStrategies = () => apiFetch('strategies')

// ── Bank Accounts ────────────────────────────────────────────────────────────
export const getBankAccounts          = ()                  => apiFetch('bank-accounts')
export const getBankAccountsForUser   = (user_id: string)  => apiFetch(`bank-accounts?user_id=${user_id}`)
export const createBankAccount = (body: any) => apiFetch('bank-accounts', { method: 'POST', body: JSON.stringify(body) })
export const deleteBankAccount = (id: string) => apiFetch('bank-accounts', { method: 'DELETE', body: JSON.stringify({ id }) })

// ── Bank Transactions ────────────────────────────────────────────────────────
export const getBankTransactions   = (account_id: string) => apiFetch(`bank-transactions?account_id=${account_id}`)
export const createBankTransaction = (body: any)          => apiFetch('bank-transactions', { method: 'POST', body: JSON.stringify(body) })
export const deleteBankTransaction = (id: string)         => apiFetch('bank-transactions', { method: 'DELETE', body: JSON.stringify({ id }) })

// ── Shared Account Trades (subscribers) ──────────────────────────────────────
export const getSharedAccountTrades = () => apiFetch('shared-account-trades')

// ── Settlements ──────────────────────────────────────────────────────────────
export const getSettlements = (subscriber_id: string) => apiFetch(`settlements?subscriber_id=${subscriber_id}`)

// ── MTF Rates ────────────────────────────────────────────────────────────────
export const getMtfRates    = ()          => apiFetch('mtf-rates')
export const createMtfRate  = (body: any) => apiFetch('mtf-rates', { method: 'POST', body: JSON.stringify(body) })
export const deleteMtfRate  = (id: string) => apiFetch('mtf-rates', { method: 'DELETE', body: JSON.stringify({ id }) })

// ── Admin ────────────────────────────────────────────────────────────────────
export const getAdminMirror      = ()            => apiFetch('admin/mirror')
// Ticker-wise Summary (Risk Management portfolios, open positions) — same numbers as the web Dashboard
export const getTickerSummary    = ()            => apiFetch('ticker-summary')
export const getSubscribers      = ()            => apiFetch('admin/subscribers')
export const getPendingUsers     = ()            => apiFetch('admin/pending-users')
export const approveUser         = (user_id: string, status: string) =>
  apiFetch('admin/approve-user', { method: 'POST', body: JSON.stringify({ user_id, status }) })
export const getSubscriberTrades = (user_id: string) => apiFetch(`admin/subscriber-trades?user_id=${user_id}`)
export const deleteSubscriber    = (user_id: string) =>
  apiFetch('admin/delete-subscriber', { method: 'DELETE', body: JSON.stringify({ user_id }) })
