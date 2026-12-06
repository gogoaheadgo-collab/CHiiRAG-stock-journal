import React, { useState, useEffect, useCallback, useMemo } from 'react'
import Head from 'next/head'
import { useRouter } from 'next/router'
import { supabase } from '../lib/supabase'
import { differenceInDays, format, startOfMonth, endOfMonth, eachDayOfInterval, isSameDay, subMonths, addMonths } from 'date-fns'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { useTableFilter, FilterDropdown } from '../components/TableFilter'
import Sidebar from '../components/Sidebar'
import { cachedJson, getPrices } from '../lib/clientCache'
import { getOwnData } from '../lib/ownData'

const ADMIN = 'gogoaheadgo@gmail.com'

function StatCard({ label, value, sub, color }) {
  return (
    <div className="stat-card" style={{ padding:'18px 20px' }}>
      <div style={{ fontSize:'10px', color:'var(--muted)', letterSpacing:'0.12em', textTransform:'uppercase', marginBottom:'8px', fontFamily:'DM Mono, monospace' }}>{label}</div>
      <div style={{ fontSize:'14px', fontWeight:700, fontFamily:"'DM Mono', monospace", color: color||'var(--text)', lineHeight:1.3, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', maxWidth:'100%' }}>{value}</div>
      {sub && <div style={{ fontSize:'11px', color:'var(--muted)', marginTop:'6px', fontFamily:'DM Mono, monospace' }}>{sub}</div>}
    </div>
  )
}

function PnLCalendar({ trades, allExecs, resultAnnouncements = [] }) {
  const [month, setMonth] = useState(new Date())
  const [selectedCalDay, setSelectedCalDay] = useState(null)
  const days = eachDayOfInterval({ start: startOfMonth(month), end: endOfMonth(month) })
  const startDow = startOfMonth(month).getDay()
  // Realised P&L is booked on each exit's date: every sell (partial or full) counts on its own sell date,
  // (sell price − entry price) × qty. A trade closed without any sell recorded counts on its exit date.
  const dailyPnL = {}
  const tradeById = {}
  trades.forEach(t => { tradeById[t.id] = t })
  const execsByTrade = {}
  ;(allExecs || []).forEach(e => { if (tradeById[e.trade_id]) (execsByTrade[e.trade_id] ||= []).push(e) })
  const sellDate = e => String(e.date || e.created_at || '').split('T')[0]
  Object.values(execsByTrade).flat().forEach(e => {
    const d = sellDate(e); if (!d) return
    dailyPnL[d] = (dailyPnL[d] || 0) + (Number(e.price) - Number(tradeById[e.trade_id].entry_price)) * Number(e.quantity)
  })
  trades.forEach(trade => {
    if (trade.status !== 'CLOSED' || !trade.exit_date || !trade.exit_price || execsByTrade[trade.id]) return
    const d = String(trade.exit_date).split('T')[0]
    dailyPnL[d] = (dailyPnL[d] || 0) + (Number(trade.exit_price) - Number(trade.entry_price)) * Number(trade.quantity)
  })
  const toINRd = n => Number(n||0).toLocaleString('en-IN', { minimumFractionDigits:2, maximumFractionDigits:2 })

  // Result announcements map: dateStr → [{ticker, stock_name}]
  const resultDatesMap = {}
  ;(resultAnnouncements || []).forEach(r => {
    if (!resultDatesMap[r.result_date]) resultDatesMap[r.result_date] = []
    resultDatesMap[r.result_date].push({ ticker: r.ticker, stock_name: r.stock_name })
  })

  // Executions on the selected day + directly-closed trades (no executions)
  // Sells (partial or full) on the selected day + trades closed that day without any sells recorded
  const dayExecs = selectedCalDay ? Object.values(execsByTrade).flat().filter(e => sellDate(e) === selectedCalDay) : []
  const dayDirectTrades = selectedCalDay
    ? trades.filter(t => t.status === 'CLOSED' && t.exit_price && !execsByTrade[t.id] && String(t.exit_date || '').split('T')[0] === selectedCalDay)
    : []

  return (
    <div style={{ background:'var(--surface)', border:'1px solid var(--border)', borderRadius:'8px', padding:'16px' }}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'16px' }}>
        <button onClick={() => setMonth(m => subMonths(m,1))} style={{ background:'none', border:'1px solid var(--border)', color:'var(--muted)', borderRadius:'4px', padding:'4px 10px', cursor:'pointer' }}>‹</button>
        <div style={{ textAlign:'center' }}>
          <div style={{ fontFamily:'Bookman Old Style, serif', fontWeight:700, fontSize:'14px', color:'var(--text)' }}>{format(month,'MMMM yyyy')}</div>
          {(() => {
            const monthTotal = Object.entries(dailyPnL)
              .filter(([k]) => k.startsWith(format(month,'yyyy-MM')))
              .reduce((s,[,v]) => s+v, 0)
            return monthTotal !== 0 ? (
              <div style={{ fontSize:'11px', fontWeight:700, fontFamily:'DM Mono, monospace', color:monthTotal>=0?'var(--bull)':'var(--bear)', marginTop:'2px' }}>
                {format(month,'MMM')} P&L: {monthTotal>=0?'+':'−'}{Math.abs(monthTotal).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}
              </div>
            ) : null
          })()}
        </div>
        <button onClick={() => setMonth(m => addMonths(m,1))} style={{ background:'none', border:'1px solid var(--border)', color:'var(--muted)', borderRadius:'4px', padding:'4px 10px', cursor:'pointer' }}>›</button>
      </div>
      <div style={{ display:'grid', gridTemplateColumns:'repeat(7,1fr)', gap:'4px', marginBottom:'3px' }}>
        {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d => (
          <div key={d} style={{ textAlign:'center', fontSize:'11px', color:'var(--muted)', padding:'4px 0' }}>{d}</div>
        ))}
      </div>
      <div style={{ display:'grid', gridTemplateColumns:'repeat(7,1fr)', gap:'4px' }}>
        {Array.from({ length: startDow }).map((_,i) => <div key={`e${i}`} />)}
        {days.map(day => {
          const key = format(day,'yyyy-MM-dd')
          const pnl = dailyPnL[key]
          const isToday = isSameDay(day, new Date())
          const isSelDay = selectedCalDay === key
          return (
            <div key={key}
              onClick={() => (pnl != null || resultDatesMap[key]) && setSelectedCalDay(prev => prev === key ? null : key)}
              style={{
                borderRadius:'4px', padding:'8px 6px', textAlign:'center', minHeight:'56px',
                background: isSelDay
                  ? (pnl!=null ? (pnl>=0?'rgba(14,165,233,0.2)':'rgba(239,68,68,0.2)') : 'rgba(124,58,237,0.2)')
                  : pnl!=null ? (pnl>=0?'rgba(14,165,233,0.08)':'rgba(239,68,68,0.08)')
                  : resultDatesMap[key] ? 'rgba(124,58,237,0.08)' : 'transparent',
                border: isSelDay
                  ? `2px solid ${pnl!=null?(pnl>=0?'var(--bull)':'var(--bear)'):'#7c3aed'}`
                  : isToday ? '1px solid var(--accent)'
                  : pnl!=null ? (pnl>=0?'1px solid rgba(0,230,118,0.3)':'1px solid rgba(255,71,87,0.3)')
                  : resultDatesMap[key] ? '1px solid rgba(124,58,237,0.4)' : '1px solid transparent',
                cursor: (pnl!=null || resultDatesMap[key]) ? 'pointer' : 'default',
              }}>
              <div style={{ fontSize:'12px', color:isSelDay?(pnl!=null?(pnl>=0?'var(--bull)':'var(--bear)'):'#a78bfa'):isToday?'var(--accent)':'var(--muted)', fontWeight:isToday||isSelDay?700:400 }}>{format(day,'d')}</div>
              {pnl!=null && (
                <div style={{ fontSize:'10px', fontWeight:700, marginTop:'2px', color:pnl>=0?'var(--bull)':'var(--bear)', fontFamily:'DM Mono, monospace' }}>
                  {pnl>=0?'+':'−'}Rs.{toINRd(Math.abs(pnl))}
                </div>
              )}
              {resultDatesMap[key] && (
                <div style={{ display:'flex', justifyContent:'center', marginTop:'3px', gap:'2px' }}>
                  <div style={{ width:'5px', height:'5px', borderRadius:'50%', background:'#7c3aed' }} />
                </div>
              )}
            </div>
          )
        })}
      </div>
      <div style={{ display:'flex', gap:'16px', marginTop:'10px', justifyContent:'center' }}>
        <div style={{ display:'flex', alignItems:'center', gap:'4px' }}>
          <div style={{ width:'10px', height:'10px', borderRadius:'2px', background:'rgba(14,165,233,0.3)', border:'1px solid rgba(0,230,118,0.5)' }} />
          <span style={{ fontSize:'9px', color:'var(--muted)' }}>Profit day</span>
        </div>
        <div style={{ display:'flex', alignItems:'center', gap:'4px' }}>
          <div style={{ width:'10px', height:'10px', borderRadius:'2px', background:'rgba(239,68,68,0.3)', border:'1px solid rgba(255,71,87,0.5)' }} />
          <span style={{ fontSize:'9px', color:'var(--muted)' }}>Loss day</span>
        </div>
        <div style={{ display:'flex', alignItems:'center', gap:'4px' }}>
          <div style={{ width:'10px', height:'10px', borderRadius:'50%', background:'rgba(124,58,237,0.5)', border:'1px solid rgba(124,58,237,0.8)' }} />
          <span style={{ fontSize:'9px', color:'var(--muted)' }}>Results day</span>
        </div>
        {selectedCalDay && (
          <button onClick={() => setSelectedCalDay(null)} style={{ fontSize:'9px', color:'var(--muted)', background:'none', border:'1px solid var(--border)', borderRadius:'3px', padding:'1px 8px', cursor:'pointer', fontFamily:'DM Mono, monospace' }}>✕ clear</button>
        )}
      </div>

      {/* Day Detail Panel */}
      {selectedCalDay && (dayExecs.length > 0 || dayDirectTrades.length > 0 || (resultDatesMap[selectedCalDay]?.length > 0)) && (
        <div style={{ marginTop:'16px', borderTop:'1px solid var(--border)', paddingTop:'14px' }}>
          <div style={{ fontSize:'11px', fontWeight:700, fontFamily:'DM Mono, monospace', color:'var(--text)', marginBottom:'10px' }}>
            {new Date(selectedCalDay+'T00:00:00').toLocaleDateString('en-IN',{ weekday:'long', day:'numeric', month:'long', year:'numeric' })}
            <span style={{ marginLeft:'8px', fontSize:'10px', color:'var(--muted)', fontWeight:400 }}>{dayExecs.length + dayDirectTrades.length} exit{(dayExecs.length + dayDirectTrades.length)>1?'s':''}</span>
          </div>
          {/* Results section — shown above exits */}
          {resultDatesMap[selectedCalDay]?.length > 0 && (
            <div style={{ marginBottom:'12px' }}>
              <div style={{ fontSize:'10px', fontWeight:700, fontFamily:'DM Mono, monospace', color:'#a78bfa', letterSpacing:'0.1em', marginBottom:'6px' }}>📊 RESULTS ANNOUNCEMENT</div>
              <div style={{ display:'flex', flexDirection:'column', gap:'6px' }}>
                {resultDatesMap[selectedCalDay].map((r, ri) => (
                  <div key={ri} style={{ background:'rgba(124,58,237,0.08)', border:'1px solid rgba(124,58,237,0.35)', borderRadius:'6px', padding:'8px 12px', borderLeft:'3px solid #7c3aed', display:'flex', alignItems:'center', justifyContent:'space-between' }}>
                    <div>
                      <span style={{ fontFamily:'DM Mono, monospace', fontWeight:800, fontSize:'13px', color:'var(--text)' }}>{r.ticker}</span>
                      {r.stock_name && r.stock_name !== r.ticker && (
                        <span style={{ marginLeft:'8px', fontSize:'10px', color:'var(--muted)' }}>{r.stock_name}</span>
                      )}
                    </div>
                    <div style={{ fontSize:'10px', fontWeight:700, fontFamily:'DM Mono, monospace', color:'#a78bfa', background:'rgba(124,58,237,0.15)', padding:'2px 8px', borderRadius:'3px' }}>RESULTS</div>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div style={{ display:'flex', flexDirection:'column', gap:'8px' }}>
            {dayExecs.map(exec => {
              const trade = trades.find(t => t.id === exec.trade_id)
              if (!trade) return null
              const origQty = Number(trade.quantity) || 0
              const investment = Number(trade.invested_capital) || (Number(trade.entry_price) * origQty)
              const mtfBase = investment - (Number(trade.actual_investment) || 0)
              const dayMtf = mtfBase > 0 && trade.mtf_interest_rate && trade.entry_date
                ? mtfBase * (Number(exec.quantity)/origQty) * trade.mtf_interest_rate * Math.max(1, Math.floor((new Date(exec.date) - new Date(trade.entry_date)) / 86400000)) / 36500
                : 0
              const pnl = (Number(exec.price) - Number(trade.entry_price)) * Number(exec.quantity)
              return (
                <div key={exec.id} style={{ background:'var(--bg)', border:`1px solid ${pnl>=0?'rgba(14,165,233,0.2)':'rgba(239,68,68,0.2)'}`, borderRadius:'6px', padding:'10px 14px', borderLeft:`3px solid ${pnl>=0?'var(--bull)':'var(--bear)'}` }}>
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', flexWrap:'wrap', gap:'6px' }}>
                    <div style={{ display:'flex', alignItems:'center', gap:'10px', flexWrap:'wrap' }}>
                      <span style={{ fontFamily:'DM Mono, monospace', fontWeight:800, fontSize:'13px', color:'var(--text)' }}>{trade.ticker}</span>
                      {trade.account && <span style={{ fontSize:'10px', color:'var(--muted)', fontFamily:'DM Mono, monospace', background:'var(--surface)', padding:'1px 7px', borderRadius:'3px' }}>{trade.account}</span>}
                      <span style={{ fontSize:'10px', fontFamily:'DM Mono, monospace', color:'var(--muted)' }}>
                        Sell {Number(exec.quantity).toLocaleString('en-IN')} × Rs.{toINRd(Number(exec.price))}
                      </span>
                    </div>
                    <div style={{ display:'flex', alignItems:'center', gap:'12px' }}>
                      {dayMtf > 0 && (
                        <div style={{ textAlign:'right' }}>
                          <div style={{ fontSize:'9px', color:'var(--muted)', fontFamily:'DM Mono, monospace', letterSpacing:'0.08em' }}>MTF INT</div>
                          <div style={{ fontSize:'11px', fontWeight:700, fontFamily:'DM Mono, monospace', color:'var(--gold)' }}>Rs.{toINRd(dayMtf)}</div>
                        </div>
                      )}
                      <div style={{ textAlign:'right' }}>
                        <div style={{ fontSize:'9px', color:'var(--muted)', fontFamily:'DM Mono, monospace', letterSpacing:'0.08em' }}>P&L</div>
                        <div style={{ fontSize:'14px', fontWeight:800, fontFamily:'DM Mono, monospace', color:pnl>=0?'var(--bull)':'var(--bear)' }}>
                          {pnl>=0?'+':'−'}Rs.{toINRd(Math.abs(pnl))}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
            {dayDirectTrades.map(trade => {
              const pnl = (Number(trade.exit_price) - Number(trade.entry_price)) * Number(trade.quantity)
              return (
                <div key={trade.id} style={{ background:'var(--bg)', border:`1px solid ${pnl>=0?'rgba(14,165,233,0.2)':'rgba(239,68,68,0.2)'}`, borderRadius:'6px', padding:'10px 14px', borderLeft:`3px solid ${pnl>=0?'var(--bull)':'var(--bear)'}` }}>
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', flexWrap:'wrap', gap:'6px' }}>
                    <div style={{ display:'flex', alignItems:'center', gap:'10px', flexWrap:'wrap' }}>
                      <span style={{ fontFamily:'DM Mono, monospace', fontWeight:800, fontSize:'13px', color:'var(--text)' }}>{trade.ticker}</span>
                      {trade.account && <span style={{ fontSize:'10px', color:'var(--muted)', fontFamily:'DM Mono, monospace', background:'var(--surface)', padding:'1px 7px', borderRadius:'3px' }}>{trade.account}</span>}
                      <span style={{ fontSize:'10px', fontFamily:'DM Mono, monospace', color:'var(--muted)' }}>
                        Exit {Number(trade.quantity).toLocaleString('en-IN')} × Rs.{toINRd(Number(trade.exit_price))}
                      </span>
                    </div>
                    <div style={{ textAlign:'right' }}>
                      <div style={{ fontSize:'9px', color:'var(--muted)', fontFamily:'DM Mono, monospace', letterSpacing:'0.08em' }}>P&L</div>
                      <div style={{ fontSize:'14px', fontWeight:800, fontFamily:'DM Mono, monospace', color:pnl>=0?'var(--bull)':'var(--bear)' }}>
                        {pnl>=0?'+':'−'}Rs.{toINRd(Math.abs(pnl))}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

// ── Indian Financial Year helpers (Apr 1 – Mar 31) ──
function getFYLabel(dateStr) {
  if (!dateStr) return null
  const d = new Date(dateStr)
  const startYear = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1
  return `FY ${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`
}

function getFYDateRange(fyLabel) {
  const m = fyLabel?.match(/FY (\d{4})/)
  if (!m) return { start: null, end: null }
  const startYear = Number(m[1])
  return { start: `${startYear}-04-01`, end: `${startYear + 1}-03-31` }
}

function getFYQuarterRange(fyLabel, quarterNum) {
  const m = fyLabel?.match(/FY (\d{4})/)
  if (!m) return { start: null, end: null }
  const startYear = Number(m[1])
  const endYear = startYear + 1
  const ranges = {
    1: { start: `${startYear}-04-01`, end: `${startYear}-06-30` },
    2: { start: `${startYear}-07-01`, end: `${startYear}-09-30` },
    3: { start: `${startYear}-10-01`, end: `${startYear}-12-31` },
    4: { start: `${endYear}-01-01`, end: `${endYear}-03-31` },
  }
  return ranges[quarterNum] || { start: null, end: null }
}

function getMonthDateRange(monthStr) {
  const [y, m] = monthStr.split('-').map(Number)
  const start = `${monthStr}-01`
  const end = format(endOfMonth(new Date(y, m - 1, 1)), 'yyyy-MM-dd')
  return { start, end }
}

function clamp(v, min, max) { return Math.min(max, Math.max(min, v)) }

export default function Dashboard() {
  const router = useRouter()
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(false)
  const [trades, setTrades] = useState([])
  const [executions, setExecutions] = useState({})
  const [livePrices, setLivePrices] = useState({})
  const [ownAccounts, setOwnAccounts] = useState([])
  const [mirroredAccounts, setMirroredAccounts] = useState([])
  const [resultAnnouncements, setResultAnnouncements] = useState([])
  const [mirroredTrades, setMirroredTrades] = useState({})
  const [mirroredExecs, setMirroredExecs] = useState({})
  const [mirroredSubAccounts, setMirroredSubAccounts] = useState({})
  const [allSubscribers, setAllSubscribers] = useState([])
  const [sharedAdminTrades, setSharedAdminTrades] = useState([])
  const [sharedAdminExecs, setSharedAdminExecs] = useState([])
  const [selectedAccounts, setSelectedAccounts] = useState(() => {
    if (typeof window === 'undefined') return new Set()
    try {
      const saved = localStorage.getItem('dashboard_selected_accounts')
      return saved ? new Set(JSON.parse(saved)) : new Set()
    } catch { return new Set() }
  })
  const [selectedFY, setSelectedFY] = useState('ALL')
  const [selectedQuarter, setSelectedQuarter] = useState('ALL')
  const [selectedMonth, setSelectedMonth] = useState('ALL')
  // Monthly P&L table: account groups (saved in this browser) and the group being created/edited
  const [pnlGroups, setPnlGroups] = useState(() => {
    if (typeof window === 'undefined') return []
    try { return JSON.parse(localStorage.getItem('dashboard_pnl_groups') || '[]') } catch { return [] }
  })
  const [groupModal, setGroupModal] = useState(null)   // { id?, name, members: [] }
  const savePnlGroups = list => { setPnlGroups(list); try { localStorage.setItem('dashboard_pnl_groups', JSON.stringify(list)) } catch {} }
  // Monthly P&L table: row order and hidden rows (saved in this browser). Keys: 'g:<id>' / 'a:<name>'
  const [pnlLayout, setPnlLayout] = useState(() => {
    const empty = { order: [], hidden: [] }
    if (typeof window === 'undefined') return empty
    try { return { ...empty, ...JSON.parse(localStorage.getItem('dashboard_pnl_layout') || '{}') } } catch { return empty }
  })
  const [showHiddenPnl, setShowHiddenPnl] = useState(false)
  const [pnlDrag, setPnlDrag] = useState(null)   // { key, over } while a row is being dragged
  const savePnlLayout = next => { setPnlLayout(next); try { localStorage.setItem('dashboard_pnl_layout', JSON.stringify(next)) } catch {} }
  // Monthly P&L table: FY start year (Apr–Mar)
  const [pnlFY, setPnlFY] = useState(() => { const d = new Date(); return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1 })

  const isAdmin = session?.user?.email === ADMIN
  const getToken = async () => (await supabase.auth.getSession()).data.session?.access_token

  useEffect(() => {
    supabase.auth.getSession().then(({ data:{ session:s } }) => { setSession(s); if (!s) router.push('/') })
    const { data:{ subscription } } = supabase.auth.onAuthStateChange((_,s) => { setSession(s); if (!s) router.push('/') })
    return () => subscription.unsubscribe()
  }, [])

  const loadData = useCallback(async (silent = false) => {
    if (!session) return
    if (!silent) setLoading(prev => trades.length === 0 ? true : prev)
    const { tData: tradesData, eData: execsData, aData: accountsData } = await getOwnData(session.user.id)
    if (Array.isArray(accountsData)) setOwnAccounts(accountsData)
    if (Array.isArray(tradesData)) {
      setTrades(tradesData)
      const execMap = {}
      tradesData.forEach(t => { execMap[t.id] = [] })
      ;(execsData || []).forEach(e => { if (execMap[e.trade_id] !== undefined) execMap[e.trade_id].push(e) })
      setExecutions(execMap)
      getPrices(tradesData.filter(t=>t.status==='OPEN').map(t=>t.ticker)).then(px => setLivePrices(prev => ({ ...prev, ...px })))
    }
    setLoading(false)
    // Fetch result announcements (no auth required)
    try {
      const raData = await cachedJson('/api/result-announcements', '')
      if (Array.isArray(raData)) setResultAnnouncements(raData)
    } catch {}
  }, [session])

  useEffect(() => { if (session) loadData() }, [session, loadData])


  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('dashboard_selected_accounts', JSON.stringify([...selectedAccounts]))
    }
  }, [selectedAccounts])

  const toggleAccount = (name) => {
    setSelectedAccounts(prev => {
      const next = new Set(prev)
      next.has(name) ? next.delete(name) : next.add(name)
      return next
    })
  }

  // Load shared admin accounts for subscribers
  useEffect(() => {
    if (!session || session.user.email === ADMIN) return
    const load = async () => {
      const token = await getToken()
      // Use dedicated subscriber endpoint — not admin-only one
      const data = await cachedJson('/api/shared-account-trades', token)
      if (!data || data.error || !data.trades) return
      setSharedAdminTrades(data.trades)
      setSharedAdminExecs(data.executions||[])
      // Fetch live prices for shared open trades
      getPrices(data.trades.filter(t=>t.status==='OPEN').map(t=>t.ticker)).then(px => setLivePrices(prev => ({ ...prev, ...px })))
    }
    load()
  }, [session])

  useEffect(() => {
    if (session?.user?.email !== ADMIN) return
    const load = async () => {
      const token = await getToken()
      const [data, allSubs] = await Promise.all([
        cachedJson('/api/admin/mirror', token),
        cachedJson('/api/admin/all-subscribers', token),
      ])
      if (!Array.isArray(data)) return
      setMirroredAccounts(data)
      if (Array.isArray(allSubs)) setAllSubscribers(allSubs)
      const allToFetch = [
        ...data.map(m => ({ id: m.subscriber_id, name: m.subscriber_name || m.subscriber_email || '', isMirrored: true })),
        ...(Array.isArray(allSubs) ? allSubs.filter(s => !data.some(m => m.subscriber_id === s.id)).map(s => ({ id: s.id, name: s.name, isMirrored: false })) : [])
      ]
      allToFetch.forEach(async m => {
        const d = await cachedJson(`/api/admin/subscriber-trades?user_id=${m.id}`, token)
        if (d?.trades) {
          setMirroredTrades(prev=>({...prev,[m.id]:d.trades}))
          setMirroredExecs(prev=>({...prev,[m.id]:d.executions||[]}))
          setMirroredSubAccounts(prev=>({...prev,[m.id]:d.accounts||[]}))
          getPrices(d.trades.filter(t=>t.status==='OPEN').map(t=>t.ticker)).then(px => setLivePrices(prev => ({ ...prev, ...px })))
        }
      })
    }
    load()
  }, [session])

  const signOut = async () => { await supabase.auth.signOut(); window.location.href = '/' }

  const handleDeleteMyAccount = async () => {
    if (isAdmin) return
    const confirmed = window.confirm('⚠️ PERMANENTLY DELETE YOUR ACCOUNT?\n\nThis will erase ALL your trades, executions, and account history.\n\nThis CANNOT be undone.')
    if (!confirmed) return
    const typed = window.prompt('Type DELETE to confirm:')
    if (typed !== 'DELETE') { alert('Cancelled.'); return }
    try {
      const token = await getToken()
      const res = await fetch('/api/delete-account', { method:'DELETE', headers:{ Authorization:`Bearer ${token}` } })
      const data = await res.json()
      if (data.error) { alert('Error: ' + data.error); return }
      await supabase.auth.signOut()
      window.location.href = '/'
    } catch (e) { alert('Error: ' + e.message) }
  }

  const toINR = n => Number(n||0).toLocaleString('en-IN', { maximumFractionDigits:0 })
  const toINRd = n => Number(n||0).toLocaleString('en-IN', { minimumFractionDigits:2, maximumFractionDigits:2 })
  const fmtINR = n => {
    const num = Number(n)
    if (isNaN(num)) return '0.00'
    return num.toLocaleString('en-IN', { minimumFractionDigits:2, maximumFractionDigits:2 })
  }

  const calcMTF = (tradeList) => tradeList.reduce((s,t) => {
    if (!t.mtf_interest_rate||!t.entry_date) return s
    const totalVal = Number(t.invested_capital) || (Number(t.entry_price)*Number(t.quantity))
    if (!totalVal) return s
    const margin = Number(t.actual_investment) || 0
    const base = margin > 0 ? totalVal - margin : totalVal
    if (base<=0) return s
    const end = t.status==='CLOSED'&&t.exit_date ? new Date(t.exit_date) : new Date()
    return s + (base*t.mtf_interest_rate*Math.max(1,differenceInDays(end,new Date(t.entry_date))))/36500
  }, 0)

  const calcRealised = (tradeList, execList) => tradeList.reduce((sum,t) => {
    const execs = execList.filter(e=>e.trade_id===t.id)
    return sum + execs.reduce((s,e)=>s+(Number(e.price)-Number(t.entry_price))*Number(e.quantity),0)
  }, 0)

  const calcUnrealised = (tradeList, execList) => tradeList.filter(t=>t.status==='OPEN').reduce((sum,t) => {
    const cmp = livePrices[t.ticker]?.price; if (!cmp) return sum
    const soldQty = execList.filter(e=>e.trade_id===t.id).reduce((s,e)=>s+Number(e.quantity),0)
    const qty = Math.max(0, Number(t.quantity)-soldQty)
    return sum + (t.direction==='SHORT'?(Number(t.entry_price)-cmp)*qty:(cmp-Number(t.entry_price))*qty)
  }, 0)

  const allOwnExecs = Object.values(executions).flat()
  const ownTradeIds = new Set(trades.map(t => t.id))
  const ownUserId = session?.user?.id
  // Exclude mirrored subscribers who are the same user as admin (prevents double-count)
  // Also exclude unfetched subscribers — their data should not affect tiles
  const fetchedSubIds = new Set(mirroredAccounts.map(m => m.subscriber_id))
  const otherMirroredTrades = isAdmin
    ? Object.entries(mirroredTrades).filter(([subId]) => subId !== ownUserId && fetchedSubIds.has(subId)).flatMap(([, ts]) => ts)
    : []
  const allMirroredTrades = otherMirroredTrades.filter(t => !ownTradeIds.has(t.id))
  const mirroredTradeIds = new Set(allMirroredTrades.map(t => t.id))
  const allMirroredExecs = isAdmin
    ? Object.entries(mirroredExecs).filter(([subId]) => subId !== ownUserId && fetchedSubIds.has(subId)).flatMap(([, es]) => es).filter(e => mirroredTradeIds.has(e.trade_id))
    : []
  // For subscribers: include shared admin account trades
  const sharedExecsFiltered = sharedAdminTrades.length > 0
    ? sharedAdminExecs.filter(e => sharedAdminTrades.some(t => t.id === e.trade_id))
    : []
  const allTrades = [...trades, ...allMirroredTrades, ...(!isAdmin ? sharedAdminTrades : [])]
  const allExecs = [...allOwnExecs, ...allMirroredExecs, ...(!isAdmin ? sharedExecsFiltered : [])]

  // Attach _realised to closed trades for calendar
  const tradesWithRealised = allTrades.map(t => ({
    ...t,
    _realised: allExecs.filter(e=>e.trade_id===t.id).reduce((s,e)=>s+(Number(e.price)-Number(t.entry_price))*Number(e.quantity),0)
  }))

  // ── FY / Quarter / Month filter ──
  const fyOptions = useMemo(() => {
    const dates = allTrades.map(t => t.entry_date).filter(Boolean)
    if (dates.length === 0) return []
    const minDate = dates.reduce((a,b) => a < b ? a : b)
    const maxDate = dates.reduce((a,b) => a > b ? a : b)
    const minYear = Number(getFYLabel(minDate).match(/FY (\d{4})/)[1])
    const maxYear = Number(getFYLabel(maxDate).match(/FY (\d{4})/)[1])
    const opts = []
    for (let y = maxYear; y >= minYear; y--) opts.push(`FY ${y}-${String((y+1)%100).padStart(2,'0')}`)
    return opts
  }, [allTrades])

  const quarterOptions = selectedFY === 'ALL' ? [] : [1,2,3,4]

  const monthOptions = useMemo(() => {
    if (selectedFY === 'ALL') return []
    const startYear = Number(selectedFY.match(/FY (\d{4})/)[1])
    const allMonths = Array.from({ length: 12 }, (_, i) => ({
      monthIndex: (3 + i) % 12,
      year: i < 9 ? startYear : startYear + 1,
    }))
    const slice = selectedQuarter === 'ALL' ? allMonths : allMonths.slice((Number(selectedQuarter)-1)*3, Number(selectedQuarter)*3)
    return slice.map(({ year, monthIndex }) => ({
      value: `${year}-${String(monthIndex+1).padStart(2,'0')}`,
      label: format(new Date(year, monthIndex, 1), 'MMM yyyy'),
    }))
  }, [selectedFY, selectedQuarter])

  const { rangeStart, rangeEnd } = useMemo(() => {
    if (selectedFY === 'ALL') return { rangeStart: null, rangeEnd: null }
    if (selectedMonth !== 'ALL') { const r = getMonthDateRange(selectedMonth); return { rangeStart: r.start, rangeEnd: r.end } }
    if (selectedQuarter !== 'ALL') { const r = getFYQuarterRange(selectedFY, Number(selectedQuarter)); return { rangeStart: r.start, rangeEnd: r.end } }
    const r = getFYDateRange(selectedFY)
    return { rangeStart: r.start, rangeEnd: r.end }
  }, [selectedFY, selectedQuarter, selectedMonth])

  const handleFYChange = (v) => { setSelectedFY(v); setSelectedQuarter('ALL'); setSelectedMonth('ALL') }
  const handleQuarterChange = (v) => { setSelectedQuarter(v); setSelectedMonth('ALL') }

  const inExitRange = (t) => !rangeStart || (t.exit_date && t.exit_date.slice(0,10) >= rangeStart && t.exit_date.slice(0,10) <= rangeEnd)
  const inEntryRange = (t) => !rangeStart || (t.entry_date && t.entry_date.slice(0,10) >= rangeStart && t.entry_date.slice(0,10) <= rangeEnd)

  const openTrades = allTrades.filter(t=>t.status==='OPEN' && inEntryRange(t))
  const closedTrades = allTrades.filter(t=>t.status==='CLOSED' && inExitRange(t))
  const rangedTrades = [...openTrades, ...closedTrades]
  const totalRealised = calcRealised(rangedTrades, allExecs)
  const totalUnrealised = calcUnrealised(openTrades, allExecs)
  const totalMTF = calcMTF(rangedTrades)
  const wins = closedTrades.filter(t => {
    const r = allExecs.filter(e=>e.trade_id===t.id).reduce((s,e)=>s+(Number(e.price)-Number(t.entry_price))*Number(e.quantity),0)
    return r > 0
  })
  const winRate = closedTrades.length>0 ? (wins.length/closedTrades.length*100).toFixed(1) : '0.0'
  const totalInvested = openTrades.reduce((s,t)=>s+(Number(t.actual_investment)||Number(t.invested_capital)||0),0)
  const fundDeployed = openTrades.reduce((s, t) => {
    const totalQty = Number(t.quantity) || 0
    if (totalQty === 0) return s
    const soldQty = allExecs.filter(e => e.trade_id === t.id).reduce((sum, e) => sum + Number(e.quantity), 0)
    const currentQty = Math.max(0, totalQty - soldQty)
    const actualInv = Number(t.actual_investment) || (Number(t.entry_price) * totalQty) || 0
    return s + (currentQty * actualInv) / totalQty
  }, 0)

  const openPositions = useMemo(() => {
    const byTicker = {}
    openTrades.forEach(t => {
      const ticker = t.ticker.toUpperCase()
      if (!byTicker[ticker]) byTicker[ticker] = { ticker, trades: [], accounts: new Set() }
      byTicker[ticker].trades.push(t)
      if (t.account) byTicker[ticker].accounts.add(t.account)
    })
    return Object.values(byTicker).map(({ ticker, trades, accounts }) => {
      const cmp = livePrices[ticker]?.price || 0
      let currentQty = 0, unrealised = 0, realised = 0
      trades.forEach(t => {
        const totalQty = Number(t.quantity) || 0
        const soldQty = allExecs.filter(e => e.trade_id === t.id).reduce((s, e) => s + Number(e.quantity), 0)
        const qty = Math.max(0, totalQty - soldQty)
        currentQty += qty
        if (cmp && qty > 0) unrealised += t.direction === 'SHORT' ? (Number(t.entry_price) - cmp) * qty : (cmp - Number(t.entry_price)) * qty
        realised += allExecs.filter(e => e.trade_id === t.id).reduce((s, e) => s + (Number(e.price) - Number(t.entry_price)) * Number(e.quantity), 0)
      })
      return { ticker, currentQty, numAccounts: accounts.size, cmp, changePercent: livePrices[ticker]?.changePercent ?? null, unrealised, realised }
    }).sort((a, b) => a.ticker.localeCompare(b.ticker))
  }, [openTrades, allExecs, livePrices]) // eslint-disable-line react-hooks/exhaustive-deps

  const opColumns = useMemo(() => [
    { key:'ticker',      label:'TICKER',         getValue:      r => r.ticker,        sortable:true, filterable:true },
    { key:'currentQty',  label:'CURR QTY',       getSortValue:  r => r.currentQty,    sortable:true },
    { key:'numAccounts', label:'ACCOUNTS',        getSortValue:  r => r.numAccounts,   sortable:true, filterable:true, getValue: r => String(r.numAccounts) },
    { key:'cmp',         label:'CMP',             getSortValue:  r => r.cmp || 0,      sortable:true },
    { key:'unrealised',  label:'UNREALISED P&L',  getSortValue:  r => r.unrealised,    sortable:true },
    { key:'realised',    label:'REALISED P&L',    getSortValue:  r => r.realised,      sortable:true },
  ], [])

  const op = useTableFilter(openPositions, opColumns)

  // Build per-account breakdown — each own account separately + each mirrored subscriber
  const ownAccountNames = [...new Set(trades.map(t => t.account).filter(Boolean))]
  const subscriberBreakdown = isAdmin ? [
    ...ownAccountNames.map(accName => ({
      name: accName,
      trades: trades.filter(t => t.account === accName),
      execs: allOwnExecs.filter(e => trades.filter(t=>t.account===accName).some(t=>t.id===e.trade_id)),
      isOwn: true,
      available_fund: Number(ownAccounts.find(a => a.name === accName)?.available_fund) || 0,
    })),
    ...mirroredAccounts.map(m=>{
      const subTrades = allMirroredTrades.filter(t => (mirroredTrades[m.subscriber_id]||[]).some(mt=>mt.id===t.id))
      const subAccounts = mirroredSubAccounts[m.subscriber_id] || []
      const subTotalFund = subAccounts.reduce((s,a)=>s+(Number(a.available_fund)||0),0)
      return {
        name:(m.subscriber_name||m.subscriber_email||'').split(' ')[0]+"'s",
        trades: subTrades,
        execs: allMirroredExecs.filter(e => (mirroredTrades[m.subscriber_id]||[]).some(mt=>mt.id===e.trade_id)),
        isOwn: false,
        available_fund: subTotalFund,
      }
    }),
    ...allSubscribers
      .filter(s => !mirroredAccounts.some(m => m.subscriber_id === s.id) && s.id !== ownUserId)
      .map(s => {
        const subTrades = mirroredTrades[s.id] || []
        const subExecs = mirroredExecs[s.id] || []
        const subAccounts = mirroredSubAccounts[s.id] || []
        const subTotalFund = subAccounts.reduce((acc,a)=>acc+(Number(a.available_fund)||0),0)
        return {
          name: s.name + "'s",
          trades: subTrades,
          execs: subExecs,
          isOwn: false,
          isFetched: false,
          available_fund: subTotalFund,
        }
      })
  ] : []

  const breakdownRows = useMemo(() =>
    subscriberBreakdown.map(({ name, trades: t, execs: e, isOwn, isFetched = true, available_fund }) => {
      const deployed = t.filter(x => x.status === 'OPEN').reduce((s, x) => s + (Number(x.actual_investment) || Number(x.invested_capital) || 0), 0)
      return {
        name, isOwn, isFetched,
        _open: t.filter(x => x.status === 'OPEN').length,
        _closed: t.filter(x => x.status === 'CLOSED').length,
        _unr: calcUnrealised(t, e),
        _rel: calcRealised(t, e),
        _mtf: calcMTF(t),
        _avail: available_fund - deployed,
      }
    }), [subscriberBreakdown]) // eslint-disable-line react-hooks/exhaustive-deps

  const bdColumns = useMemo(() => [
    { key: 'name', label: 'Account', filterable: true, sortable: true },
    { key: '_open', label: 'Open', sortable: true },
    { key: '_closed', label: 'Closed', sortable: true },
    { key: '_unr', label: 'Unreal. P&L', sortable: true },
    { key: '_rel', label: 'Real. P&L', sortable: true },
    { key: '_mtf', label: 'MTF Int', sortable: true },
    { key: '_avail', label: 'Avail. Fund', sortable: true },
  ], [])

  const bd = useTableFilter(breakdownRows, bdColumns)

  // ── Monthly realised P&L per account — same account grouping and formula as Account Breakdown:
  //    Σ (sell price − entry price) × sell qty, each sell (partial or full) booked in the month of its sell date ──
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
  const fyOf = d => { const y = Number(d.slice(0,4)), m = Number(d.slice(5,7)); return m >= 4 ? y : y - 1 }
  const pnlFYs = [...new Set(subscriberBreakdown.flatMap(g => g.execs.map(e => String(e.date || '')).filter(d => /^\d{4}-\d{2}/.test(d)).map(fyOf)))]
  const curYM = new Date().toISOString().slice(0,7)
  if (!pnlFYs.includes(pnlFY)) pnlFYs.push(pnlFY)
  pnlFYs.sort((a,b) => b - a)
  // Months of the chosen FY (Apr → Mar), future months dropped, newest first
  const pnlMonths = Array.from({ length: 12 }, (_, i) => {
    const mi = (3 + i) % 12, y = i < 9 ? pnlFY : pnlFY + 1
    return { key: `${y}-${String(mi + 1).padStart(2,'0')}`, label: `${MONTHS[mi]} ${String(y).slice(2)}` }
  }).filter(m => m.key <= curYM).reverse()
  const monthlyRows = subscriberBreakdown.map(g => {
    // Same rule as the calendar: each sell (partial or full) in the month of its sell date;
    // a trade closed without any sell recorded in the month of its exit date
    const tradeById = Object.fromEntries(g.trades.map(t => [t.id, t]))
    const byMonth = {}
    const withSells = new Set()
    g.execs.forEach(e => {
      const t = tradeById[e.trade_id]; if (!t) return
      withSells.add(t.id)
      const ym = String(e.date || e.created_at || '').slice(0,7)
      byMonth[ym] = (byMonth[ym] || 0) + (Number(e.price) - Number(t.entry_price)) * Number(e.quantity)
    })
    g.trades.forEach(t => {
      if (t.status !== 'CLOSED' || !t.exit_date || !t.exit_price || withSells.has(t.id)) return
      const ym = String(t.exit_date).slice(0,7)
      byMonth[ym] = (byMonth[ym] || 0) + (Number(t.exit_price) - Number(t.entry_price)) * Number(t.quantity)
    })
    // Whole rupees, so group rows and TOTAL add up exactly to the figures on screen
    const months = pnlMonths.map(m => Math.round(byMonth[m.key] || 0))
    return { name: g.name, isOwn: g.isOwn, inCal: g.isFetched !== false, months, total: months.reduce((a,b) => a + b, 0), any: months.some(v => v !== 0) }
  })
  // Saved order first (rows not in it keep their natural order after), then hidden ones filtered out
  const pnlSort = (rows, keyOf) => {
    const pos = k => { const i = pnlLayout.order.indexOf(k); return i < 0 ? Infinity : i }
    return rows.map((r, i) => ({ r, i })).sort((a, b) => (pos(keyOf(a.r)) - pos(keyOf(b.r))) || (a.i - b.i)).map(x => x.r)
  }
  const isPnlHidden = k => pnlLayout.hidden.includes(k)
  const accountRowsSorted = pnlSort(monthlyRows, r => `a:${r.name}`)
  // TOTAL = every account the calendar counts (own + mirrored), hidden or not, so it equals the calendar's month P&L.
  // Subscribers who are not mirrored are listed but kept out of TOTAL (the calendar does not include them).
  const monthlyTotals = pnlMonths.map((_, i) => monthlyRows.filter(r => r.inCal).reduce((s, r) => s + r.months[i], 0))
  // Drag-and-drop: put the dragged row where the target row is, among the rows on screen in its section
  const dropPnlRow = (keys, from, to) => {
    const i = keys.indexOf(from), j = keys.indexOf(to)
    if (i < 0 || j < 0 || i === j) return
    const next = [...keys]; next.splice(i, 1); next.splice(j, 0, from)
    const rest = pnlLayout.order.filter(k => !next.includes(k))
    savePnlLayout({ ...pnlLayout, order: [...next, ...rest] })
  }
  const togglePnlHidden = key => savePnlLayout({ ...pnlLayout, hidden: isPnlHidden(key) ? pnlLayout.hidden.filter(k => k !== key) : [...pnlLayout.hidden, key] })
  // Group rows = sum of their member accounts' rows (members that no longer exist are ignored)
  const groupRows = pnlSort(pnlGroups, g => `g:${g.id}`).map(g => {
    const members = monthlyRows.filter(r => g.members.includes(r.name))
    const months = pnlMonths.map((_, i) => members.reduce((s, r) => s + r.months[i], 0))
    return { ...g, count: members.length, months, total: months.reduce((a,b) => a + b, 0) }
  })

  // ── PERFORMANCE METRICS ──
  const perfMetrics = useMemo(() => {
    const closedAll = tradesWithRealised.filter(t => t.status === 'CLOSED' && (!rangeStart || (t.exit_date && t.exit_date.slice(0,10) >= rangeStart && t.exit_date.slice(0,10) <= rangeEnd)))
    const getRealisedPnL = (t) => {
      const te = allExecs.filter(e => e.trade_id === t.id)
      if (te.length > 0) return te.reduce((s, e) => s + (Number(e.price) - Number(t.entry_price)) * Number(e.quantity), 0)
      if (t.exit_price) return (Number(t.exit_price) - Number(t.entry_price)) * Number(t.quantity)
      return 0
    }
    const tradePnLs = closedAll.map(t => ({ ...t, _pnl: getRealisedPnL(t) }))
    const winT = tradePnLs.filter(t => t._pnl > 0)
    const lossT = tradePnLs.filter(t => t._pnl <= 0)

    const bestTrade = tradePnLs.length > 0 ? Math.max(...tradePnLs.map(t => t._pnl)) : 0
    const worstTrade = tradePnLs.length > 0 ? Math.min(...tradePnLs.map(t => t._pnl)) : 0
    const avgWin = winT.length > 0 ? winT.reduce((s, t) => s + t._pnl, 0) / winT.length : 0
    const avgLoss = lossT.length > 0 ? lossT.reduce((s, t) => s + t._pnl, 0) / lossT.length : 0

    const grossProfit = winT.reduce((s, t) => s + t._pnl, 0)
    const grossLoss = Math.abs(lossT.reduce((s, t) => s + t._pnl, 0))
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0
    const payoffRatio = Math.abs(avgLoss) > 0 ? avgWin / Math.abs(avgLoss) : 0
    const breakevenWR = payoffRatio > 0 ? (1 / (1 + payoffRatio)) * 100 : 0

    const winPct = tradePnLs.length > 0 ? winT.length / tradePnLs.length : 0
    const expectancy = (winPct * avgWin) + ((1 - winPct) * avgLoss)

    // Holding durations
    const holdMs = (t) => { if (!t.entry_date || !t.exit_date) return null; const ms = new Date(t.exit_date) - new Date(t.entry_date); return ms >= 0 ? ms : null }
    const winHMs = winT.map(holdMs).filter(x => x !== null)
    const lossHMs = lossT.map(holdMs).filter(x => x !== null)
    const allHMs = tradePnLs.map(holdMs).filter(x => x !== null)
    const avgWinHold = winHMs.length > 0 ? winHMs.reduce((s, x) => s + x, 0) / winHMs.length : 0
    const avgLossHold = lossHMs.length > 0 ? lossHMs.reduce((s, x) => s + x, 0) / lossHMs.length : 0
    const avgAllHold = allHMs.length > 0 ? allHMs.reduce((s, x) => s + x, 0) / allHMs.length : 0
    const fmtDur = (ms) => {
      if (!ms) return '—'
      const d = Math.floor(ms / 86400000), h = Math.floor((ms % 86400000) / 3600000), m = Math.floor((ms % 3600000) / 60000)
      if (d > 0) return `${d}d ${h}h ${m}m`
      if (h > 0) return `${h}h ${m}m`
      return `${m}m`
    }

    // Best / Worst day P&L
    const dPnL = {}
    allExecs.forEach(exec => {
      const trade = allTrades.find(t => t.id === exec.trade_id); if (!trade) return
      const dt = (exec.date || exec.created_at || '').split('T')[0]; if (!dt) return
      dPnL[dt] = (dPnL[dt] || 0) + (Number(exec.price) - Number(trade.entry_price)) * Number(exec.quantity)
    })
    closedAll.forEach(t => {
      if (!t.exit_date || !t.exit_price || allExecs.some(e => e.trade_id === t.id)) return
      const dt = t.exit_date.split('T')[0]
      dPnL[dt] = (dPnL[dt] || 0) + (Number(t.exit_price) - Number(t.entry_price)) * Number(t.quantity)
    })
    const dVals = Object.values(dPnL)
    const bestDay = dVals.length > 0 ? Math.max(...dVals) : 0
    const worstDay = dVals.length > 0 ? Math.min(...dVals) : 0

    // Consecutive wins/losses + current streak
    const sorted = [...tradePnLs].sort((a, b) => new Date(a.exit_date || a.updated_at) - new Date(b.exit_date || b.updated_at))
    let maxCW = 0, maxCL = 0, cw = 0, cl = 0
    sorted.forEach(t => { if (t._pnl > 0) { cw++; cl = 0; maxCW = Math.max(maxCW, cw) } else { cl++; cw = 0; maxCL = Math.max(maxCL, cl) } })
    let streak = 0, sType = null
    for (let i = sorted.length - 1; i >= 0; i--) {
      const w = sorted[i]._pnl > 0
      if (sType === null) { sType = w ? 'W' : 'L'; streak = 1 }
      else if ((w && sType === 'W') || (!w && sType === 'L')) streak++
      else break
    }

    // Max Drawdown (equity curve peak to trough)
    let peak = 0, maxDD = 0, cum = 0
    sorted.forEach(t => { cum += t._pnl; if (cum > peak) peak = cum; maxDD = Math.max(maxDD, peak - cum) })

    // R-Multiple (only trades with stop_loss set)
    const withSL = tradePnLs.filter(t => t.stop_loss && Number(t.stop_loss) > 0 && Number(t.stop_loss) !== Number(t.entry_price))
    const rMults = withSL.map(t => { const risk = Math.abs(Number(t.entry_price) - Number(t.stop_loss)); return risk > 0 ? t._pnl / (risk * Number(t.quantity)) : null }).filter(x => x !== null)
    const avgR = rMults.length > 0 ? rMults.reduce((s, x) => s + x, 0) / rMults.length : null

    return {
      winCount: winT.length, lossCount: lossT.length,
      winRatePct: tradePnLs.length > 0 ? (winT.length / tradePnLs.length * 100) : 0,
      bestTrade, worstTrade, avgWin, avgLoss,
      profitFactor, payoffRatio, breakevenWR, expectancy,
      bestDay, worstDay,
      avgWinHold, avgLossHold, avgAllHold, fmtDur,
      maxConsWins: maxCW, maxConsLosses: maxCL,
      currentStreak: streak, streakType: sType,
      maxDrawdown: maxDD,
      avgRMultiple: avgR, slCount: withSL.length, totalClosed: tradePnLs.length,
      grossProfit, grossLoss,
    }
  }, [tradesWithRealised, allExecs, allTrades, rangeStart, rangeEnd]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── EDGE SCORE (composite metric) ──
  const edgeScore = useMemo(() => {
    const pm = perfMetrics
    if (pm.totalClosed === 0) return null
    const pfScore = Math.min(100, (pm.profitFactor === Infinity ? 3 : pm.profitFactor) / 3 * 100)
    const winScore = pm.winRatePct
    const ddScore = pm.grossProfit > 0 ? clamp(100 - (pm.maxDrawdown / pm.grossProfit * 100), 0, 100) : 100
    let score
    if (pm.avgRMultiple !== null) {
      const rScore = clamp(((pm.avgRMultiple + 1) / 3) * 100, 0, 100)
      score = 0.30 * pfScore + 0.30 * rScore + 0.20 * winScore + 0.20 * ddScore
    } else {
      score = (0.30 * pfScore + 0.20 * winScore + 0.20 * ddScore) / 0.70 * 100
    }
    const grade = score >= 90 ? 'A+' : score >= 80 ? 'A' : score >= 70 ? 'B+' : score >= 60 ? 'B' : score >= 50 ? 'C' : 'D'
    return { score: Math.round(score), grade }
  }, [perfMetrics])

  const periodLabel = selectedFY === 'ALL' ? 'All Time'
    : selectedMonth !== 'ALL' ? (monthOptions.find(m => m.value === selectedMonth)?.label || selectedFY)
    : selectedQuarter !== 'ALL' ? `Q${selectedQuarter} ${selectedFY}`
    : selectedFY

  const handleDownloadPDF = () => {
    try {
      const pm = perfMetrics
      const doc = new jsPDF()

      doc.setFontSize(16)
      doc.text('SMK Stock Journal — Performance Report', 14, 18)
      doc.setFontSize(11)
      doc.setTextColor(100)
      doc.text(periodLabel, 14, 26)
      doc.text(`Generated on ${format(new Date(), 'dd MMM yyyy')}`, 14, 32)
      doc.setTextColor(0)

      doc.setFontSize(12)
      doc.text('Summary', 14, 42)
      const summaryRows = [
        ['Win Rate', `${pm.winRatePct.toFixed(1)}%`],
        ['Profit Factor', pm.profitFactor === Infinity ? '∞' : pm.profitFactor.toFixed(2)],
        ['Avg R-Multiple', pm.avgRMultiple !== null ? `${pm.avgRMultiple >= 0 ? '+' : ''}${pm.avgRMultiple.toFixed(2)}R` : '—'],
        ['Max Drawdown', pm.maxDrawdown > 0 ? `-Rs.${fmtINR(pm.maxDrawdown)}` : '—'],
        ['Edge Score', edgeScore ? `${edgeScore.grade} · ${edgeScore.score}` : '—'],
        ['Total Realised P&L', `${totalRealised >= 0 ? '+' : '-'}Rs.${fmtINR(Math.abs(totalRealised))}`],
      ]
      autoTable(doc, {
        startY: 46,
        body: summaryRows,
        theme: 'plain',
        styles: { fontSize: 10 },
        columnStyles: { 0: { fontStyle: 'bold', cellWidth: 60 } },
      })

      const tableRows = tradesWithRealised
        .filter(t => t.status === 'CLOSED' && inExitRange(t))
        .map(t => [
          t.ticker, t.direction || '—', t.entry_date?.slice(0, 10) || '—', t.exit_date?.slice(0, 10) || '—',
          fmtINR(t.entry_price), fmtINR(t.exit_price), Number(t.quantity).toLocaleString('en-IN'),
          `${t._realised >= 0 ? '+' : '-'}Rs.${fmtINR(Math.abs(t._realised))}`,
        ])
      autoTable(doc, {
        startY: doc.lastAutoTable.finalY + 10,
        head: [['Ticker', 'Direction', 'Entry Date', 'Exit Date', 'Entry Price', 'Exit Price', 'Qty', 'Realised P&L']],
        body: tableRows,
        styles: { fontSize: 8 },
        headStyles: { fillColor: [30, 30, 30] },
      })

      doc.save(`SMK-Performance-Report-${periodLabel.replace(/\s+/g, '-')}.pdf`)
    } catch (e) {
      alert('Failed to generate PDF: ' + e.message)
    }
  }

  if (!session) return null

  return (
    <>
      <div className="tricolor-bar" />
      <Head><title>Dashboard — SMK Stock Journal</title></Head>
      <Sidebar
        active="Dashboard"
        isAdmin={isAdmin}
        user={session?.user}
        onSignOut={signOut}
        onDeleteAccount={!isAdmin ? handleDeleteMyAccount : undefined}
      />

      <main className="sidebar-offset" style={{ padding:'28px 32px 40px' }}>

        <div style={{ marginBottom:'20px', display:'flex', alignItems:'baseline', gap:'10px' }}>
          <h1 style={{ fontFamily:'Bookman Old Style, serif', fontWeight:800, fontSize:'24px', color:'var(--text)', margin:0 }}>
            {isAdmin ? 'Portfolio Overview' : 'My Dashboard'}
          </h1>
          {isAdmin && mirroredAccounts.length>0 && (
            <span style={{ fontSize:'10px', color:'var(--gold)', background:'rgba(245,158,11,0.1)', padding:'2px 8px', borderRadius:'4px', fontFamily:'DM Mono, monospace' }}>
              MY TRADES + {mirroredAccounts.length} MIRRORED
            </span>
          )}
        </div>

        {loading ? (
          <div style={{ textAlign:'center', padding:'60px', color:'var(--muted)' }}>Loading...</div>
        ) : (
          <>
            {/* FY / QUARTER / MONTH FILTER */}
            <div style={{ display:'flex', gap:'10px', alignItems:'center', marginBottom:'20px', flexWrap:'wrap' }}>
              <span style={{ fontSize:'10px', color:'var(--muted)', fontFamily:'DM Mono, monospace', letterSpacing:'0.08em', textTransform:'uppercase' }}>Period</span>
              <select value={selectedFY} onChange={e => handleFYChange(e.target.value)}
                style={{ background:'var(--surface)', border:'1px solid var(--border)', borderRadius:'6px', padding:'6px 10px', color:'var(--text)', fontSize:'12px', fontFamily:'DM Mono, monospace', outline:'none', cursor:'pointer' }}>
                <option value="ALL">All Time</option>
                {fyOptions.map(fy => <option key={fy} value={fy}>{fy}</option>)}
              </select>
              {selectedFY !== 'ALL' && (
                <select value={selectedQuarter} onChange={e => handleQuarterChange(e.target.value)}
                  style={{ background:'var(--surface)', border:'1px solid var(--border)', borderRadius:'6px', padding:'6px 10px', color:'var(--text)', fontSize:'12px', fontFamily:'DM Mono, monospace', outline:'none', cursor:'pointer' }}>
                  <option value="ALL">All Quarters</option>
                  {quarterOptions.map(q => <option key={q} value={q}>{`Q${q}`}</option>)}
                </select>
              )}
              {selectedFY !== 'ALL' && (
                <select value={selectedMonth} onChange={e => setSelectedMonth(e.target.value)}
                  style={{ background:'var(--surface)', border:'1px solid var(--border)', borderRadius:'6px', padding:'6px 10px', color:'var(--text)', fontSize:'12px', fontFamily:'DM Mono, monospace', outline:'none', cursor:'pointer' }}>
                  <option value="ALL">All Months</option>
                  {monthOptions.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              )}
              <button onClick={handleDownloadPDF}
                style={{ background:'var(--surface)', border:'1px solid var(--border)', borderRadius:'6px', padding:'6px 12px', color:'var(--text)', fontSize:'12px', fontFamily:'DM Mono, monospace', outline:'none', cursor:'pointer' }}>
                ⬇ Download PDF Report
              </button>
            </div>

            {/* STAT CARDS */}
            <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(180px, 1fr))', gap:'14px', marginBottom:'28px' }}>
              <StatCard label="Unrealised P&L" value={`${totalUnrealised>=0?'+':'−'}Rs.${fmtINR(Math.abs(totalUnrealised))}`} color={totalUnrealised>=0?'var(--bull)':'var(--bear)'} sub={`${openTrades.length} open positions`} />
              <StatCard label="Realised P&L" value={`${totalRealised>=0?'+':'−'}Rs.${fmtINR(Math.abs(totalRealised))}`} color={totalRealised>=0?'var(--bull)':'var(--bear)'} sub={`${closedTrades.length} closed trades`} />
              <StatCard label="Win Rate" value={`${winRate}%`} color="var(--accent)" sub={`${wins.length}W · ${closedTrades.length-wins.length}L`} />
              {edgeScore && (
                <StatCard label="Edge Score" value={`${edgeScore.grade} · ${edgeScore.score}`}
                  color={edgeScore.grade === 'A+' || edgeScore.grade === 'A' ? 'var(--bull)' : edgeScore.grade === 'B+' || edgeScore.grade === 'B' ? 'var(--gold)' : 'var(--bear)'}
                  sub={selectedFY === 'ALL' ? 'all time' : 'this period'} />
              )}
              <StatCard label="Fund Deployed" value={`Rs.${fmtINR(fundDeployed)}`} color="var(--accent)" sub={`across ${openTrades.length} open trades`} />
              <StatCard label="MTF Interest" value={`Rs.${fmtINR(totalMTF)}`} color="var(--gold)" sub="Accrued" />
              <StatCard label="Total Trades" value={allTrades.length} sub={`${openTrades.length} open · ${closedTrades.length} closed`} />
            </div>

            {/* ADMIN: per-account breakdown */}
            {isAdmin && subscriberBreakdown.length>1 && (
              <div style={{ background:'var(--surface)', border:'1px solid var(--border)', borderRadius:'8px', padding:'20px', marginBottom:'20px' }}>
                <div style={{ fontFamily:'Bookman Old Style, serif', fontWeight:700, fontSize:'13px', color:'var(--text)', marginBottom:'14px', display:'flex', alignItems:'center', gap:'10px' }}>
                  Account Breakdown
                  {selectedAccounts.size > 0 && (
                    <button onClick={() => setSelectedAccounts(new Set())}
                      style={{ fontSize:'10px', padding:'2px 10px', borderRadius:'4px', border:'1px solid var(--accent)', background:'var(--accent-dim)', color:'var(--accent)', cursor:'pointer', fontFamily:'DM Mono, monospace', fontWeight:600 }}>
                      Clear ({selectedAccounts.size})
                    </button>
                  )}
                </div>
                <table className="data-table">
                    <colgroup>
                      <col style={{ width:'4%' }} />
                      <col style={{ width:'18%' }} />
                      <col style={{ width:'7%' }} />
                      <col style={{ width:'7%' }} />
                      <col style={{ width:'16%' }} />
                      <col style={{ width:'16%' }} />
                      <col style={{ width:'16%' }} />
                      <col style={{ width:'16%' }} />
                    </colgroup>
                    <thead>
                      <tr>
                        <th style={{ padding:'8px 4px', textAlign:'center' }}>
                          {selectedAccounts.size > 0 && (
                            <span onClick={() => setSelectedAccounts(new Set())}
                              style={{ cursor:'pointer', fontSize:'10px', color:'var(--accent)', fontFamily:'DM Mono, monospace' }}>✕</span>
                          )}
                        </th>
                        {bdColumns.map(col => (
                          <th key={col.key} className={col.key !== 'name' ? 'r' : undefined} style={{ cursor:'pointer' }}
                            onClick={() => bd.handleSort(col.key)}>
                            <div className="col-header" style={col.key !== 'name' ? { justifyContent:'flex-end' } : undefined}>
                              <span>{col.label}</span>
                              <span className={`sort-arrow${bd.sortConfig?.key === col.key ? ' active' : ''}`}>
                                {bd.sortConfig?.key === col.key ? (bd.sortConfig.direction === 'asc' ? '↑' : '↓') : '↕'}
                              </span>
                              {col.filterable && (
                                <span className={`filter-icon${(bd.columnFilters[col.key]?.size || 0) > 0 ? ' has-filter' : ''}`}
                                  onClick={e => bd.openFilter(e, col.key)}>▼</span>
                              )}
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(() => {
                        const selected = bd.filteredData.filter(r => selectedAccounts.has(r.name))
                        const unselected = bd.filteredData.filter(r => !selectedAccounts.has(r.name))
                        const renderRow = (row) => {
                          const { name, isOwn, isFetched = true, _open, _closed, _unr, _rel, _mtf, _avail } = row
                          const isSel = selectedAccounts.has(name)
                          return (
                            <tr key={name} style={{ borderBottom:'1px solid var(--border)', background: isSel ? 'var(--accent-dim)' : 'transparent' }}>
                              <td style={{ padding:'8px 4px', textAlign:'center' }}>
                                <input type="checkbox" checked={isSel} onChange={() => toggleAccount(name)}
                                  style={{ cursor:'pointer', accentColor:'var(--accent)' }} />
                              </td>
                              <td style={{ padding:'8px 12px', fontFamily:'DM Mono, monospace', color:'var(--text)' }}>
                                <span style={{ fontWeight:700 }}>{name}</span>
                                {isOwn && <span style={{ marginLeft:'6px', fontSize:'8px', background:'var(--accent-dim)', color:'var(--accent)', padding:'1px 5px', borderRadius:'3px', fontWeight:600 }}>MINE</span>}
                                {!isOwn && isFetched && <span style={{ marginLeft:'6px', fontSize:'8px', background:'rgba(245,158,11,0.1)', color:'var(--gold)', padding:'1px 5px', borderRadius:'3px', fontWeight:600 }}>MIRRORED</span>}
                              </td>
                              <td style={{ padding:'8px 12px', textAlign:'right', color:'var(--accent)', fontFamily:'DM Mono, monospace' }}>{_open}</td>
                              <td style={{ padding:'8px 12px', textAlign:'right', color:'var(--muted)', fontFamily:'DM Mono, monospace' }}>{_closed}</td>
                              <td style={{ padding:'8px 12px', textAlign:'right', fontWeight:700, fontFamily:'DM Mono, monospace', color:_unr>=0?'var(--bull)':'var(--bear)' }}>{_unr>=0?'+':'−'}Rs.{toINR(Math.abs(_unr))}</td>
                              <td style={{ padding:'8px 12px', textAlign:'right', fontWeight:700, fontFamily:'DM Mono, monospace', color:_rel>=0?'var(--bull)':'var(--bear)' }}>{_rel>=0?'+':'−'}Rs.{toINR(Math.abs(_rel))}</td>
                              <td style={{ padding:'8px 12px', textAlign:'right', color:'var(--gold)', fontFamily:'DM Mono, monospace' }}>Rs.{toINRd(_mtf)}</td>
                              <td style={{ padding:'8px 12px', textAlign:'right', fontFamily:'DM Mono, monospace', fontWeight:600, color: _avail >= 0 ? 'var(--bull)' : 'var(--bear)' }}>
                                Rs.{toINR(Math.abs(_avail))}
                              </td>
                            </tr>
                          )
                        }

                        if (selectedAccounts.size === 0) {
                          const adminRows = bd.filteredData.filter(r => r.isOwn || r.isFetched !== false)
                          const unfetchedRows = bd.filteredData.filter(r => r.isFetched === false)
                          return (
                            <>
                              {adminRows.length > 0 && (
                                <>
                                  <tr>
                                    <td colSpan={8} style={{ padding:'6px 12px', background:'rgba(14,165,233,0.06)', borderTop:'2px solid var(--accent)', borderBottom:'1px solid var(--accent)' }}>
                                      <span style={{ fontFamily:'Bookman Old Style, serif', fontWeight:700, fontSize:'11px', color:'var(--accent)', letterSpacing:'0.08em' }}>ADMIN'S ACCOUNTS</span>
                                    </td>
                                  </tr>
                                  {adminRows.map(renderRow)}
                                </>
                              )}
                              {unfetchedRows.length > 0 && (
                                <>
                                  <tr>
                                    <td colSpan={8} style={{ padding:'6px 12px', background:'rgba(245,158,11,0.06)', borderTop:'2px solid var(--gold)', borderBottom:'1px solid var(--gold)' }}>
                                      <span style={{ fontFamily:'Bookman Old Style, serif', fontWeight:700, fontSize:'11px', color:'var(--gold)', letterSpacing:'0.08em' }}>SUBSCRIBER'S ACCOUNTS</span>
                                    </td>
                                  </tr>
                                  {unfetchedRows.map(renderRow)}
                                </>
                              )}
                            </>
                          )
                        }

                        const totOpen = selected.reduce((s, r) => s + r._open, 0)
                        const totClosed = selected.reduce((s, r) => s + r._closed, 0)
                        const totUnr = selected.reduce((s, r) => s + r._unr, 0)
                        const totRel = selected.reduce((s, r) => s + r._rel, 0)
                        const totMtf = selected.reduce((s, r) => s + r._mtf, 0)
                        const totAvail = selected.filter(r => r._avail !== null).reduce((s, r) => s + r._avail, 0)

                        const adminRows = bd.filteredData.filter(r => r.isOwn || r.isFetched !== false)
                        const adminSelected = adminRows.filter(r => selectedAccounts.has(r.name))
                        const adminUnselected = adminRows.filter(r => !selectedAccounts.has(r.name))
                        const unfetchedRows = bd.filteredData.filter(r => r.isFetched === false)
                        return (
                          <>
                            <tr>
                              <td colSpan={8} style={{ padding:'6px 12px', background:'rgba(14,165,233,0.06)', borderTop:'2px solid var(--accent)', borderBottom:'1px solid var(--accent)' }}>
                                <span style={{ fontFamily:'Bookman Old Style, serif', fontWeight:700, fontSize:'11px', color:'var(--accent)', letterSpacing:'0.08em' }}>ADMIN'S ACCOUNTS</span>
                              </td>
                            </tr>
                            {adminSelected.map(renderRow)}
                            {selected.length > 0 && (
                              <tr style={{ borderTop:'2px solid var(--accent)', background:'var(--accent-dim)' }}>
                                <td style={{ padding:'10px 4px', textAlign:'center' }}>
                                  <span style={{ fontSize:'12px', fontWeight:800, color:'var(--accent)', fontFamily:'DM Mono, monospace' }}>Σ</span>
                                </td>
                                <td style={{ padding:'10px 12px', fontFamily:'DM Mono, monospace', fontWeight:800, color:'var(--accent)', fontSize:'14px' }}>
                                  Selected Total ({selected.length})
                                </td>
                                <td style={{ padding:'10px 12px', textAlign:'right', color:'var(--accent)', fontFamily:'DM Mono, monospace', fontWeight:800, fontSize:'14px' }}>{totOpen}</td>
                                <td style={{ padding:'10px 12px', textAlign:'right', color:'var(--muted)', fontFamily:'DM Mono, monospace', fontWeight:800, fontSize:'14px' }}>{totClosed}</td>
                                <td style={{ padding:'10px 12px', textAlign:'right', fontWeight:800, fontFamily:'DM Mono, monospace', fontSize:'14px', color:totUnr>=0?'var(--bull)':'var(--bear)' }}>{totUnr>=0?'+':'−'}Rs.{toINR(Math.abs(totUnr))}</td>
                                <td style={{ padding:'10px 12px', textAlign:'right', fontWeight:800, fontFamily:'DM Mono, monospace', fontSize:'14px', color:totRel>=0?'var(--bull)':'var(--bear)' }}>{totRel>=0?'+':'−'}Rs.{toINR(Math.abs(totRel))}</td>
                                <td style={{ padding:'10px 12px', textAlign:'right', color:'var(--gold)', fontFamily:'DM Mono, monospace', fontWeight:800, fontSize:'14px' }}>Rs.{toINRd(totMtf)}</td>
                                <td style={{ padding:'10px 12px', textAlign:'right', fontFamily:'DM Mono, monospace', fontWeight:800, fontSize:'14px', color: totAvail >= 0 ? 'var(--bull)' : 'var(--bear)' }}>Rs.{toINR(Math.abs(totAvail))}</td>
                              </tr>
                            )}
                            {adminUnselected.length > 0 && (
                              <>
                                <tr><td colSpan={8} style={{ padding:'6px 0', border:'none' }}></td></tr>
                                {adminUnselected.map(renderRow)}
                              </>
                            )}
                            {unfetchedRows.length > 0 && (
                              <>
                                <tr>
                                  <td colSpan={8} style={{ padding:'6px 12px', background:'rgba(245,158,11,0.06)', borderTop:'2px solid var(--gold)', borderBottom:'1px solid var(--gold)' }}>
                                    <span style={{ fontFamily:'Bookman Old Style, serif', fontWeight:700, fontSize:'11px', color:'var(--gold)', letterSpacing:'0.08em' }}>SUBSCRIBER'S ACCOUNTS</span>
                                  </td>
                                </tr>
                                {unfetchedRows.map(renderRow)}
                              </>
                            )}
                          </>
                        )
                      })()}
                    </tbody>
                  </table>
                {bd.openFilterKey && (
                  <FilterDropdown
                    position={bd.filterDropPos}
                    uniqueValues={bd.getUniqueValues(bd.openFilterKey)}
                    hiddenValues={bd.columnFilters[bd.openFilterKey] || new Set()}
                    onToggle={v => bd.toggleFilterValue(bd.openFilterKey, v)}
                    onSelectAll={() => bd.selectAllFilter(bd.openFilterKey)}
                    onDeselectAll={() => bd.deselectAllFilter(bd.openFilterKey, bd.getUniqueValues(bd.openFilterKey))}
                    onClose={() => bd.setOpenFilterKey(null)}
                  />
                )}
              </div>
            )}

            {/* SUBSCRIBER: shared admin account breakdown */}
            {!isAdmin && sharedAdminTrades.length > 0 && (
              <div style={{ background:'var(--surface)', border:'2px solid var(--accent)', borderRadius:'8px', padding:'20px', marginBottom:'20px' }}>
                <div style={{ display:'flex', alignItems:'center', gap:'10px', marginBottom:'14px' }}>
                  <div style={{ fontFamily:'Bookman Old Style, serif', fontWeight:700, fontSize:'13px', color:'var(--text)' }}>🔗 Shared by Admin</div>
                  <span style={{ fontSize:'10px', background:'var(--accent-dim)', color:'var(--accent)', padding:'2px 8px', borderRadius:'4px', fontFamily:'DM Mono, monospace', fontWeight:700 }}>READ ONLY</span>
                </div>
                <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(140px,1fr))', gap:'10px', marginBottom:'14px' }}>
                  {[...new Set(sharedAdminTrades.map(t => t.account))].map(accName => {
                    const accTrades = sharedAdminTrades.filter(t => t.account === accName)
                    const accExecs = sharedExecsFiltered.filter(e => accTrades.some(t => t.id === e.trade_id))
                    const unr = calcUnrealised(accTrades, accExecs)
                    const rel = calcRealised(accTrades, accExecs)
                    const mtf = calcMTF(accTrades)
                    const open = accTrades.filter(t=>t.status==='OPEN').length
                    const closed = accTrades.filter(t=>t.status==='CLOSED').length
                    return (
                      <div key={accName} style={{ background:'var(--bg)', border:'1px solid var(--border)', borderRadius:'8px', padding:'12px 14px' }}>
                        <div style={{ fontFamily:'DM Mono, monospace', fontWeight:800, fontSize:'13px', color:'var(--accent)', marginBottom:'8px' }}>{accName}</div>
                        <div style={{ display:'flex', flexDirection:'column', gap:'4px' }}>
                          <div style={{ display:'flex', justifyContent:'space-between', fontSize:'10px' }}>
                            <span style={{ color:'var(--muted)', fontFamily:'DM Mono, monospace' }}>Unrealised</span>
                            <span style={{ fontWeight:700, color:unr>=0?'var(--bull)':'var(--bear)', fontFamily:'DM Mono, monospace' }}>{unr>=0?'+':'−'}Rs.{toINR(Math.abs(unr))}</span>
                          </div>
                          <div style={{ display:'flex', justifyContent:'space-between', fontSize:'10px' }}>
                            <span style={{ color:'var(--muted)', fontFamily:'DM Mono, monospace' }}>Realised</span>
                            <span style={{ fontWeight:700, color:rel>=0?'var(--bull)':'var(--bear)', fontFamily:'DM Mono, monospace' }}>{rel>=0?'+':'−'}Rs.{toINR(Math.abs(rel))}</span>
                          </div>
                          <div style={{ display:'flex', justifyContent:'space-between', fontSize:'10px' }}>
                            <span style={{ color:'var(--muted)', fontFamily:'DM Mono, monospace' }}>MTF Int</span>
                            <span style={{ color:'var(--gold)', fontFamily:'DM Mono, monospace' }}>Rs.{toINRd(mtf)}</span>
                          </div>
                          <div style={{ display:'flex', justifyContent:'space-between', fontSize:'10px', marginTop:'2px', paddingTop:'4px', borderTop:'1px solid var(--border)' }}>
                            <span style={{ color:'var(--accent)', fontFamily:'DM Mono, monospace', fontWeight:600 }}>{open} Open</span>
                            <span style={{ color:'var(--muted)', fontFamily:'DM Mono, monospace' }}>{closed} Closed</span>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* CALENDAR + RECENT EXITS */}
            <div style={{ display:'grid', gridTemplateColumns:'1fr 320px', gap:'16px', marginBottom:'20px' }}>
              <PnLCalendar trades={tradesWithRealised} allExecs={allExecs} resultAnnouncements={resultAnnouncements} />
              <div style={{ background:'var(--surface)', border:'1px solid var(--border)', borderRadius:'8px', padding:'20px' }}>
                <div style={{ fontFamily:'Bookman Old Style, serif', fontWeight:700, fontSize:'13px', color:'var(--text)', marginBottom:'14px' }}>Recent Exits</div>
                {closedTrades.length===0 ? (
                  <div style={{ color:'var(--muted)', fontSize:'11px', textAlign:'center', padding:'20px 0' }}>No closed trades yet</div>
                ) : (
                  <div style={{ display:'flex', flexDirection:'column', gap:'8px' }}>
                    {[...tradesWithRealised].filter(t=>t.status==='CLOSED').sort((a,b)=>new Date(b.exit_date||b.updated_at)-new Date(a.exit_date||a.updated_at)).slice(0,8).map(t => (
                      <div key={t.id} style={{
                        display:'flex', justifyContent:'space-between', alignItems:'center',
                        padding:'8px 10px', borderRadius:'5px',
                        background:t._realised>=0?'rgba(14,165,233,0.06)':'rgba(239,68,68,0.06)',
                        border:`1px solid ${t._realised>=0?'rgba(14,165,233,0.2)':'rgba(239,68,68,0.2)'}`,
                      }}>
                        <div>
                          <div style={{ fontWeight:700, fontSize:'12px', color:'var(--text)' }}>{t.ticker}</div>
                          <div style={{ fontSize:'10px', color:'var(--muted)' }}>{t.account} · {t.exit_date?.slice(0,10)}</div>
                        </div>
                        <div style={{ fontSize:'12px', fontWeight:700, fontFamily:'DM Mono, monospace', color:t._realised>=0?'var(--bull)':'var(--bear)' }}>
                          {t._realised>=0?'+':'−'}Rs.{toINR(Math.abs(t._realised))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* ADMIN: monthly realised P&L per account */}
            {isAdmin && subscriberBreakdown.length > 0 && (() => {
              const cell = v => v === 0 ? <span style={{ color:'var(--muted)' }}>—</span>
                : <span style={{ color: v > 0 ? 'var(--bull)' : 'var(--bear)', fontWeight:600 }}>{v > 0 ? '+' : '−'}{toINR(Math.abs(v))}</span>
              const td = { padding:'7px 8px', textAlign:'right', fontFamily:'DM Mono, monospace', fontSize:'11px', whiteSpace:'nowrap' }
              const shownGroups = groupRows.filter(g => showHiddenPnl || !isPnlHidden(`g:${g.id}`))
              const shownAccounts = accountRowsSorted.filter(r => showHiddenPnl || !isPnlHidden(`a:${r.name}`))
              const hiddenCount = pnlLayout.hidden.filter(k => groupRows.some(g => `g:${g.id}` === k) || monthlyRows.some(r => `a:${r.name}` === k)).length
              const ctl = { background:'none', border:'1px solid var(--border)', borderRadius:'3px', color:'var(--muted)', cursor:'pointer', fontSize:'9px', lineHeight:'14px', padding:'0 5px', marginLeft:'6px' }
              const HideBtn = ({ k }) => (
                <button title={isPnlHidden(k) ? 'Show this row' : 'Hide this row'} onClick={() => togglePnlHidden(k)} style={{ ...ctl, color: isPnlHidden(k) ? 'var(--accent)' : 'var(--muted)' }}>{isPnlHidden(k) ? 'Show' : 'Hide'}</button>
              )
              // Rows can only be dropped among rows of the same section (groups with groups, accounts with accounts)
              const dragProps = (k, keys) => ({
                draggable: true,
                onDragStart: e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', k); setPnlDrag({ key: k, over: null }) },
                onDragOver: e => { if (pnlDrag && keys.includes(pnlDrag.key)) { e.preventDefault(); if (pnlDrag.over !== k) setPnlDrag(d => ({ ...d, over: k })) } },
                onDrop: e => { e.preventDefault(); if (pnlDrag && keys.includes(pnlDrag.key)) dropPnlRow(keys, pnlDrag.key, k); setPnlDrag(null) },
                onDragEnd: () => setPnlDrag(null),
              })
              const dragStyle = (k, keys) => {
                if (!pnlDrag) return {}
                if (pnlDrag.key === k) return { opacity: 0.35 }
                if (pnlDrag.over === k) {
                  const below = keys.indexOf(pnlDrag.key) < keys.indexOf(k)
                  return { boxShadow: below ? 'inset 0 -2px 0 var(--accent)' : 'inset 0 2px 0 var(--accent)' }
                }
                return {}
              }
              const grip = <span title="Drag to reorder" style={{ cursor:'grab', color:'var(--muted)', marginRight:'6px', userSelect:'none' }}>⋮⋮</span>
              const groupKeys = shownGroups.map(g => `g:${g.id}`)
              const accountKeys = shownAccounts.map(r => `a:${r.name}`)
              return (
                <div style={{ background:'var(--surface)', border:'1px solid var(--border)', borderRadius:'8px', padding:'20px', marginBottom:'20px' }}>
                  <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:'12px', flexWrap:'wrap', gap:'8px' }}>
                    <div>
                      <div style={{ fontFamily:'Bookman Old Style, serif', fontWeight:700, fontSize:'13px', color:'var(--text)' }}>Monthly P&L by Account</div>
                      <div style={{ fontSize:'10px', color:'var(--muted)', fontFamily:'DM Mono, monospace', marginTop:'2px' }}>Realised P&L (Rs.) of every sell incl. partial exits, booked in the month of the sell — same as the calendar</div>
                    </div>
                    <div style={{ display:'flex', gap:'8px', alignItems:'center' }}>
                    {hiddenCount > 0 && (
                      <button onClick={() => setShowHiddenPnl(v => !v)}
                        style={{ padding:'5px 10px', background: showHiddenPnl ? 'var(--accent-dim)' : 'none', border:'1px solid var(--border)', borderRadius:'6px', color:'var(--muted)', fontSize:'11px', fontFamily:'DM Mono, monospace', cursor:'pointer' }}>
                        {showHiddenPnl ? 'Hide hidden rows' : `Show hidden (${hiddenCount})`}
                      </button>
                    )}
                    <button onClick={() => setGroupModal({ name:'', members:[] })}
                      style={{ padding:'5px 12px', background:'var(--accent)', border:'none', borderRadius:'6px', color:'#fff', fontSize:'11px', fontFamily:'DM Mono, monospace', fontWeight:700, cursor:'pointer' }}>+ Group</button>
                    <select value={pnlFY} onChange={e => setPnlFY(Number(e.target.value))}
                      style={{ background:'var(--bg)', border:'1px solid var(--accent)', borderRadius:'6px', padding:'5px 10px', color:'var(--text)', fontSize:'12px', fontFamily:'DM Mono, monospace', fontWeight:700, cursor:'pointer', outline:'none' }}>
                      {pnlFYs.map(y => <option key={y} value={y}>FY {y}-{String((y + 1) % 100).padStart(2,'0')}</option>)}
                    </select>
                    </div>
                  </div>
                  <div style={{ overflowX:'auto' }}>
                    <table className="data-table" style={{ minWidth:'1100px' }}>
                      <thead>
                        <tr>
                          <th style={{ textAlign:'left', width:'230px' }}>Account</th>
                          {pnlMonths.map(m => <th key={m.key} className="r">{m.label}</th>)}
                          <th className="r">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shownGroups.map(g => (
                          <tr key={g.id} {...dragProps(`g:${g.id}`, groupKeys)} style={{ background:'var(--accent-dim)', opacity: isPnlHidden(`g:${g.id}`) ? 0.45 : 1, ...dragStyle(`g:${g.id}`, groupKeys) }}>
                            <td style={{ padding:'7px 10px', fontFamily:'DM Mono, monospace', fontWeight:700, fontSize:'11px', whiteSpace:'nowrap', color:'var(--accent)', overflow:'visible', cursor:'grab' }}
                              title={g.members.join(', ')}>
                              {grip}▣ {g.name} <span style={{ fontSize:'9px', fontWeight:400, color:'var(--muted)' }}>({g.count})</span>
                              <button title="Edit group" onClick={() => setGroupModal({ id:g.id, name:g.name, members:[...g.members] })}
                                style={{ marginLeft:'6px', background:'none', border:'none', color:'var(--muted)', cursor:'pointer', fontSize:'11px', padding:0 }}>✎</button>
                              <button title="Delete group" onClick={() => { if (window.confirm(`Delete group "${g.name}"? Accounts are not affected.`)) savePnlGroups(pnlGroups.filter(x => x.id !== g.id)) }}
                                style={{ marginLeft:'4px', background:'none', border:'none', color:'var(--bear)', cursor:'pointer', fontSize:'12px', padding:0 }}>×</button>
                              <HideBtn k={`g:${g.id}`} />
                            </td>
                            {g.months.map((v, i) => <td key={i} style={{ ...td, fontWeight:700 }}>{cell(v)}</td>)}
                            <td style={{ ...td, fontWeight:700 }}>{cell(g.total)}</td>
                          </tr>
                        ))}
                        {shownGroups.length > 0 && <tr><td colSpan={pnlMonths.length + 2} style={{ padding:0, borderBottom:'2px solid var(--accent)' }} /></tr>}
                        {shownAccounts.map(r => (
                          <tr key={r.name} {...dragProps(`a:${r.name}`, accountKeys)} style={{ opacity: isPnlHidden(`a:${r.name}`) ? 0.45 : r.any ? 1 : 0.55, ...dragStyle(`a:${r.name}`, accountKeys) }}>
                            <td style={{ padding:'7px 10px', fontFamily:'DM Mono, monospace', fontWeight:700, fontSize:'11px', whiteSpace:'nowrap', overflow:'visible', cursor:'grab' }}>
                              {grip}{r.name}
                              {r.isOwn && <span style={{ marginLeft:'6px', fontSize:'8px', background:'var(--accent-dim)', color:'var(--accent)', padding:'1px 5px', borderRadius:'3px', fontWeight:600 }}>MINE</span>}
                              {!r.inCal && <span title="Not mirrored — not in the calendar or TOTAL" style={{ marginLeft:'6px', fontSize:'8px', background:'var(--bg)', color:'var(--muted)', border:'1px solid var(--border)', padding:'0 4px', borderRadius:'3px', fontWeight:600 }}>NOT IN TOTAL</span>}
                              <HideBtn k={`a:${r.name}`} />
                            </td>
                            {r.months.map((v, i) => <td key={i} style={td}>{cell(v)}</td>)}
                            <td style={{ ...td, fontWeight:700 }}>{cell(r.total)}</td>
                          </tr>
                        ))}
                        <tr style={{ borderTop:'2px solid var(--border)', background:'var(--bg)' }}>
                          <td style={{ padding:'7px 10px', fontFamily:'DM Mono, monospace', fontWeight:700, fontSize:'11px' }}>TOTAL</td>
                          {monthlyTotals.map((v, i) => <td key={i} style={{ ...td, fontWeight:700 }}>{cell(v)}</td>)}
                          <td style={{ ...td, fontWeight:700 }}>{cell(monthlyTotals.reduce((a,b) => a + b, 0))}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  {groupModal && (
                    <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.45)', zIndex:1000, display:'flex', alignItems:'center', justifyContent:'center', padding:'16px' }}
                      onClick={e => e.target === e.currentTarget && setGroupModal(null)}>
                      <div style={{ background:'var(--bg)', border:'1px solid var(--border)', borderRadius:'10px', padding:'22px', width:'100%', maxWidth:'420px', maxHeight:'85vh', overflowY:'auto' }}>
                        <div style={{ fontFamily:'Bookman Old Style, serif', fontWeight:700, fontSize:'14px', marginBottom:'12px' }}>{groupModal.id ? 'Edit Group' : 'New Group'}</div>
                        <input autoFocus value={groupModal.name} onChange={e => setGroupModal(m => ({ ...m, name: e.target.value }))} placeholder="Group name (e.g. FAMILY, FRIENDS)"
                          style={{ width:'100%', boxSizing:'border-box', background:'var(--surface)', border:'1px solid var(--border)', borderRadius:'6px', padding:'8px 10px', color:'var(--text)', fontSize:'12px', fontFamily:'DM Mono, monospace', outline:'none', marginBottom:'12px', textTransform:'uppercase' }} />
                        <div style={{ fontSize:'10px', color:'var(--muted)', fontFamily:'DM Mono, monospace', marginBottom:'6px' }}>Select accounts ({groupModal.members.length} selected)</div>
                        <div style={{ display:'flex', flexDirection:'column', gap:'4px', marginBottom:'14px' }}>
                          {monthlyRows.map(r => {
                            const on = groupModal.members.includes(r.name)
                            return (
                              <label key={r.name} style={{ display:'flex', alignItems:'center', gap:'8px', padding:'6px 8px', borderRadius:'5px', cursor:'pointer', background: on ? 'var(--accent-dim)' : 'transparent', fontFamily:'DM Mono, monospace', fontSize:'12px' }}>
                                <input type="checkbox" checked={on} style={{ accentColor:'var(--accent)' }}
                                  onChange={() => setGroupModal(m => ({ ...m, members: on ? m.members.filter(x => x !== r.name) : [...m.members, r.name] }))} />
                                {r.name}{r.isOwn && <span style={{ fontSize:'8px', color:'var(--accent)' }}>MINE</span>}
                              </label>
                            )
                          })}
                        </div>
                        <div style={{ display:'flex', justifyContent:'flex-end', gap:'8px' }}>
                          <button onClick={() => setGroupModal(null)} style={{ padding:'7px 14px', background:'none', border:'1px solid var(--border)', borderRadius:'6px', color:'var(--muted)', cursor:'pointer', fontSize:'12px' }}>Cancel</button>
                          <button onClick={() => {
                            const name = groupModal.name.trim().toUpperCase()
                            if (!name) { alert('Enter a group name'); return }
                            if (groupModal.members.length < 1) { alert('Select at least one account'); return }
                            if (pnlGroups.some(g => g.name === name && g.id !== groupModal.id)) { alert('A group with this name already exists'); return }
                            const entry = { id: groupModal.id || `g${Date.now()}`, name, members: groupModal.members }
                            savePnlGroups(groupModal.id ? pnlGroups.map(g => g.id === entry.id ? entry : g) : [...pnlGroups, entry])
                            setGroupModal(null)
                          }} style={{ padding:'7px 16px', background:'var(--accent)', border:'none', borderRadius:'6px', color:'#fff', cursor:'pointer', fontSize:'12px', fontWeight:700 }}>Save Group</button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )
            })()}

            {/* OPEN POSITIONS TABLE */}
            {openTrades.length > 0 && (
              <div style={{ background:'var(--surface)', border:'1px solid var(--border)', borderRadius:'8px', padding:'20px', marginBottom:'20px', position:'relative' }}>
                <div style={{ fontFamily:'Bookman Old Style, serif', fontWeight:700, fontSize:'13px', color:'var(--text)', marginBottom:'14px' }}>
                  Open Positions
                  <span style={{ marginLeft:'10px', fontSize:'10px', background:'var(--accent-dim)', color:'var(--accent)', padding:'2px 8px', borderRadius:'4px', fontFamily:'DM Mono, monospace' }}>{openPositions.length} tickers · {openTrades.length} trades</span>
                </div>
                <table className="data-table">
                  <thead>
                    <tr>
                      {opColumns.map(col => (
                        <th key={col.key}
                          className={col.key !== 'ticker' ? 'r' : undefined}
                          style={{ cursor: col.sortable ? 'pointer' : 'default' }}
                          onClick={() => col.sortable && op.handleSort(col.key)}>
                          <div className="col-header" style={col.key !== 'ticker' ? { justifyContent:'flex-end' } : undefined}>
                            <span>{col.label}</span>
                            {col.sortable && (
                              <span className={`sort-arrow${op.sortConfig?.key === col.key ? ' active' : ''}`}>
                                {op.sortConfig?.key === col.key ? (op.sortConfig.direction === 'asc' ? '↑' : '↓') : '↕'}
                              </span>
                            )}
                            {col.filterable && (
                              <span className={`filter-icon${(op.columnFilters[col.key]?.size || 0) > 0 ? ' has-filter' : ''}`}
                                onClick={e => op.openFilter(e, col.key)}>▼</span>
                            )}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {op.filteredData.map(row => (
                      <tr key={row.ticker} style={{ borderBottom:'1px solid var(--border)' }}>
                        <td style={{ padding:'8px 12px', fontFamily:'DM Mono, monospace', fontWeight:700, color:'var(--text)' }}>{row.ticker}</td>
                        <td style={{ padding:'8px 12px', textAlign:'right', fontFamily:'DM Mono, monospace', color:'var(--text)' }}>{row.currentQty.toLocaleString('en-IN')}</td>
                        <td style={{ padding:'8px 12px', textAlign:'right', fontFamily:'DM Mono, monospace', color:'var(--muted)' }}>{row.numAccounts}</td>
                        <td style={{ padding:'8px 12px', textAlign:'right' }}>
                          {row.cmp ? (
                            <div>
                              <div style={{ fontFamily:'DM Mono, monospace', fontWeight:700, color:'var(--text)', fontSize:'13px' }}>Rs.{toINRd(row.cmp)}</div>
                              {row.changePercent != null && (
                                <div style={{ fontSize:'10px', fontFamily:'DM Mono, monospace', fontWeight:700, marginTop:'2px', color: row.changePercent >= 0 ? 'var(--bull)' : 'var(--bear)' }}>
                                  {row.changePercent >= 0 ? '▲' : '▼'} {Math.abs(row.changePercent).toFixed(2)}%
                                </div>
                              )}
                            </div>
                          ) : '—'}
                        </td>
                        <td style={{ padding:'8px 12px', textAlign:'right', fontWeight:700, fontFamily:'DM Mono, monospace', color:row.unrealised>=0?'var(--bull)':'var(--bear)' }}>{row.cmp ? `${row.unrealised>=0?'+':'−'}Rs.${toINR(Math.abs(row.unrealised))}` : '—'}</td>
                        <td style={{ padding:'8px 12px', textAlign:'right', fontWeight:700, fontFamily:'DM Mono, monospace', color:row.realised>=0?'var(--bull)':'var(--bear)' }}>{row.realised !== 0 ? `${row.realised>=0?'+':'−'}Rs.${toINR(Math.abs(row.realised))}` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                  {op.filteredData.length > 1 && (() => {
                    const totUnr = op.filteredData.reduce((s, r) => s + r.unrealised, 0)
                    const totRel = op.filteredData.reduce((s, r) => s + r.realised, 0)
                    const totQty = op.filteredData.reduce((s, r) => s + r.currentQty, 0)
                    return (
                      <tfoot>
                        <tr style={{ borderTop:'2px solid var(--border)', background:'var(--surface2)' }}>
                          <td style={{ padding:'10px 12px', fontFamily:'DM Mono, monospace', fontWeight:800, color:'var(--text)', fontSize:'12px' }}>TOTAL</td>
                          <td style={{ padding:'10px 12px', textAlign:'right', fontFamily:'DM Mono, monospace', fontWeight:800, fontSize:'12px' }}>{totQty.toLocaleString('en-IN')}</td>
                          <td></td>
                          <td></td>
                          <td style={{ padding:'10px 12px', textAlign:'right', fontWeight:800, fontFamily:'DM Mono, monospace', fontSize:'12px', color:totUnr>=0?'var(--bull)':'var(--bear)' }}>{totUnr>=0?'+':'−'}Rs.{toINR(Math.abs(totUnr))}</td>
                          <td style={{ padding:'10px 12px', textAlign:'right', fontWeight:800, fontFamily:'DM Mono, monospace', fontSize:'12px', color:totRel>=0?'var(--bull)':'var(--bear)' }}>{totRel>=0?'+':'−'}Rs.{toINR(Math.abs(totRel))}</td>
                        </tr>
                      </tfoot>
                    )
                  })()}
                </table>
                {op.openFilterKey && (
                  <FilterDropdown
                    position={op.filterDropPos}
                    uniqueValues={op.getUniqueValues(op.openFilterKey)}
                    hiddenValues={op.columnFilters[op.openFilterKey] || new Set()}
                    onToggle={v => op.toggleFilterValue(op.openFilterKey, v)}
                    onSelectAll={() => op.selectAllFilter(op.openFilterKey)}
                    onDeselectAll={() => op.deselectAllFilter(op.openFilterKey, op.getUniqueValues(op.openFilterKey))}
                    onClose={() => op.setOpenFilterKey(null)}
                  />
                )}
              </div>
            )}

          </>
        )}
      </main>
    </>
  )
}
