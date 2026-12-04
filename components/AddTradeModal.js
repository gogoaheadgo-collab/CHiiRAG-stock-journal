import { useState, useEffect } from 'react'

const DEFAULT_STRATEGIES = ['VCP CONTRACTION', 'IPO', 'TIPS', 'OTHER']

const EMPTY = {
  account: '',
  ticker: '',
  direction: 'LONG',
  entry_date: new Date().toISOString().slice(0, 10),
  entry_price: '',
  quantity: '',
  actual_investment: '',
  mtf_interest_rate: '',
  strategy: '',
  notes: '',
  stop_loss: '',
  conviction: '',
}

export default function AddTradeModal({ session, onClose, onAdd, isAdmin, activeAccount, accountsOverride, forName }) {
  const [form, setForm] = useState(EMPTY)
  const [accounts, setAccounts] = useState([])
  const [newAccount, setNewAccount] = useState('')
  const [showAddAccount, setShowAddAccount] = useState(false)
  const [loading, setLoading] = useState(false)
  const [accountLoading, setAccountLoading] = useState(false)
  const [error, setError] = useState('')
  const [suggestions, setSuggestions] = useState([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [searchLoading, setSearchLoading] = useState(false)
  const [strategies, setStrategies] = useState(DEFAULT_STRATEGIES)
  const [showManageStrategies, setShowManageStrategies] = useState(false)
  const [newStrategy, setNewStrategy] = useState('')
  const [strategyLoading, setStrategyLoading] = useState(false)

  const [mtfRates, setMtfRates] = useState([])
  const [showManageMtfRates, setShowManageMtfRates] = useState(false)
  const [newMtfLabel, setNewMtfLabel] = useState('')
  const [newMtfRate, setNewMtfRate] = useState('')
  const [mtfRateLoading, setMtfRateLoading] = useState(false)
  const [mtfError, setMtfError] = useState('')

  const [checklistItems, setChecklistItems] = useState([])
  const [checklistChecks, setChecklistChecks] = useState({})

  // Auto-calc total buying value
  const totalBuyingValue = form.entry_price && form.quantity
    ? parseFloat(form.entry_price) * parseFloat(form.quantity)
    : null

  // MTF borrowed amount = total - margin paid
  const slPct = form.entry_price && form.stop_loss && parseFloat(form.entry_price) > 0
    ? ((parseFloat(form.stop_loss) - parseFloat(form.entry_price)) / parseFloat(form.entry_price) * 100)
    : null

  const mtfBorrowed = totalBuyingValue && form.actual_investment
    ? totalBuyingValue - parseFloat(form.actual_investment)
    : null

  // Daily interest on borrowed amount
  const dailyInterest = mtfBorrowed && mtfBorrowed > 0 && form.mtf_interest_rate
    ? (mtfBorrowed * parseFloat(form.mtf_interest_rate)) / 36500
    : null

  useEffect(() => { fetchAccounts(); fetchStrategies(); fetchMtfRates() }, [])

  const getToken = () => session?.access_token

  useEffect(() => {
    if (!form.strategy) { setChecklistItems([]); setChecklistChecks({}); return }
    const token = getToken()
    if (!token) return
    let cancelled = false
    fetch(`/api/checklist-items?strategy=${encodeURIComponent(form.strategy)}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(res => res.json())
      .then(data => { if (!cancelled) { setChecklistItems(Array.isArray(data) ? data : []); setChecklistChecks({}) } })
      .catch(() => { if (!cancelled) { setChecklistItems([]); setChecklistChecks({}) } })
    return () => { cancelled = true }
  }, [form.strategy]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleChecklistItem = (id) => setChecklistChecks(prev => ({ ...prev, [id]: !prev[id] }))

  const fetchAccounts = async () => {
    if (accountsOverride) {
      // Admin entering a trade for a subscriber: use the subscriber's accounts
      setAccounts(accountsOverride)
      const pick = accountsOverride.find(a => a.name === activeAccount) ? activeAccount : accountsOverride[0]?.name
      if (pick) setForm(f => ({ ...f, account: pick }))
      return
    }
    const token = getToken()
    if (!token) return
    const res = await fetch('/api/accounts', { headers: { Authorization: `Bearer ${token}` } })
    const data = await res.json()
    if (Array.isArray(data)) {
      setAccounts(data)
      // Pre-select the currently active account
      if (activeAccount && data.find(a => a.name === activeAccount)) {
        setForm(f => ({ ...f, account: activeAccount }))
      } else if (data.length > 0 && !form.account) {
        setForm(f => ({ ...f, account: data[0].name }))
      }
    }
  }

  const fetchStrategies = async () => {
    const token = getToken()
    if (!token) return
    try {
      const res = await fetch('/api/strategies', { headers: { Authorization: `Bearer ${token}` } })
      const data = await res.json()
      if (Array.isArray(data)) setStrategies(data)
    } catch { setStrategies(DEFAULT_STRATEGIES) }
  }

  const handleAddAccount = async () => {
    if (!newAccount.trim()) return
    setAccountLoading(true)
    const res = await fetch('/api/accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify({ name: newAccount }),
    })
    const data = await res.json()
    if (data.id) {
      await fetchAccounts()
      setForm(f => ({ ...f, account: data.name }))
      setNewAccount('')
      setShowAddAccount(false)
    }
    setAccountLoading(false)
  }

  const handleDeleteAccount = async (id) => {
    await fetch('/api/accounts', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify({ id }),
    })
    await fetchAccounts()
  }

  const handleAddStrategy = async () => {
    if (!newStrategy.trim()) return
    setStrategyLoading(true)
    const res = await fetch('/api/strategies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify({ name: newStrategy }),
    })
    if (res.ok) { await fetchStrategies(); setNewStrategy('') }
    setStrategyLoading(false)
  }

  const handleDeleteStrategy = async (name) => {
    await fetch('/api/strategies', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify({ name }),
    })
    await fetchStrategies()
  }

  const fetchMtfRates = async () => {
    const token = getToken()
    if (!token) return
    try {
      const res = await fetch('/api/mtf-rates', { headers: { Authorization: `Bearer ${token}` } })
      const data = await res.json()
      if (Array.isArray(data)) setMtfRates(data)
    } catch { setMtfRates([]) }
  }

  const handleAddMtfRate = async () => {
    if (!newMtfLabel.trim() || !newMtfRate) return
    setMtfRateLoading(true)
    setMtfError('')
    try {
      const res = await fetch('/api/mtf-rates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ label: newMtfLabel.trim(), rate: parseFloat(newMtfRate) }),
      })
      if (res.ok) {
        await fetchMtfRates()
        setNewMtfLabel('')
        setNewMtfRate('')
      } else {
        const d = await res.json().catch(() => ({}))
        setMtfError(d.error || `Save failed (${res.status})`)
      }
    } catch (e) {
      setMtfError(e.message)
    }
    setMtfRateLoading(false)
  }

  const handleDeleteMtfRate = async (id) => {
    await fetch('/api/mtf-rates', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify({ id }),
    })
    await fetchMtfRates()
  }

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const searchTicker = async (query) => {
    set('ticker', query)
    if (query.length < 2) { setSuggestions([]); setShowSuggestions(false); return }
    setSearchLoading(true)
    try {
      const res = await fetch(`/api/ticker-search?q=${encodeURIComponent(query)}`)
      const data = await res.json()
      setSuggestions(Array.isArray(data) ? data : [])
      setShowSuggestions(true)
    } catch { setSuggestions([]) }
    setSearchLoading(false)
  }

  const selectTicker = (item) => {
    set('ticker', item.ticker)
    setSuggestions([])
    setShowSuggestions(false)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    if (!form.account) return setError('Select an account')
    if (!form.ticker.trim()) return setError('Enter a ticker symbol')
    if (!form.entry_price || !form.quantity || !form.entry_date) return setError('Entry price, quantity and date are required')
    setLoading(true)
    try {
      const checklistPassRate = checklistItems.length
        ? (checklistItems.filter(i => checklistChecks[i.id]).length / checklistItems.length * 100)
        : null
      const checklistSnapshot = checklistItems.map(i => ({ item_text: i.item_text, checked: !!checklistChecks[i.id] }))
      await onAdd({
        account: form.account,
        ticker: form.ticker.toUpperCase().trim(),
        direction: form.direction,
        entry_date: form.entry_date,
        entry_price: parseFloat(form.entry_price),
        quantity: parseFloat(form.quantity),
        invested_capital: totalBuyingValue || null,
        actual_investment: form.actual_investment ? parseFloat(form.actual_investment) : null,
        mtf_interest_rate: form.mtf_interest_rate ? parseFloat(form.mtf_interest_rate) : null,
        notes: [form.strategy, form.notes].filter(Boolean).join(' | ') || null,
        setup_pattern: form.strategy || null,
        conviction: form.conviction ? parseInt(form.conviction) : null,
        checklist_snapshot: checklistSnapshot,
        checklist_pass_rate: checklistPassRate,
        stop_loss: form.stop_loss ? parseFloat(form.stop_loss) : null,
        status: 'OPEN',
      })
      onClose()
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const fieldStyle = { background:'var(--surface)', border:'1px solid var(--border)', borderRadius:'6px', padding:'8px 12px', color:'var(--text)', fontSize:'12px', fontFamily:'DM Mono, monospace', width:'100%', outline:'none', boxSizing:'border-box' }
  const labelStyle = { fontSize:'9px', color:'var(--muted)', letterSpacing:'0.12em', textTransform:'uppercase', display:'block', marginBottom:'5px' }
  const sectionStyle = { fontSize:'9px', color:'var(--muted)', letterSpacing:'0.14em', textTransform:'uppercase', fontWeight:700, borderBottom:'1px solid var(--border)', paddingBottom:'6px', marginTop:'20px', marginBottom:'12px' }

  return (
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box" style={{ maxWidth:'580px', maxHeight:'90vh', overflowY:'auto' }}>

        {/* Header */}
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:'20px' }}>
          <div>
            <div className="modal-title" style={{ marginBottom:'2px' }}>New Trade Entry{forName ? ` — ${forName}` : ''}</div>
            <div style={{ fontSize:'10px', color:'var(--muted)' }}>Fields marked * are required</div>
          </div>
          <button onClick={onClose} style={{ background:'none', border:'none', color:'var(--muted)', cursor:'pointer', fontSize:'20px', lineHeight:1 }}>×</button>
        </div>

        <form onSubmit={handleSubmit}>

          {/* ── TRADE INFO ── */}
          <div style={sectionStyle}>Trade Info</div>
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'12px' }}>

            {/* Account */}
            <div style={{ gridColumn:'1 / -1' }}>
              <label style={labelStyle}>Account *</label>
              <div style={{ display:'flex', gap:'8px' }}>
                <select value={form.account} onChange={e => set('account', e.target.value)} style={{ ...fieldStyle, flex:1 }}>
                  <option value="">— Select Account —</option>
                  {accounts.map(a => <option key={a.id} value={a.name}>{a.name}</option>)}
                </select>
                {!accountsOverride && <button type="button" onClick={() => setShowAddAccount(v=>!v)} className="btn btn-ghost" style={{ padding:'7px 12px', fontSize:'11px', whiteSpace:'nowrap' }}>
                  {showAddAccount ? 'Cancel' : '+ Add'}
                </button>}
              </div>
              {showAddAccount && (
                <div style={{ marginTop:'8px', padding:'12px', background:'var(--bg)', borderRadius:'4px', border:'1px solid var(--border)' }}>
                  <div style={{ display:'flex', gap:'8px', marginBottom:'10px' }}>
                    <input value={newAccount} onChange={e => setNewAccount(e.target.value)} placeholder="Account name (e.g. RAVI)" style={{ ...fieldStyle, flex:1, textTransform:'uppercase' }} onKeyDown={e => e.key==='Enter' && (e.preventDefault(), handleAddAccount())} />
                    <button type="button" onClick={handleAddAccount} disabled={accountLoading} className="btn btn-primary" style={{ padding:'7px 14px' }}>{accountLoading ? '...' : 'Add'}</button>
                  </div>
                  {accounts.length > 0 && (
                    <div style={{ display:'flex', flexWrap:'wrap', gap:'6px' }}>
                      {accounts.map(a => (
                        <span key={a.id} className="account-chip">{a.name}
                          <button type="button" onClick={() => handleDeleteAccount(a.id)} style={{ background:'none', border:'none', color:'var(--red)', cursor:'pointer', fontSize:'12px', padding:0 }}>×</button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Ticker */}
            <div style={{ position:'relative' }}>
              <label style={labelStyle}>Ticker * {searchLoading && <span style={{ fontWeight:400 }}>searching...</span>}</label>
              <input value={form.ticker} onChange={e => searchTicker(e.target.value.toUpperCase())} onBlur={() => setTimeout(()=>setShowSuggestions(false),200)} onFocus={() => suggestions.length>0 && setShowSuggestions(true)} placeholder="RELI, TCS..." style={{ ...fieldStyle, textTransform:'uppercase' }} autoComplete="off" />
              {showSuggestions && suggestions.length>0 && (
                <div style={{ position:'absolute', top:'100%', left:0, right:0, zIndex:999, background:'var(--bg)', border:'1px solid var(--accent)', borderRadius:'6px', boxShadow:'0 8px 24px rgba(0,0,0,0.15)', maxHeight:'200px', overflowY:'auto', marginTop:'2px' }}>
                  {suggestions.map((item,i) => (
                    <div key={i} onMouseDown={() => selectTicker(item)} style={{ padding:'8px 12px', cursor:'pointer', borderBottom:'1px solid var(--border)', display:'flex', justifyContent:'space-between', alignItems:'center' }} onMouseEnter={e=>e.currentTarget.style.background='var(--surface)'} onMouseLeave={e=>e.currentTarget.style.background='transparent'}>
                      <div>
                        <div style={{ fontFamily:'DM Mono, monospace', fontWeight:700, fontSize:'13px', color:'var(--accent)' }}>{item.ticker}</div>
                        <div style={{ fontSize:'10px', color:'var(--muted)', marginTop:'1px' }}>{item.shortName}</div>
                      </div>
                      <div style={{ fontSize:'10px', fontFamily:'DM Mono, monospace', color:'var(--muted)', background:'var(--surface)', padding:'2px 6px', borderRadius:'3px' }}>{item.exchange}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Direction */}
            <div>
              <label style={labelStyle}>Direction *</label>
              <div style={{ display:'flex', gap:'6px' }}>
                {['LONG','SHORT'].map(d => (
                  <button key={d} type="button" onClick={() => set('direction', d)} style={{
                    flex:1, padding:'8px', borderRadius:'4px', cursor:'pointer', fontSize:'11px', fontFamily:'DM Mono, monospace', fontWeight:form.direction===d?700:400, letterSpacing:'0.06em', transition:'all 0.15s',
                    border:`1px solid ${form.direction===d?(d==='LONG'?'var(--bull)':'var(--bear)'):'var(--border)'}`,
                    background: form.direction===d?(d==='LONG'?'rgba(0,230,118,0.1)':'rgba(255,71,87,0.1)'):'var(--surface)',
                    color: form.direction===d?(d==='LONG'?'var(--bull)':'var(--bear)'):'var(--muted)',
                  }}>{d==='LONG'?'▲ LONG':'▼ SHORT'}</button>
                ))}
              </div>
            </div>
          </div>

          {/* ── ENTRY DETAILS ── */}
          <div style={sectionStyle}>Entry Details</div>
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr', gap:'12px' }}>
            <div>
              <label style={labelStyle}>Entry Date *</label>
              <input type="date" value={form.entry_date} onChange={e => set('entry_date', e.target.value)} style={fieldStyle} />
            </div>
            <div>
              <label style={labelStyle}>Entry Price Rs *</label>
              <input type="number" value={form.entry_price} onChange={e => set('entry_price', e.target.value)} placeholder="0.00" style={fieldStyle} step="0.01" min="0" />
            </div>
            <div>
              <label style={labelStyle}>Quantity *</label>
              <input type="number" value={form.quantity} onChange={e => set('quantity', e.target.value)} placeholder="100" style={fieldStyle} min="1" />
            </div>
          </div>

          {/* Total Buying Value — auto calc */}
          {totalBuyingValue && (
            <div style={{ marginTop:'10px', padding:'10px 14px', background:'var(--bg)', borderRadius:'6px', border:'1px solid var(--border)', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <span style={{ fontSize:'10px', color:'var(--muted)', letterSpacing:'0.12em', textTransform:'uppercase' }}>Total Buying Value</span>
              <span style={{ color:'var(--accent)', fontWeight:700, fontFamily:'DM Mono, monospace', fontSize:'14px' }}>Rs. {totalBuyingValue.toLocaleString('en-IN', { minimumFractionDigits:2, maximumFractionDigits:2 })}</span>
            </div>
          )}

          {/* ── YOUR INVESTMENT (MTF) ── */}
          <div style={sectionStyle}>
            <span>Your Investment <span style={{ color:'var(--border)', fontWeight:400 }}>(optional — for MTF trades)</span></span>
            {isAdmin && (
              <button type="button" onClick={() => setShowManageMtfRates(v=>!v)} style={{ float:'right', background:'none', border:'none', color:'var(--accent)', cursor:'pointer', fontSize:'10px', fontFamily:'DM Mono, monospace', letterSpacing:'0.08em' }}>
                {showManageMtfRates ? '▲ Done' : '⚙ Manage Rates'}
              </button>
            )}
          </div>

          {/* Admin: manage MTF rates panel */}
          {isAdmin && showManageMtfRates && (
            <div style={{ marginBottom:'12px', padding:'12px', background:'var(--bg)', borderRadius:'6px', border:'1px solid var(--border)' }}>
              <div style={{ fontSize:'10px', color:'var(--muted)', marginBottom:'8px' }}>Add or remove MTF rates from the dropdown</div>
              <div style={{ display:'flex', gap:'8px', marginBottom:'10px' }}>
                <input value={newMtfLabel} onChange={e => setNewMtfLabel(e.target.value)} placeholder="Label (e.g. Dhan 12.49%)" style={{ ...fieldStyle, flex:2 }} />
                <input type="number" value={newMtfRate} onChange={e => setNewMtfRate(e.target.value)} placeholder="Rate %" style={{ ...fieldStyle, flex:1 }} step="0.01" min="0" max="100" />
                <button type="button" onClick={handleAddMtfRate} disabled={mtfRateLoading} className="btn btn-primary" style={{ padding:'7px 14px', fontSize:'11px' }}>{mtfRateLoading ? '...' : 'Add'}</button>
              </div>
              {mtfError && <div style={{ fontSize:'11px', color:'var(--bear)', marginBottom:'8px' }}>{mtfError}</div>}
              {mtfRates.length > 0 && (
                <div style={{ display:'flex', flexWrap:'wrap', gap:'6px' }}>
                  {mtfRates.map(r => (
                    <span key={r.id} style={{ display:'flex', alignItems:'center', gap:'4px', background:'var(--surface)', border:'1px solid var(--border)', borderRadius:'4px', padding:'3px 8px', fontSize:'10px', fontFamily:'DM Mono, monospace', color:'var(--text)' }}>
                      {r.label}
                      <button type="button" onClick={() => handleDeleteMtfRate(r.id)} style={{ background:'none', border:'none', color:'var(--bear)', cursor:'pointer', fontSize:'12px', padding:0, lineHeight:1 }}>×</button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'12px' }}>
            <div>
              <label style={labelStyle}>Required Margin Paid by You Rs</label>
              <input type="number" value={form.actual_investment} onChange={e => set('actual_investment', e.target.value)} placeholder="Your margin amount" style={fieldStyle} step="0.01" min="0" />
            </div>
            <div>
              <label style={labelStyle}>MTF Rate % p.a.</label>
              {mtfRates.length > 0 ? (
                <div style={{ display:'flex', gap:'6px' }}>
                  <select
                    value=""
                    onChange={e => { if (e.target.value) set('mtf_interest_rate', e.target.value) }}
                    style={{ ...fieldStyle, flex:1 }}
                  >
                    <option value="">— Select rate —</option>
                    {mtfRates.map(r => <option key={r.id} value={r.rate}>{r.label}</option>)}
                  </select>
                  <input type="number" value={form.mtf_interest_rate} onChange={e => set('mtf_interest_rate', e.target.value)} placeholder="or type %" style={{ ...fieldStyle, width:'80px', flexShrink:0 }} step="0.01" min="0" max="100" />
                </div>
              ) : (
                <input type="number" value={form.mtf_interest_rate} onChange={e => set('mtf_interest_rate', e.target.value)} placeholder="e.g. 18" style={fieldStyle} step="0.01" min="0" max="100" />
              )}
            </div>
          </div>

          {/* MTF summary */}
          {mtfBorrowed !== null && mtfBorrowed > 0 && (
            <div style={{ marginTop:'8px', padding:'10px 14px', background:'rgba(245,158,11,0.06)', borderRadius:'6px', border:'1px solid rgba(245,158,11,0.2)', display:'flex', justifyContent:'space-between', alignItems:'center', flexWrap:'wrap', gap:'8px' }}>
              <div>
                <div style={{ fontSize:'9px', color:'var(--muted)', letterSpacing:'0.1em', textTransform:'uppercase', marginBottom:'2px' }}>MTF Borrowed Amount</div>
                <div style={{ color:'var(--gold)', fontWeight:700, fontFamily:'DM Mono, monospace' }}>Rs. {mtfBorrowed.toLocaleString('en-IN', { minimumFractionDigits:2, maximumFractionDigits:2 })}</div>
              </div>
              {dailyInterest && (
                <div style={{ textAlign:'right' }}>
                  <div style={{ fontSize:'9px', color:'var(--muted)', letterSpacing:'0.1em', textTransform:'uppercase', marginBottom:'2px' }}>Daily Interest</div>
                  <div style={{ color:'var(--gold)', fontWeight:700, fontFamily:'DM Mono, monospace' }}>Rs. {dailyInterest.toFixed(2)}/day</div>
                </div>
              )}
            </div>
          )}

          {/* ── STOP LOSS ── */}
          <div style={sectionStyle}>Stop Loss <span style={{ color:'var(--border)', fontWeight:400 }}>(optional — triggers email alert)</span></div>
          <div style={{ position:'relative' }}>
            <label style={labelStyle}>Stop Loss Price (Rs)</label>
            <div style={{ display:'flex', alignItems:'center', gap:'10px' }}>
              <input type="number" value={form.stop_loss} onChange={e => set('stop_loss', e.target.value)}
                placeholder="e.g. 190"
                style={Object.assign({}, fieldStyle, { flex:1, borderColor: form.stop_loss ? 'var(--bear)' : 'var(--border)' })}
                step="0.01" min="0" />
              {slPct !== null && (
                <span style={{ fontFamily:'DM Mono, monospace', fontWeight:700, fontSize:'12px', color: slPct >= 0 ? 'var(--bull)' : 'var(--bear)', whiteSpace:'nowrap', minWidth:'60px' }}>
                  {slPct >= 0 ? '+' : ''}{slPct.toFixed(2)}%
                </span>
              )}
            </div>
            {form.stop_loss && (
              <div style={{ fontSize:'10px', color:'var(--bear)', marginTop:'4px', fontFamily:'DM Mono, monospace' }}>
                🔔 Email alert will fire when CMP hits Rs{parseFloat(form.stop_loss).toLocaleString('en-IN')}
              </div>
            )}
          </div>

          {/* ── NOTES / STRATEGY ── */}
          <div style={sectionStyle}>
            <span>Notes / Strategy</span>
            {isAdmin && (
              <button type="button" onClick={() => setShowManageStrategies(v=>!v)} style={{ float:'right', background:'none', border:'none', color:'var(--accent)', cursor:'pointer', fontSize:'10px', fontFamily:'DM Mono, monospace', letterSpacing:'0.08em' }}>
                {showManageStrategies ? '▲ Done' : '⚙ Manage'}
              </button>
            )}
          </div>

          {/* Admin: manage strategies panel */}
          {isAdmin && showManageStrategies && (
            <div style={{ marginBottom:'12px', padding:'12px', background:'var(--bg)', borderRadius:'6px', border:'1px solid var(--border)' }}>
              <div style={{ fontSize:'10px', color:'var(--muted)', marginBottom:'8px' }}>Add or remove strategies from the dropdown</div>
              <div style={{ display:'flex', gap:'8px', marginBottom:'10px' }}>
                <input value={newStrategy} onChange={e => setNewStrategy(e.target.value.toUpperCase())} placeholder="NEW STRATEGY NAME" style={{ ...fieldStyle, flex:1 }} onKeyDown={e => e.key==='Enter' && (e.preventDefault(), handleAddStrategy())} />
                <button type="button" onClick={handleAddStrategy} disabled={strategyLoading} className="btn btn-primary" style={{ padding:'7px 14px', fontSize:'11px' }}>{strategyLoading ? '...' : 'Add'}</button>
              </div>
              <div style={{ display:'flex', flexWrap:'wrap', gap:'6px' }}>
                {strategies.map(s => (
                  <span key={s} style={{ display:'flex', alignItems:'center', gap:'4px', background:'var(--surface)', border:'1px solid var(--border)', borderRadius:'4px', padding:'3px 8px', fontSize:'10px', fontFamily:'DM Mono, monospace', color:'var(--text)' }}>
                    {s}
                    <button type="button" onClick={() => handleDeleteStrategy(s)} style={{ background:'none', border:'none', color:'var(--bear)', cursor:'pointer', fontSize:'12px', padding:0, lineHeight:1 }}>×</button>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'12px' }}>
            <div>
              <label style={labelStyle}>Strategy</label>
              <select value={form.strategy} onChange={e => set('strategy', e.target.value)} style={fieldStyle}>
                <option value="">— Select Strategy —</option>
                {strategies.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Notes</label>
              <input value={form.notes} onChange={e => set('notes', e.target.value)} placeholder="Setup, catalyst, plan..." style={fieldStyle} />
            </div>
          </div>

          {/* ── CONVICTION ── */}
          <div style={{ marginTop:'12px' }}>
            <label style={labelStyle}>Conviction</label>
            <div style={{ display:'flex', gap:'6px' }}>
              {[1,2,3,4,5].map(n => (
                <button key={n} type="button" onClick={() => set('conviction', String(n))} style={{
                  flex:1, padding:'8px', borderRadius:'4px', cursor:'pointer', fontSize:'12px', fontFamily:'DM Mono, monospace', fontWeight:Number(form.conviction)===n?700:400,
                  border:`1px solid ${Number(form.conviction)===n?'var(--accent)':'var(--border)'}`,
                  background: Number(form.conviction)===n?'var(--accent-dim)':'var(--surface)',
                  color: Number(form.conviction)===n?'var(--accent)':'var(--muted)',
                }}>{n}</button>
              ))}
            </div>
          </div>

          {/* ── CHECKLIST ── */}
          {checklistItems.length > 0 && (
            <div style={{ marginTop:'12px', padding:'12px', background:'var(--bg)', borderRadius:'6px', border:'1px solid var(--border)' }}>
              <div style={{ fontSize:'9px', color:'var(--muted)', letterSpacing:'0.12em', textTransform:'uppercase', marginBottom:'8px' }}>Checklist — {form.strategy}</div>
              <div style={{ display:'flex', flexDirection:'column', gap:'6px' }}>
                {checklistItems.map(item => (
                  <label key={item.id} style={{ display:'flex', alignItems:'center', gap:'8px', fontSize:'11px', color:'var(--text)', cursor:'pointer' }}>
                    <input type="checkbox" checked={!!checklistChecks[item.id]} onChange={() => toggleChecklistItem(item.id)} style={{ cursor:'pointer', accentColor:'var(--accent)' }} />
                    {item.item_text}
                  </label>
                ))}
              </div>
            </div>
          )}

          {error && <p style={{ color:'var(--bear)', fontSize:'11px', marginTop:'10px' }}>{error}</p>}

          <div style={{ display:'flex', gap:'8px', justifyContent:'flex-end', marginTop:'20px' }}>
            <button type="button" onClick={onClose} className="btn btn-ghost">Cancel</button>
            <button type="submit" disabled={loading} className="btn btn-primary">{loading ? 'Adding...' : '+ Add Trade'}</button>
          </div>
        </form>
      </div>
    </div>
  )
}
