import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { supabase } from './supabase'
import { cachedJson, getPrices } from './clientCache'
import { RISK_START_DATE, accountPortfolios, accountCapital, buildPortfolio } from './tickerSummary'

export { RISK_START_DATE }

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
    const own = m.owner_id === ownId
    return accountCapital(own ? ownFlows : (subData[m.owner_id]?.fund_flows || []), own ? trades : (subData[m.owner_id]?.trades || []), execsByTrade, m.account)
  }, [ownId, ownFlows, subData, trades, execsByTrade])

  // Ticker-wise Summary columns: the user's portfolios; a subscriber without any gets one per own account
  const summaryPortfolios = useMemo(() => {
    if (portfolios.length || isAdmin || !ownId) return portfolios
    return accountPortfolios(ownId, [...accounts.map(a => a.name), ...trades.map(t => t.account)])
  }, [portfolios, isAdmin, ownId, accounts, trades])

  // Live prices for open trades shown in any portfolio
  useEffect(() => {
    const tickers = new Set()
    summaryPortfolios.forEach(p => (p.members || []).forEach(m => memberTrades(m).forEach(t => { if (t.status !== 'CLOSED') tickers.add(t.ticker) })))
    const fresh = [...tickers].filter(t => !fetchedTickers.current.has(t))
    if (!fresh.length) return
    fresh.forEach(t => fetchedTickers.current.add(t))
    // One batch call, reused 15 min (lib/clientCache.js)
    getPrices(fresh).then(px => setLivePrices(prev => ({ ...prev, ...Object.fromEntries(Object.entries(px).map(([t, q]) => [t, q.price])) })))
  }, [summaryPortfolios, memberTrades])

  const portfolioData = useMemo(() => {
    const out = {}
    const list = summaryPortfolios === portfolios ? portfolios : [...portfolios, ...summaryPortfolios]
    list.forEach(p => {
      // own (admin) entries supply registered SL / setup
      const d = buildPortfolio(p, { memberTrades, memberCapital, execsByTrade, inputs, livePrices, refTrades: trades })
      const accountsLabel = (p.members || []).map(m => m.owner_id === ownId ? m.account : `${subName(m.owner_id)} · ${m.account}`).join(', ')
      out[p.id] = { ...d, accountsLabel }
    })
    return out
  }, [portfolios, summaryPortfolios, memberTrades, execsByTrade, inputs, livePrices, memberCapital, ownId]) // eslint-disable-line react-hooks/exhaustive-deps

  return { loading, dbError, accounts, trades, subscribers, subData, portfolios, setPortfolios, inputs, setInputs,
    strategies, ownId, subName, accountOptions, portfolioData, summaryPortfolios }
}
