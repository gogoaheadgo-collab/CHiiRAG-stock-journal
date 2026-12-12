import React, { useState, useEffect, useMemo, useRef } from 'react'

const mono = 'DM Mono, monospace'
const toINR0 = n => Math.round(Number(n || 0)).toLocaleString('en-IN')
const pct = x => `${(x * 100).toFixed(2)}%`
const Dash = () => <span style={{ color:'var(--muted)' }}>—</span>
const Signed = ({ v, children }) => <span style={{ color: v >= 0 ? 'var(--bull)' : 'var(--bear)', fontWeight:600 }}>{children}</span>

// Wrapper for wide tables: the sideways scrollbar sits above the table instead of below it
export function TopScrollX({ style, children }) {
  const top = useRef(null), body = useRef(null), sizer = useRef(null)
  const [needed, setNeeded] = useState(false)
  useEffect(() => {
    const b = body.current
    if (!b) return
    const fit = () => {
      if (sizer.current) sizer.current.style.width = `${b.scrollWidth}px`
      setNeeded(b.scrollWidth > b.clientWidth + 1)
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(b)
    if (b.firstElementChild) ro.observe(b.firstElementChild)
    return () => ro.disconnect()
  }, [])
  const sync = (from, to) => () => { if (from.current && to.current && to.current.scrollLeft !== from.current.scrollLeft) to.current.scrollLeft = from.current.scrollLeft }
  return (
    <div style={style}>
      <div ref={top} onScroll={sync(top, body)} style={{ overflowX:'auto', overflowY:'hidden', height: needed ? '16px' : 0, marginBottom: needed ? '2px' : 0 }}>
        <div ref={sizer} style={{ height:'1px' }} />
      </div>
      <div ref={body} onScroll={sync(body, top)} className="hide-x-scroll" style={{ overflowX:'auto' }}>{children}</div>
    </div>
  )
}

// One table: a row per ticker, a column pair (Position Size, Gross P&L) per portfolio.
// % figures are of the portfolio's total value (Portfolio Size, else net deposits + realised P/L).
export default function PortfolioTickerTable({ portfolios, portfolioData }) {
  const [sort, setSort] = useState(null) // { key: 'symbol' | `${portfolioId}:ps` | `${portfolioId}:gp`, dir }

  const lines = useMemo(() => {
    const map = {}
    portfolios.forEach(p => {
      const cap = portfolioData[p.id]?.summary?.capital
      const size = cap > 0 ? cap : null
      // Open positions only: a portfolio that has no open position in the ticker shows —
      ;(portfolioData[p.id]?.rows || []).filter(r => r.status === 'Open').forEach(r => {
        const x = map[r.symbol] || (map[r.symbol] = { symbol: r.symbol, cells: {} })
        const c = x.cells[p.id] || (x.cells[p.id] = { open: 0, gross: null, size })
        const legs = r.legs.filter(l => !l.excluded)
        c.open += legs.reduce((s,l) => s + (l.openValue || 0), 0)
        const priced = legs.filter(l => l.sellValue !== null && l.sellValue !== undefined)
        if (priced.length) c.gross = (c.gross || 0) + priced.reduce((s,l) => s + l.sellValue - l.netBuy, 0)
      })
    })
    return Object.values(map)
  }, [portfolios, portfolioData])

  // Default order: highest Position Size in the first portfolio
  const firstId = portfolios[0]?.id
  const eff = sort || (firstId ? { key: `${firstId}:ps`, dir: 'desc' } : null)
  const shown = useMemo(() => {
    const list = lines
    const sort = eff
    if (!sort) return [...list].sort((a,b) => a.symbol.localeCompare(b.symbol))
    const [pid, kind] = sort.key.split(':')
    const val = x => sort.key === 'symbol' ? x.symbol : (() => { const c = x.cells[pid]; if (!c) return null; return kind === 'ps' ? (c.open || null) : c.gross })()
    return [...list].sort((a,b) => {
      const x = val(a), y = val(b)
      if (x === null || x === undefined) return 1     // blanks always last
      if (y === null || y === undefined) return -1
      const c = typeof x === 'number' ? x - y : String(x).localeCompare(String(y))
      return sort.dir === 'asc' ? c : -c
    })
  }, [lines, eff?.key, eff?.dir]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!portfolios.length || !lines.length) return null

  const tot = {}
  portfolios.forEach(p => {
    const cs = shown.map(x => x.cells[p.id]).filter(Boolean)
    const cap = portfolioData[p.id]?.summary?.capital
    tot[p.id] = { open: cs.reduce((s,c) => s + c.open, 0), gross: cs.some(c => c.gross !== null) ? cs.reduce((s,c) => s + (c.gross || 0), 0) : null, size: cap > 0 ? cap : null }
  })

  const toggleSort = key => setSort(() => { const s = eff; return !s || s.key !== key ? { key, dir: key === 'symbol' ? 'asc' : 'desc' } : s.dir === (key === 'symbol' ? 'asc' : 'desc') ? { key, dir: key === 'symbol' ? 'desc' : 'asc' } : null })
  const SortBtn = ({ k }) => {
    const on = eff?.key === k
    return (
      <button onClick={() => toggleSort(k)} title="Sort"
        style={{ marginLeft:'6px', minWidth:'26px', height:'24px', padding:'0 6px', border:`1px solid ${on ? 'var(--accent)' : 'var(--border2, var(--border))'}`, borderRadius:'5px',
          background: on ? 'var(--accent)' : 'var(--surface)', color: on ? '#fff' : 'var(--muted)', cursor:'pointer', fontSize:'13px', lineHeight:'22px', verticalAlign:'middle' }}>
        {on ? (eff.dir === 'asc' ? '▲' : '▼') : '⇅'}
      </button>
    )
  }

  const PS = (open, size) => !open ? <Dash /> : size ? <span title={`₹${toINR0(open)} at buy price`}>{pct(open / size)}</span> : <span title="Set Portfolio Size to see %">₹{toINR0(open)}</span>
  const GP = (g, size) => g === null || g === undefined ? <Dash />
    : <Signed v={g}>{g >= 0 ? '+' : '−'}{toINR0(Math.abs(g))}{size ? ` (${pct(g / size)})` : ''}</Signed>
  const td = { whiteSpace:'nowrap', fontFamily:mono, fontSize:'11px' }
  const sep = { borderLeft:'1px solid var(--border)' }
  const stick = bg => ({ position:'sticky', left:0, zIndex:2, background: bg })
  const th = { whiteSpace:'nowrap', textAlign:'right' }

  return (
    <section style={{ border:'1px solid var(--accent)', borderRadius:'10px', padding:'16px', marginBottom:'22px', background:'var(--bg)' }}>
      <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', gap:'10px', flexWrap:'wrap', marginBottom:'10px' }}>
        <div>
          <div style={{ fontFamily:'Bookman Old Style, serif', fontWeight:800, fontSize:'18px', color:'var(--text)' }}>Ticker-wise Summary</div>
          <div style={{ fontSize:'11px', color:'var(--muted)', fontFamily:mono, marginTop:'2px' }}>Open positions only · Position size = open shares at buy price ÷ portfolio value · Gross P&amp;L ₹ (% of portfolio value), before MTF interest, open shares at live CMP</div>
        </div>
      </div>
      <TopScrollX style={{ border:'1px solid var(--border)', borderRadius:'8px' }}>
        <table className="data-table" style={{ tableLayout:'auto', width:'max-content', minWidth:'100%' }}>
          <thead>
            <tr>
              <th rowSpan={2} style={{ ...stick('var(--bg)'), zIndex:3, verticalAlign:'bottom', whiteSpace:'nowrap' }}>Ticker<SortBtn k="symbol" /></th>
              {portfolios.map(p => <th key={p.id} colSpan={2} style={{ ...sep, textAlign:'center', whiteSpace:'nowrap' }}>{p.name}</th>)}
            </tr>
            <tr>
              {portfolios.map(p => (
                <React.Fragment key={p.id}>
                  <th style={{ ...sep, textAlign:'right', whiteSpace:'normal', lineHeight:1.25 }}>
                    <span style={{ display:'inline-flex', alignItems:'center', justifyContent:'flex-end', gap:'0' }}>
                      <span style={{ textAlign:'right' }}>Position<br />Size</span><SortBtn k={`${p.id}:ps`} />
                    </span>
                  </th>
                  <th style={th}>Gross P&amp;L (%)<SortBtn k={`${p.id}:gp`} /></th>
                </React.Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={portfolios.length * 2 + 1} style={{ textAlign:'center', color:'var(--muted)', padding:'18px' }}>No tickers</td></tr>}
            {shown.map(x => {
              const bg = 'var(--bg)'
              return (
                <tr key={x.symbol} style={{ background: bg }}>
                  <td style={{ ...td, ...stick(bg), fontWeight:700 }}>{x.symbol}</td>
                  {portfolios.map(p => {
                    const c = x.cells[p.id]
                    return (
                      <React.Fragment key={p.id}>
                        <td className="num" style={{ ...td, ...sep }}>{c ? PS(c.open, c.size) : <Dash />}</td>
                        <td className="num" style={td}>{c ? GP(c.gross, c.size) : <Dash />}</td>
                      </React.Fragment>
                    )
                  })}
                </tr>
              )
            })}
            <tr style={{ background:'var(--surface)' }}>
              <td style={{ ...td, ...stick('var(--surface)'), fontWeight:800 }}>TOTAL</td>
              {portfolios.map(p => (
                <React.Fragment key={p.id}>
                  <td className="num" style={{ ...td, ...sep, fontWeight:700 }}>{PS(tot[p.id].open, tot[p.id].size)}</td>
                  <td className="num" style={{ ...td, fontWeight:700 }}>{GP(tot[p.id].gross, tot[p.id].size)}</td>
                </React.Fragment>
              ))}
            </tr>
          </tbody>
        </table>
      </TopScrollX>
    </section>
  )
}
