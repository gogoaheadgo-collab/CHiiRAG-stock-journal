import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { supabase } from './supabase'
import { buildRow, buildPositions, summarize } from './riskCalc'
import { cachedJson, getPrices } from './clientCache'

// Only trades bought on or after this date are part of Risk Management
export const RISK_START_DATE = '2026-09-25'
const START_DATE = RISK_START_DATE

// Loads everything Risk Management needs and builds each portfolio's positions.
// Used by the Risk Management page and the Dashboard's ticker-wise summary.
export function useRiskData(session, isAdmin) {
  const [loading, setLoading] = useState(true)
  const [accounts, setAccounts] = useState([])
  const [trades, setTrades] = useState([])
  const [ownExecs, setOwnExecs] = useState([])
  const [ownFlows, setOwnFlows] = useState([])
  const [subscribers, setSubscribers] = useState([])
  const [subData, setSubData] = useState({})
  const [portfolios, setPortfolios] = useState([])
  const [inputs, setInputs] = useState({})
  const [livePrices, setLivePrices] = useState({})
  const [strategies, setStrategies] = useState([])
  const [dbError, setDbError] = useState('')
  const fetchedTickers = useRef(new Set())

  const getToken = async () => (await supabase.auth.getSession()).data.session?.access_token

  const loadData = useCallback(async () => {
    if (!session) return
    const uid = session.user.id
    const token = await getToken()
    const [{ data: aData }, { data: tData }, { data: pData, error: pErr }, { data: iData, error: iErr }, flowsRes, stratRes] = await Promise.all([
      supabase.from('accounts').select('*').eq('user_id', uid).order('name'),
      supabase.from('trades').select('*').eq('user_id', uid).order('entry_date', { ascending: true }),
      supabase.from('risk_portfolios').select('*').eq('user_id', uid).order('created_at'),
      supabase.from('risk_trade_inputs').select('*').eq('user_id', uid),
      fetch('/api/fund-flows', { headers:{ Authorization:`Bearer ${token}` } }).then(r => r.json()).catch(() => []),
      fetch('/api/strategies', { headers:{ Authorization:`Bearer ${token}` } }).then(r => r.json()).catch(() => []),
    ])
    if (pErr || iErr) setDbError((pErr || iErr).message)
    setAccounts(aData || [])
    setTrades(tData || [])
    setPortfolios(pData || [])
    setInputs(Object.fromEntries((iData || []).map(i => [i.trade_id, i])))
    setOwnFlows(Array.isArray(flowsRes) ? flowsRes : [])
    setStrategies(Array.isArray(stratRes) ? stratRes : [])
    if (tData?.length) {
      const { data: eData } = await supabase.from('executions').select('*').in('trade_id', tData.map(t => t.id)).eq('user_id', uid)
      setOwnExecs(eData || [])
    }
    setLoading(false)
  }, [session]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (session) loadData() }, [session, loadData])

  // Admin: every subscriber (mirrored or not) with their trades, executions, accounts and fund flows
  const loadSubscribers = useCallback(async () => {
    const token = await getToken()
    if (!token) return
    const [mirror, all] = await Promise.all([
      cachedJson('/api/admin/mirror', token).then(d => d || []),
      cachedJson('/api/admin/all-subscribers', token).then(d => d || []),
    ])
    const map = {}
    ;(Array.isArray(all) ? all : []).forEach(s => { map[s.id] = { id: s.id, name: s.name || s.email } })
    ;(Array.isArray(mirror) ? mirror : []).forEach(m => { if (!map[m.subscriber_id]) map[m.subscriber_id] = { id: m.subscriber_id, name: m.subscriber_name || m.subscriber_email } })
    delete map[session.user.id]
    const subs = Object.values(map).sort((a,b) => String(a.name).localeCompare(String(b.name)))
    setSubscribers(subs)
    subs.forEach(async s => {
      try {
        const d = await cachedJson(`/api/admin/subscriber-trades?user_id=${s.id}`, token)
        if (d.trades) setSubData(prev => ({ ...prev, [s.id]: d }))
      } catch {}
    })
  }, [session])

  useEffect(() => { if (session && isAdmin) loadSubscribers() }, [session, isAdmin, loadSubscribers])

  const ownId = session?.user?.id
  const subName = id => (subscribers.find(s => s.id === id)?.name || 'Subscriber').split(' ')[0]

  // Every account that can go into a portfolio
  const accountOptions = useMemo(() => {
    if (!ownId) return []
    const opts = []
    const ownNames = [...new Set([...accounts.map(a => a.name), ...trades.map(t => t.account).filter(Boolean)])]
    ownNames.forEach(a => opts.push({ group:'My accounts', owner_id: ownId, account: a, tradeCount: trades.filter(t => t.account === a).length }))
    subscribers.forEach(s => {
      const d = subData[s.id]
      if (!d) return
      const names = [...new Set([...(d.accounts || []).map(a => a.name), ...(d.trades || []).map(t => t.account).filter(Boolean)])]
      names.forEach(a => opts.push({ group: s.name, owner_id: s.id, account: a, tradeCount: d.trades.filter(t => t.account === a).length }))
    })
    return opts
  }, [ownId, accounts, trades, subscribers, subData])

  const execsByTrade = useMemo(() => {
    const m = {}
    const add = e => { (m[e.trade_id] = m[e.trade_id] || []).push(e) }
    ownExecs.forEach(add)
    Object.values(subData).forEach(d => (d.executions || []).forEach(add))
    return m
  }, [ownExecs, subData])

  const memberTrades = useCallback(m => {
    const list = m.owner_id === ownId ? trades : (subData[m.owner_id]?.trades || [])
    const label = m.owner_id === ownId ? m.account : `${subName(m.owner_id)} · ${m.account}`
    return list.filter(t => t.account === m.account).map(t => ({ ...t, _accountLabel: label }))
  }, [ownId, trades, subData, subscribers]) // eslint-disable-line react-hooks/exhaustive-deps

  // Capital for one account = net deposits + realised P/L of its closed trades
  const memberCapital = useCallback(m => {
    const flows = m.owner_id === ownId ? ownFlows : (subData[m.owner_id]?.fund_flows || [])
    const net = flows.filter(f => f.account_name === m.account).reduce((s,f) => s + (f.type === 'ADD' ? 1 : f.type === 'WITHDRAW' ? -1 : 0) * Number(f.amount), 0)
    const realised = memberTrades(m).filter(t => t.status === 'CLOSED').reduce((s,t) => {
      const ex = execsByTrade[t.id] || []
      return s + (ex.length ? ex.reduce((a,e) => a + (Number(e.price) - Number(t.entry_price)) * Number(e.quantity), 0) : (Number(t.realized_gains) || 0))
    }, 0)
    return net + realised
  }, [ownId, ownFlows, subData, memberTrades, execsByTrade])

  // Live prices for open trades shown in any portfolio
  useEffect(() => {
    const tickers = new Set()
    portfolios.forEach(p => (p.members || []).forEach(m => memberTrades(m).forEach(t => { if (t.status !== 'CLOSED') tickers.add(t.ticker) })))
    const fresh = [...tickers].filter(t => !fetchedTickers.current.has(t))
    if (!fresh.length) return
    fresh.forEach(t => fetchedTickers.current.add(t))
    // One batch call, reused 15 min (lib/clientCache.js)
    getPrices(fresh).then(px => setLivePrices(prev => ({ ...prev, ...Object.fromEntries(Object.entries(px).map(([t, q]) => [t, q.price])) })))
  }, [portfolios, memberTrades])

  const portfolioData = useMemo(() => {
    const out = {}
    portfolios.forEach(p => {
      const members = p.members || []
      const excluded = new Set(p.excluded_trade_ids || [])
      const seen = new Set()
      const all = []
      members.forEach(m => memberTrades(m).forEach(t => { if (!seen.has(t.id) && String(t.entry_date).slice(0,10) >= START_DATE) { seen.add(t.id); all.push(t) } }))
      all.sort((a,b) => String(a.entry_date).localeCompare(String(b.entry_date)) || String(a.created_at).localeCompare(String(b.created_at)))
      // One row per position (ticker across all accounts); inputs are keyed by the position's first trade
      const rows = buildPositions(all, execsByTrade, inputs, livePrices, excluded, p.portfolio_size, trades)  // own (admin) entries supply registered SL / setup
      const excludedRows = all.filter(t => excluded.has(t.id)).map(t => buildRow(t, execsByTrade[t.id] || [], undefined, livePrices[t.ticker]))
      // Portfolio Size, when entered, is the capital; otherwise fall back to net deposits + realised P/L
      const capital = Number(p.portfolio_size) > 0 ? Number(p.portfolio_size) : members.reduce((s,m) => s + memberCapital(m), 0)
      const accountsLabel = members.map(m => m.owner_id === ownId ? m.account : `${subName(m.owner_id)} · ${m.account}`).join(', ')
      out[p.id] = { rows, excludedRows, summary: summarize(rows, capital), accountsLabel }
    })
    return out
  }, [portfolios, memberTrades, execsByTrade, inputs, livePrices, memberCapital, ownId]) // eslint-disable-line react-hooks/exhaustive-deps

  return { loading, dbError, accounts, trades, subscribers, subData, portfolios, setPortfolios, inputs, setInputs,
    strategies, ownId, subName, accountOptions, portfolioData }
}
