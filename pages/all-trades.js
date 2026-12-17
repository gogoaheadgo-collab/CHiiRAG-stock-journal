import React, { useState, useEffect, useCallback, useMemo } from 'react'
import Head from 'next/head'
import { useRouter } from 'next/router'
import { supabase } from '../lib/supabase'
import { differenceInDays } from 'date-fns'
import Sidebar from '../components/Sidebar'
import { FilterDropdown } from '../components/TableFilter'
import { cachedJson, clearDataCache, getPrices } from '../lib/clientCache'
import { useRiskData } from '../lib/useRiskData'
import PortfolioTickerTable from '../components/PortfolioTickerTable'

const ADMIN_EMAIL = 'gogoaheadgo@gmail.com'
const toINR = n => Number(n||0).toLocaleString('en-IN', { maximumFractionDigits:0 })
const toINRd = n => Number(n||0).toLocaleString('en-IN', { minimumFractionDigits:2, maximumFractionDigits:2 })

export default function AllTradesPage() {
  const router = useRouter()
  const [session, setSession] = useState(null)
  const [isAdmin, setIsAdmin] = useState(false)
  const risk = useRiskData(session, isAdmin)
  const [loading, setLoading] = useState(false)
  const [ownTrades, setOwnTrades] = useState([])
  const [ownExecs, setOwnExecs] = useState({})
  const [subGroups, setSubGroups] = useState([])
  const [livePrices, setLivePrices] = useState({})

  const getToken = async () => (await supabase.auth.getSession()).data.session?.access_token
  const fetchPrices = async (tickers) => {
    const px = await getPrices(tickers)   // one batch call, reused 15 min
    setLivePrices(prev => ({ ...prev, ...px }))
  }

  // ── Auth ──
  useEffect(() => {
    supabase.auth.getSession().then(({ data:{ session:s } }) => {
      if (!s) { router.push('/'); return }
      setSession(s)
      if (s.user.email === ADMIN_EMAIL) setIsAdmin(true)
    })
    const { data:{ subscription } } = supabase.auth.onAuthStateChange((event, s) => {
      if (!s) router.push('/')
    })
    return () => subscription.unsubscribe()
  }, []) // eslint-disable-line

  // ── Load all data ──
  useEffect(() => {
    if (!session) return
    loadAll()
  }, [session]) // eslint-disable-line

  const loadAll = async () => {
    setLoading(true)
    const token = await getToken()

    // 1. Own trades + executions (direct Supabase — no Vercel invocation)
    const [{ data: tData }, { data: execsData }] = await Promise.all([
      supabase.from('trades').select('*').eq('user_id', session.user.id).order('entry_date', { ascending: false }),
      supabase.from('executions').select('*').eq('user_id', session.user.id).order('date', { ascending: true }),
    ])
    if (Array.isArray(tData)) {
      setOwnTrades(tData)
      const execMap = {}
      tData.forEach(t => { execMap[t.id] = [] })
      ;(execsData || []).forEach(e => { if (execMap[e.trade_id] !== undefined) execMap[e.trade_id].push(e) })
      setOwnExecs(execMap)
      // Fetch prices for own open trades
      fetchPrices(tData.filter(t=>t.status==='OPEN').map(t=>t.ticker))
    }

    // 2. All subscribers (admin only)
    if (session.user.email === ADMIN_EMAIL) {
      const sData = await cachedJson('/api/admin/subscribers', token)
      if (Array.isArray(sData)) {
        const nonAdmin = sData.filter(s => s.email !== ADMIN_EMAIL)
        const groups = await Promise.all(nonAdmin.map(async sub => {
          const d = (await cachedJson(`/api/admin/subscriber-trades?user_id=${sub.id}`, token)) || {}
          const trades = d.trades || []
          const execs  = d.executions || []
          fetchPrices(trades.filter(t=>t.status==='OPEN').map(t=>t.ticker))
          const execMap = {}
          trades.forEach(t => { execMap[t.id] = execs.filter(e=>e.trade_id===t.id) })
          return { sub, trades, execMap }
        }))
        setSubGroups(groups)
      }
    }

    setLoading(false)
  }

  const [expandedTicker, setExpandedTicker] = useState(null)
  // Ticker summary sort state
  const [tickerStatusFilter, setTickerStatusFilter] = useState('ALL')
  const [tkSortKey, setTkSortKey] = useState(null)
  const [tkSortDir, setTkSortDir] = useState('asc')
  const [tkHiddenTickers, setTkHiddenTickers] = useState(new Set())
  const [tkFilterOpen, setTkFilterOpen] = useState(false)
  const [tkFilterPos, setTkFilterPos] = useState({ top:0, left:0 })
  const [tickerSearchQuery, setTickerSearchQuery] = useState('')
  const [importModal, setImportModal] = useState(null)
  const [importing, setImporting] = useState(false)

  const parseCSV = (text) => {
    const lines = text.split('\n').filter(l => l.trim())
    if (lines.length < 2) return []
    const parseRow = (line) => {
      const values = []
      let cur = '', inQ = false
      for (const ch of line) {
        if (ch === '"') { inQ = !inQ }
        else if (ch === ',' && !inQ) { values.push(cur.trim()); cur = '' }
        else cur += ch
      }
      values.push(cur.trim())
      return values.map(v => v.replace(/^"|"$/g, ''))
    }
    const headers = parseRow(lines[0])
    return lines.slice(1).map(line => {
      const vals = parseRow(line)
      const row = {}
      headers.forEach((h, i) => { row[h] = vals[i] || '' })
      return row
    }).filter(row => row['Ticker'] || row['ticker'])
  }

  const handleImportFile = (e) => {
    const file = e.target.files[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => { setImportModal({ rows: parseCSV(ev.target.result) }) }
    reader.readAsText(file)
    e.target.value = ''
  }

  const handleConfirmImport = async () => {
    if (!importModal?.rows?.length) return
    setImporting(true)
    let count = 0
    for (const row of importModal.rows) {
      const ticker = (row['Ticker'] || row['ticker'] || '').toUpperCase().trim()
      if (!ticker) continue
      const entry_price = parseFloat(row['Entry Price']) || 0
      const quantity = parseFloat(row['Qty']) || 0
      const investment = parseFloat(row['Investment']) || (entry_price * quantity) || 0
      const exitPriceVal = parseFloat(row['Exit Price']) || null
      const statusVal = (row['Status'] || 'OPEN').toUpperCase().trim()
      const { error } = await supabase.from('trades').insert({
        user_id: session.user.id,
        ticker,
        direction: (row['Direction'] || 'LONG').toUpperCase().trim(),
        account: row['Account'] || '',
        entry_date: row['Entry Date'] || new Date().toISOString().slice(0,10),
        entry_price,
        quantity,
        invested_capital: investment,
        actual_investment: parseFloat(row['Actual Inv']) || 0,
        mtf_interest_rate: parseFloat(row['MTF Rate%']) || null,
        exit_price: exitPriceVal,
        status: statusVal,
      })
      if (!error) count++
    }
    const total = importModal.rows.length
    setImporting(false)
    setImportModal(null)
    clearDataCache()   // imported straight into Supabase, so drop cached page data
    await loadAll()
    alert(`Imported ${count} of ${total} trades successfully.`)
  }

  // Excel export: "All Trades" sheet + one sheet per account. Follows the Ticker Summary's Open/Closed filter and search.
  const downloadExcel = async () => {
    const q = tickerSearchQuery.trim().toLowerCase()
    const list = allRows
      .filter(r => tickerStatusFilter === 'ALL' || r.trade.status === tickerStatusFilter)
      .filter(r => !q || r.trade.ticker.toLowerCase().includes(q))
      .sort((a,b) => String(a.trade.entry_date).localeCompare(String(b.trade.entry_date)) || a.trade.ticker.localeCompare(b.trade.ticker))
    if (!list.length) { alert('No trades to download for this filter.'); return }
    const headers = ['Ticker','Direction','Account','Entry Date','Entry Price','Exit Price','Qty','Curr Qty','Investment','Actual Inv','MTF Rate%','MTF Accrued','Unrealised P&L','Realised P&L','Return%','Status','Avg Hold Days','SL Price','R-Multiple','MFE (R)','MAE (R)']
    const numOrNull = v => v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v)
    const acctLabel = ({ trade, isSub, subName }) => isSub ? `${subName} / ${trade.account || ''}` : (trade.account || '')
    const toRow = ({ trade, execMap: rowExecMap, isSub, subName }) => {
      const exs = rowExecMap?.[trade.id] || []
      const sold = exs.reduce((s,e) => s + Number(e.quantity), 0)
      const orig = Number(trade.quantity) || 0
      const curr = Math.max(0, orig - sold)
      const entry = Number(trade.entry_price) || 0
      const investment = Number(trade.invested_capital) || (entry * orig)
      const actualInv = Number(trade.actual_investment) || 0
      const mtfBase = actualInv > 0 ? investment - actualInv : 0
      const lp = livePrices[trade.ticker]?.price
      const unrealised = trade.status==='OPEN' && lp && curr > 0
        ? (trade.direction==='LONG' ? (lp-entry)*curr : (entry-lp)*curr) : null
      const realised = exs.length > 0
        ? exs.reduce((s,e) => s + (Number(e.price)-entry)*Number(e.quantity), 0)
        : (Number(trade.realized_gains) || 0)
      const exitPrice = exs.length > 0 && sold > 0
        ? exs.reduce((s,e) => s + Number(e.price)*Number(e.quantity), 0) / sold
        : numOrNull(trade.exit_price)
      let mtfAccrued = null
      if (mtfBase > 0 && trade.mtf_interest_rate && trade.entry_date) {
        const soldM = exs.reduce((s,e) => {
          const d = Math.max(1, Math.floor((new Date(e.date) - new Date(trade.entry_date)) / 86400000))
          return s + mtfBase * (Number(e.quantity)/orig) * trade.mtf_interest_rate * d / 36500
        }, 0)
        const remD = Math.max(1, Math.floor((new Date() - new Date(trade.entry_date)) / 86400000))
        const remM = curr > 0 ? mtfBase * (curr/orig) * trade.mtf_interest_rate * remD / 36500 : 0
        mtfAccrued = soldM + remM
      }
      const returnPct = investment > 0 ? ((unrealised || 0) + realised) * 100 / investment : null
      // Weighted average holding duration
      let avgHoldDays = null
      if (trade.entry_date && orig > 0) {
        const entryMs = new Date(trade.entry_date).getTime()
        let weightedSum = 0, totalQtyAccounted = 0
        exs.forEach(e => {
          weightedSum += Number(e.quantity) * Math.max(0, Math.floor((new Date(e.date).getTime() - entryMs) / 86400000))
          totalQtyAccounted += Number(e.quantity)
        })
        if (curr > 0) {
          weightedSum += curr * Math.max(0, Math.floor((Date.now() - entryMs) / 86400000))
          totalQtyAccounted += curr
        }
        avgHoldDays = totalQtyAccounted > 0 ? Math.round(weightedSum / totalQtyAccounted) : null
      }
      // R-Multiple — uses stored stop_loss; falls back to 3.5% below entry
      const sl = Number(trade.stop_loss) || 0
      const slPrice = sl > 0 ? sl : (entry * (1 - 0.035))
      const avgExitForR = exitPrice !== null ? exitPrice : (lp || 0)
      const rMultiple = entry > 0 && slPrice > 0 && avgExitForR > 0 && (entry - slPrice) > 0
        ? (avgExitForR - entry) / (entry - slPrice) : null
      return [trade.ticker, trade.direction, acctLabel({ trade, isSub, subName }), trade.entry_date ? String(trade.entry_date).slice(0,10) : '',
        entry, exitPrice, orig, curr, investment || null, actualInv || null, numOrNull(trade.mtf_interest_rate), mtfAccrued,
        unrealised, realised, returnPct, trade.status, avgHoldDays, slPrice, rMultiple, numOrNull(trade.mfe_r), numOrNull(trade.mae_r)]
    }

    const mod = await import('exceljs')
    const ExcelJS = mod.default || mod
    const wb = new ExcelJS.Workbook()
    const FMT = { 'Entry Price':'#,##0.00', 'Exit Price':'#,##0.00', 'Qty':'#,##0', 'Curr Qty':'#,##0', 'Investment':'#,##0', 'Actual Inv':'#,##0',
      'MTF Accrued':'#,##0', 'Unrealised P&L':'#,##0;[Red]-#,##0', 'Realised P&L':'#,##0;[Red]-#,##0', 'Return%':'0.00;[Red]-0.00',
      'SL Price':'#,##0.00', 'R-Multiple':'0.00;[Red]-0.00', 'MFE (R)':'0.00', 'MAE (R)':'0.00' }
    const addSheet = (name, rows) => {
      const ws = wb.addWorksheet(name, { views:[{ state:'frozen', ySplit:1 }] })
      ws.columns = headers.map(h => ({ header:h, key:h, width: h === 'Account' ? 26 : Math.max(10, h.length + 2), style: FMT[h] ? { numFmt: FMT[h] } : {} }))
      ws.getRow(1).font = { bold:true }
      rows.forEach(r => ws.addRow(r))
      // Totals row for the money columns
      const total = headers.map(h => ['Investment','Actual Inv','MTF Accrued','Unrealised P&L','Realised P&L'].includes(h)
        ? rows.reduce((s,r) => s + (Number(r[headers.indexOf(h)]) || 0), 0) : null)
      total[0] = 'TOTAL'
      const tr = ws.addRow(total)
      tr.font = { bold:true }
      ws.autoFilter = { from:{ row:1, column:1 }, to:{ row:1, column:headers.length } }
    }
    addSheet('All Trades', list.map(toRow))

    // One sheet per account (Excel sheet names: max 31 chars, no : \ / ? * [ ], unique)
    const byAcct = {}
    list.forEach(r => { const k = acctLabel(r) || 'NO ACCOUNT'; (byAcct[k] = byAcct[k] || []).push(r) })
    const used = new Set(['all trades'])
    Object.keys(byAcct).sort().forEach(label => {
      let base = label.replace(/[:\\/?*\[\]]/g, '-').trim().slice(0, 31) || 'Sheet'
      let name = base, n = 2
      while (used.has(name.toLowerCase())) { const suf = ` (${n++})`; name = base.slice(0, 31 - suf.length) + suf }
      used.add(name.toLowerCase())
      addSheet(name, byAcct[label].map(toRow))
    })

    const buf = await wb.xlsx.writeBuffer()
    const blob = new Blob([buf], { type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const url = window.URL.createObjectURL(blob)
    const link = document.createElement('a')
    const tag = tickerStatusFilter === 'ALL' ? 'all' : tickerStatusFilter.toLowerCase()
    link.href = url
    link.download = `all-trades-${tag}-${new Date().toISOString().slice(0,10)}.xlsx`
    document.body.appendChild(link); link.click(); document.body.removeChild(link)
    window.URL.revokeObjectURL(url)
  }
  const signOut = async () => { await supabase.auth.signOut(); window.location.href = '/' }

  // ── Per-trade calculations ──
  const calcRow = (trade, execMap) => {
    const execs       = execMap[trade.id] || []
    const totalSold   = execs.reduce((s,e) => s + Number(e.quantity), 0)
    const originalQty = Number(trade.quantity) || 0
    const currentQty  = Math.max(0, originalQty - totalSold)
    const entryPrice  = Number(trade.entry_price) || 0
    const investment  = Number(trade.invested_capital) || (entryPrice * originalQty)
    const actualInv   = Number(trade.actual_investment) || 0
    const mtfBase     = actualInv > 0 ? investment - actualInv : 0
    const lp          = livePrices[trade.ticker]
    const cmp         = lp?.price

    // MTF interest
    let mtfInt = 0
    if (mtfBase > 0 && trade.mtf_interest_rate && trade.entry_date) {
      const soldMtf = execs.reduce((s, e) => {
        const days = Math.max(1, Math.floor((new Date(e.date) - new Date(trade.entry_date)) / 86400000))
        return s + mtfBase * (Number(e.quantity)/originalQty) * trade.mtf_interest_rate * days / 36500
      }, 0)
      const remDays = Math.max(1, differenceInDays(new Date(), new Date(trade.entry_date)))
      const remMtf = trade.status === 'OPEN'
        ? mtfBase * (currentQty/originalQty) * trade.mtf_interest_rate * remDays / 36500
        : 0
      mtfInt = soldMtf + remMtf
    }

    // Realised P&L
    const realisedPnL = execs.length > 0
      ? execs.reduce((s,e) => s + (Number(e.price) - entryPrice) * Number(e.quantity), 0)
      : (Number(trade.realized_gains) || 0)

    // Unrealised P&L
    const unrealisedPnL = cmp && currentQty > 0
      ? (trade.direction === 'SHORT' ? (entryPrice - cmp) * currentQty : (cmp - entryPrice) * currentQty)
      : null

    const exitPrice = execs.length > 0
      ? execs.reduce((s,e) => s + Number(e.price) * Number(e.quantity), 0) / totalSold
      : (Number(trade.exit_price) || null)

    return { execs, totalSold, originalQty, currentQty, entryPrice, investment, actualInv, mtfInt, realisedPnL, unrealisedPnL, exitPrice, lp, cmp }
  }

  // ── Aggregate stats ──
  const calcStats = (trades, execMap) => {
    let unr = 0, rel = 0, open = 0, closed = 0
    trades.forEach(t => {
      const r = calcRow(t, execMap)
      if (t.status === 'OPEN') { open++; if (r.unrealisedPnL !== null) unr += r.unrealisedPnL }
      else { closed++; rel += r.realisedPnL }
    })
    return { unr, rel, open, closed }
  }

  // All subscriber trades + execMaps merged
  const allSubTrades  = subGroups.flatMap(g => g.trades)
  const mergedSubExec = Object.assign({}, ...subGroups.map(g => g.execMap))

  const adminStats = calcStats(ownTrades, ownExecs)
  const subStats   = calcStats(allSubTrades, mergedSubExec)

  // Combined flat list for table (own + subscriber, tagged)
  const allRows = [
    ...ownTrades.map(t => ({ trade:t, execMap:ownExecs, isSub:false, subName:null })),
    ...subGroups.flatMap(g => g.trades.map(t => ({ trade:t, execMap:g.execMap, isSub:true, subName:g.sub.full_name || g.sub.email?.split('@')[0] })))
  ]

  const pnlColor = n => n >= 0 ? 'var(--bull)' : 'var(--bear)'
  const pnlSign  = n => n >= 0 ? '+' : '−'

  // ── Ticker summary groups ──
  const tickerGroupMap = {}
  allRows.forEach(({ trade, execMap, isSub, subName }) => {
    const tk = trade.ticker
    if (!tickerGroupMap[tk]) tickerGroupMap[tk] = []
    tickerGroupMap[tk].push({ trade, execMap, isSub, subName })
  })
  const tickerSummaryRaw = Object.entries(tickerGroupMap).map(([ticker, rows]) => {
    const totalQty = rows.reduce((s, { trade }) => s + Number(trade.quantity || 0), 0)
    const currQty = rows.reduce((s, { trade, execMap }) => {
      const sold = (execMap[trade.id] || []).reduce((es, e) => es + Number(e.quantity || 0), 0)
      return s + Math.max(0, Number(trade.quantity || 0) - sold)
    }, 0)
    const cmp = livePrices[ticker]?.price || null
    const totalInvestment = rows.reduce((s, { trade }) =>
      s + (Number(trade.invested_capital) || (Number(trade.entry_price) * Number(trade.quantity)) || 0), 0)
    const actualInvestment = rows.reduce((s, { trade }) => s + (Number(trade.actual_investment) || 0), 0)
    const unrealised = rows.filter(({ trade }) => trade.status === 'OPEN').reduce((s, { trade, execMap }) => {
      if (!cmp) return s
      const sold = (execMap[trade.id] || []).reduce((es, e) => es + Number(e.quantity || 0), 0)
      const qty = Math.max(0, Number(trade.quantity) - sold)
      return s + (trade.direction === 'SHORT' ? (Number(trade.entry_price) - cmp) * qty : (cmp - Number(trade.entry_price)) * qty)
    }, 0)
    const realised = rows.reduce((s, { trade, execMap }) => {
      const exs = execMap[trade.id] || []
      return s + exs.reduce((es, e) => es + (Number(e.price) - Number(trade.entry_price)) * Number(e.quantity), 0)
    }, 0)
    // Exit = average price of all sells (partial + full) across the ticker's trades
    const sells = rows.flatMap(({ trade, execMap }) => execMap[trade.id] || [])
    const soldQty = sells.reduce((s, e) => s + Number(e.quantity || 0), 0)
    const exitAvg = soldQty > 0 ? sells.reduce((s, e) => s + Number(e.price) * Number(e.quantity), 0) / soldQty : null
    return { ticker, totalQty, currQty, cmp, exitAvg, totalInvestment, actualInvestment, unrealised, realised, rows }
  }).sort((a, b) => a.ticker.localeCompare(b.ticker))

  const tickerSummary = useMemo(() => {
    let result = tickerSummaryRaw
    // Apply ticker-specific status filter (independent from detailed table filter)
    if (tickerStatusFilter !== 'ALL') {
      result = result.filter(tg => {
        if (tickerStatusFilter === 'OPEN') return tg.rows.some(r => r.trade.status === 'OPEN')
        return tg.rows.some(r => r.trade.status === 'CLOSED')
      })
    }
    // Apply ticker column filter
    if (tkHiddenTickers.size > 0) result = result.filter(tg => !tkHiddenTickers.has(tg.ticker))
    // Apply sort
    if (tkSortKey) {
      result = [...result].sort((a, b) => {
        const av = a[tkSortKey] ?? -Infinity
        const bv = b[tkSortKey] ?? -Infinity
        if (typeof av === 'string') return tkSortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av)
        return tkSortDir === 'asc' ? av - bv : bv - av
      })
    }
    return result
  }, [tickerSummaryRaw, tickerStatusFilter, tkHiddenTickers, tkSortKey, tkSortDir])  // eslint-disable-line

  const tkSort = (key) => {
    if (tkSortKey === key) { if (tkSortDir === 'asc') setTkSortDir('desc'); else { setTkSortKey(null) } }
    else { setTkSortKey(key); setTkSortDir('asc') }
  }
  const tkArrow = (key) => tkSortKey === key
    ? <span className={`sort-arrow active`}>{tkSortDir === 'asc' ? '↑' : '↓'}</span>
    : <span className="sort-arrow">↕</span>

  const allTickerValues = tickerSummaryRaw.map(tg => tg.ticker)

  if (!session) return null

  const StatTile = ({ label, adminVal, subVal, adminColor, subColor }) => (
    <div style={{ background:'var(--surface)', border:'1px solid var(--border)', borderRadius:'10px', padding:'16px 18px', minWidth:'180px' }}>
      <div style={{ fontSize:'10px', color:'var(--muted)', fontFamily:'DM Mono, monospace', marginBottom:'10px', letterSpacing:'0.05em' }}>{label}</div>
      <div style={{ display:'flex', flexDirection:'column', gap:'6px' }}>
        <div>
          <div style={{ fontSize:'9px', color:'var(--muted)', fontFamily:'DM Mono, monospace', marginBottom:'2px' }}>ADMIN</div>
          <div style={{ fontSize:'15px', fontWeight:800, fontFamily:'DM Mono, monospace', color:adminColor||'var(--text)' }}>{adminVal}</div>
        </div>
        <div style={{ borderTop:'1px solid var(--border)', paddingTop:'6px' }}>
          <div style={{ fontSize:'9px', color:'var(--gold)', fontFamily:'DM Mono, monospace', marginBottom:'2px' }}>SUBSCRIBERS</div>
          <div style={{ fontSize:'15px', fontWeight:800, fontFamily:'DM Mono, monospace', color:subColor||'var(--gold)' }}>{subVal}</div>
        </div>
      </div>
    </div>
  )

  return (
    <>
      <Head><title>All Trades — SMK Stock Journal</title></Head>
      <div className="tricolor-bar" />

      <Sidebar active="All Trades" isAdmin={isAdmin} user={session?.user} onSignOut={signOut} />

      <main className="sidebar-offset" style={{ padding:'28px 32px 40px' }}>

        {/* ── Page title ── */}
        <div style={{ marginBottom:'24px' }}>
          <h1 style={{ fontFamily:'Bookman Old Style, serif', fontSize:'22px', fontWeight:800, color:'var(--text)', margin:0 }}>
            All Trades
          </h1>
          <p style={{ color:'var(--muted)', fontSize:'12px', marginTop:'4px', fontFamily:'DM Mono, monospace' }}>
            {isAdmin ? 'Combined view — all accounts + all subscribers' : 'Your trades across all accounts'}
          </p>
        </div>

        {loading ? (
          <div style={{ color:'var(--muted)', padding:'60px', textAlign:'center', fontFamily:'DM Mono, monospace' }}>Loading all trades...</div>
        ) : (
          <>
            {/* ── Stat tiles ── */}
            <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))', gap:'12px', marginBottom:'28px' }}>
              <StatTile
                label="Unrealised P&L"
                adminVal={`${pnlSign(adminStats.unr)}${toINRd(Math.abs(adminStats.unr))}`}
                subVal={`${pnlSign(subStats.unr)}${toINRd(Math.abs(subStats.unr))}`}
                adminColor={pnlColor(adminStats.unr)}
                subColor={subStats.unr >= 0 ? 'var(--bull)' : 'var(--bear)'}
              />
              <StatTile
                label="Realised P&L"
                adminVal={`${pnlSign(adminStats.rel)}${toINRd(Math.abs(adminStats.rel))}`}
                subVal={`${pnlSign(subStats.rel)}${toINRd(Math.abs(subStats.rel))}`}
                adminColor={pnlColor(adminStats.rel)}
                subColor={subStats.rel >= 0 ? 'var(--bull)' : 'var(--bear)'}
              />
              <StatTile
                label="Open Positions"
                adminVal={adminStats.open}
                subVal={subStats.open}
                adminColor="var(--text)"
                subColor="var(--gold)"
              />
              <StatTile
                label="Closed Trades"
                adminVal={adminStats.closed}
                subVal={subStats.closed}
                adminColor="var(--text)"
                subColor="var(--gold)"
              />
            </div>

            {/* Ticker-wise summary across Risk Management portfolios (same as Dashboard) */}
            {!risk.loading && risk.summaryPortfolios.length > 0 && (
              <PortfolioTickerTable portfolios={risk.summaryPortfolios} portfolioData={risk.portfolioData} />
            )}

            {/* ── Ticker Summary ── */}
            <div style={{ background:'var(--surface)', border:'1px solid var(--border)', borderRadius:'8px', padding:'20px', marginBottom:'20px' }}>
              <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:'10px' }}>
                <div>
                  <div style={{ fontFamily:'Bookman Old Style, serif', fontWeight:700, fontSize:'14px', color:'var(--text)' }}>Ticker Summary</div>
                  <div style={{ fontSize:'11px', color:'var(--muted)', fontFamily:'DM Mono, monospace', marginTop:'2px' }}>Click any row to see account-wise breakdown</div>
                </div>
                <div style={{ display:'flex', gap:'6px', alignItems:'center' }}>
                <button onClick={downloadExcel} title="Excel file: All Trades sheet + one sheet per account (follows the Open/Closed filter and search)"
                  style={{ padding:'6px 12px', background:'var(--surface)', border:'1px solid var(--border)', color:'var(--text)', borderRadius:'6px', cursor:'pointer', fontSize:'11px', fontFamily:'DM Mono, monospace', fontWeight:600 }}>⬇ Download Excel</button>
                <input type="file" id="csv-import-input" accept=".csv" style={{ display:'none' }} onChange={handleImportFile} />
                <button onClick={() => document.getElementById('csv-import-input').click()}
                  style={{ padding:'6px 12px', background:'var(--surface)', border:'1px solid var(--border)', color:'var(--muted)', borderRadius:'6px', cursor:'pointer', fontSize:'11px', fontFamily:'DM Mono, monospace' }}>⬆ Import CSV</button>
                <div style={{ display:'flex', gap:'4px', background:'var(--bg)', borderRadius:'8px', padding:'3px', border:'1px solid var(--border)' }}>
                  {['ALL', 'OPEN', 'CLOSED'].map(status => (
                    <button key={status} onClick={() => setTickerStatusFilter(status)} style={{ padding:'5px 14px', border:'none', borderRadius:'6px', fontSize:'11px', fontWeight:600, cursor:'pointer', fontFamily:'DM Mono, monospace', transition:'all 0.15s', background: tickerStatusFilter === status ? 'var(--accent)' : 'transparent', color: tickerStatusFilter === status ? '#fff' : 'var(--muted)' }}>
                      {status === 'ALL' ? 'All' : status === 'OPEN' ? 'Open' : 'Closed'}
                    </button>
                  ))}
                </div>
                </div>
              </div>
              <div style={{ marginBottom:'12px' }}>
                <input
                  type="text"
                  placeholder="Search ticker..."
                  value={tickerSearchQuery}
                  onChange={e => setTickerSearchQuery(e.target.value)}
                  style={{ padding:'6px 12px', background:'var(--bg)', border:'1px solid var(--border)', borderRadius:'6px', color:'var(--text)', fontSize:'12px', fontFamily:'DM Mono, monospace', outline:'none', width:'220px' }}
                />
              </div>
              <table className="data-table">
                <colgroup>
                  <col style={{ width:'12%' }} />
                  <col style={{ width:'9%' }} />
                  <col style={{ width:'9%' }} />
                  <col style={{ width:'9%' }} />
                  <col style={{ width:'12%' }} />
                  <col style={{ width:'11%' }} />
                  <col style={{ width:'19%' }} />
                  <col style={{ width:'19%' }} />
                </colgroup>
                <thead>
                  <tr>
                    <th style={{ position:'relative' }}>
                      <div className="col-header">
                        <span style={{ cursor:'pointer' }} onClick={() => tkSort('ticker')}>Ticker{tkArrow('ticker')}</span>
                        <span className={`filter-icon ${tkHiddenTickers.size > 0 ? 'has-filter' : ''}`}
                          onClick={e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setTkFilterPos({ top:r.bottom+4, left:Math.min(r.left, window.innerWidth-228) }); setTkFilterOpen(o=>!o) }}>▼</span>
                      </div>
                      {tkFilterOpen && (
                        <FilterDropdown
                          position={tkFilterPos}
                          uniqueValues={allTickerValues}
                          hiddenValues={tkHiddenTickers}
                          onToggle={val => { const s = new Set(tkHiddenTickers); s.has(val)?s.delete(val):s.add(val); setTkHiddenTickers(s) }}
                          onSelectAll={() => setTkHiddenTickers(new Set())}
                          onDeselectAll={() => setTkHiddenTickers(new Set(allTickerValues))}
                          onClose={() => setTkFilterOpen(false)}
                        />
                      )}
                    </th>
                    <th className="r" style={{ cursor:'pointer' }} onClick={() => tkSort('currQty')} title="Total qty / current (unsold) qty"><span className="col-header" style={{ justifyContent:'flex-end' }}>Total / Curr Qty{tkArrow('currQty')}</span></th>
                    <th className="r" style={{ cursor:'pointer' }} onClick={() => tkSort('cmp')}><span className="col-header" style={{ justifyContent:'flex-end' }}>CMP{tkArrow('cmp')}</span></th>
                    <th className="r" style={{ cursor:'pointer' }} onClick={() => tkSort('exitAvg')} title="Average price of all exits (partial + full)"><span className="col-header" style={{ justifyContent:'flex-end' }}>Exit{tkArrow('exitAvg')}</span></th>
                    <th className="r" style={{ cursor:'pointer' }} onClick={() => tkSort('totalInvestment')}><span className="col-header" style={{ justifyContent:'flex-end' }}>Total Inv.{tkArrow('totalInvestment')}</span></th>
                    <th className="r" style={{ cursor:'pointer' }} onClick={() => tkSort('actualInvestment')}><span className="col-header" style={{ justifyContent:'flex-end' }}>Actual Inv.{tkArrow('actualInvestment')}</span></th>
                    <th className="r" style={{ cursor:'pointer' }} onClick={() => tkSort('unrealised')}><span className="col-header" style={{ justifyContent:'flex-end' }}>Unreal. P&L{tkArrow('unrealised')}</span></th>
                    <th className="r" style={{ cursor:'pointer' }} onClick={() => tkSort('realised')}><span className="col-header" style={{ justifyContent:'flex-end' }}>Real. P&L{tkArrow('realised')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {tickerSummary.filter(tg => !tickerSearchQuery || tg.ticker.toLowerCase().includes(tickerSearchQuery.toLowerCase())).map(tg => (
                    <React.Fragment key={tg.ticker}>
                      <tr onClick={() => setExpandedTicker(expandedTicker === tg.ticker ? null : tg.ticker)}
                        style={{ cursor:'pointer', borderLeft:`3px solid ${expandedTicker===tg.ticker?'var(--accent)':'transparent'}`, background: expandedTicker===tg.ticker?'rgba(14,165,233,0.04)':'transparent' }}>
                        <td>
                          <div className="tk-cell">
                            <span style={{ fontSize:'11px', color:'var(--muted)', marginRight:'4px' }}>{expandedTicker===tg.ticker?'▼':'▶'}</span>
                            <span className="tk-name">{tg.ticker}</span>
                          </div>
                        </td>
                        <td className="num">{toINR(tg.totalQty)} / <b style={{ color: tg.currQty===0?'var(--bear)':tg.currQty<tg.totalQty?'var(--gold)':'var(--text)' }}>{toINR(tg.currQty)}</b></td>
                        <td className="num">{tg.cmp ? `Rs.${toINRd(tg.cmp)}` : <span className="neutral">—</span>}</td>
                        <td className="num">{tg.exitAvg ? `Rs.${toINRd(tg.exitAvg)}` : <span className="neutral">—</span>}</td>
                        <td className="num">Rs.{toINRd(tg.totalInvestment)}</td>
                        <td className="num">{tg.actualInvestment > 0 ? `Rs.${toINRd(tg.actualInvestment)}` : <span className="neutral">—</span>}</td>
                        <td className="num" style={{ fontSize:'13px' }}>
                          {tg.cmp
                            ? <span className={tg.unrealised>=0?'pnl-pos':'pnl-neg'}>{pnlSign(tg.unrealised)}Rs.{toINRd(Math.abs(tg.unrealised))}</span>
                            : <span className="neutral">—</span>}
                        </td>
                        <td className="num" style={{ fontSize:'13px' }}>
                          {tg.realised !== 0
                            ? <span className={tg.realised>=0?'pnl-pos':'pnl-neg'}>{pnlSign(tg.realised)}Rs.{toINRd(Math.abs(tg.realised))}</span>
                            : <span className="neutral">—</span>}
                        </td>
                      </tr>
                      {expandedTicker === tg.ticker && tg.rows.filter(r => tickerStatusFilter === 'ALL' || r.trade.status === tickerStatusFilter).map(({ trade, execMap, isSub, subName }, idx) => {
                        const r = calcRow(trade, execMap)
                        const acctLabel = isSub ? `${subName} / ${trade.account || '—'}` : (trade.account || '—')
                        return (
                          <tr key={`${tg.ticker}-sub-${idx}`} style={{ background:'var(--surface)', borderLeft:'3px solid var(--accent)' }}>
                            <td style={{ paddingLeft:'20px' }}>
                              <div style={{ fontSize:'11px', fontFamily:'DM Mono, monospace', fontWeight:600, color: isSub?'var(--gold)':'var(--accent)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{acctLabel}</div>
                              <div style={{ fontSize:'9px', color:'var(--muted)', fontFamily:'DM Mono, monospace' }}>Entry: Rs.{toINRd(r.entryPrice)} · {trade.entry_date?.slice(0,10)}</div>
                            </td>
                            <td className="num">{toINR(r.originalQty)} / <b style={{ color: r.currentQty===0?'var(--bear)':r.currentQty<r.originalQty?'var(--gold)':'var(--text)' }}>{toINR(r.currentQty)}</b></td>
                            <td className="num">{r.cmp ? `Rs.${toINRd(r.cmp)}` : <span className="neutral">—</span>}</td>
                            <td className="num">{r.exitPrice && (r.totalSold > 0 || trade.status === 'CLOSED') ? `Rs.${toINRd(r.exitPrice)}` : <span className="neutral">—</span>}</td>
                            <td className="num">Rs.{toINRd(r.investment)}</td>
                            <td className="num">{r.actualInv > 0 ? `Rs.${toINRd(r.actualInv)}` : <span className="neutral">—</span>}</td>
                            <td className="num" style={{ fontSize:'13px' }}>
                              {r.unrealisedPnL !== null
                                ? <span className={r.unrealisedPnL>=0?'pnl-pos':'pnl-neg'}>{pnlSign(r.unrealisedPnL)}Rs.{toINRd(Math.abs(r.unrealisedPnL))}</span>
                                : <span className="neutral">—</span>}
                            </td>
                            <td className="num" style={{ fontSize:'13px' }}>
                              {r.realisedPnL !== 0
                                ? <span className={r.realisedPnL>=0?'pnl-pos':'pnl-neg'}>{pnlSign(r.realisedPnL)}Rs.{toINRd(Math.abs(r.realisedPnL))}</span>
                                : <span className="neutral">—</span>}
                            </td>
                          </tr>
                        )
                      })}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>

          </>
        )}
      </main>

      {/* CSV Import Modal */}
      {importModal && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.6)', zIndex:9999, display:'flex', alignItems:'center', justifyContent:'center' }} onClick={() => setImportModal(null)}>
          <div style={{ background:'var(--bg)', border:'1px solid var(--border)', borderRadius:'12px', padding:'24px', width:'min(90vw, 820px)', maxHeight:'80vh', overflow:'auto' }} onClick={e => e.stopPropagation()}>
            <div style={{ fontFamily:'Bookman Old Style, serif', fontWeight:700, fontSize:'16px', color:'var(--text)', marginBottom:'6px' }}>Import CSV — Preview</div>
            <div style={{ fontSize:'11px', color:'var(--muted)', fontFamily:'DM Mono, monospace', marginBottom:'16px' }}>{importModal.rows.length} trades to import</div>
            <div style={{ overflow:'auto', maxHeight:'400px', border:'1px solid var(--border)', borderRadius:'6px' }}>
              <table style={{ width:'100%', borderCollapse:'collapse', fontSize:'11px' }}>
                <thead>
                  <tr style={{ background:'var(--surface)' }}>
                    {['Ticker','Direction','Account','Entry Date','Entry Price','Exit Price','Qty','Status'].map(h => (
                      <th key={h} style={{ padding:'8px 10px', textAlign:'left', borderBottom:'1px solid var(--border)', color:'var(--muted)', fontFamily:'DM Mono, monospace', fontSize:'9px', textTransform:'uppercase', whiteSpace:'nowrap' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {importModal.rows.slice(0, 25).map((row, i) => (
                    <tr key={i} style={{ borderBottom:'1px solid var(--border)', background:i%2===0?'transparent':'rgba(0,0,0,0.015)' }}>
                      {['Ticker','Direction','Account','Entry Date','Entry Price','Exit Price','Qty','Status'].map(h => (
                        <td key={h} style={{ padding:'7px 10px', fontFamily:'DM Mono, monospace', color:'var(--text)' }}>{row[h] || <span style={{ color:'var(--muted)' }}>—</span>}</td>
                      ))}
                    </tr>
                  ))}
                  {importModal.rows.length > 25 && (
                    <tr><td colSpan={8} style={{ padding:'10px', color:'var(--muted)', fontSize:'10px', textAlign:'center', fontFamily:'DM Mono, monospace' }}>...and {importModal.rows.length - 25} more rows</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div style={{ display:'flex', gap:'10px', marginTop:'20px', justifyContent:'flex-end' }}>
              <button onClick={() => setImportModal(null)} style={{ padding:'8px 20px', background:'none', border:'1px solid var(--border)', borderRadius:'6px', color:'var(--muted)', cursor:'pointer', fontFamily:'DM Mono, monospace', fontSize:'12px' }}>Cancel</button>
              <button onClick={handleConfirmImport} disabled={importing} style={{ padding:'8px 24px', background:'var(--accent)', border:'none', borderRadius:'6px', color:'#fff', cursor:importing?'not-allowed':'pointer', fontFamily:'DM Mono, monospace', fontSize:'12px', fontWeight:700, opacity:importing?0.7:1 }}>
                {importing ? 'Importing...' : `Import ${importModal.rows.length} Trades`}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
