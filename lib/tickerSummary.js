// Shared by the web (lib/useRiskData.js, components/PortfolioTickerTable.js) and the
// /api/ticker-summary endpoint the mobile app uses, so both show the same numbers.
import { buildRow, buildPositions, summarize } from './riskCalc'

// Only trades bought on or after this date are part of Risk Management
export const RISK_START_DATE = '2026-09-25'

// A subscriber with no Risk Management portfolios gets one column per account they own
export function accountPortfolios(ownerId, accountNames) {
  return [...new Set(accountNames.filter(Boolean))].sort().map(name => ({
    id: `acct:${name}`, name, members: [{ owner_id: ownerId, account: name }],
    portfolio_size: null, excluded_trade_ids: [], virtual: true,
  }))
}

// Net deposits + realised P/L of one account (capital when no Portfolio Size is set)
export function accountCapital(flows, trades, execsByTrade, account) {
  const net = flows.filter(f => f.account_name === account)
    .reduce((s,f) => s + (f.type === 'ADD' ? 1 : f.type === 'WITHDRAW' ? -1 : 0) * Number(f.amount), 0)
  const realised = trades.filter(t => t.account === account && t.status === 'CLOSED').reduce((s,t) => {
    const ex = execsByTrade[t.id] || []
    return s + (ex.length ? ex.reduce((a,e) => a + (Number(e.price) - Number(t.entry_price)) * Number(e.quantity), 0) : (Number(t.realized_gains) || 0))
  }, 0)
  return net + realised
}

// Positions + summary of one portfolio.
//   memberTrades(m) → that member account's trades; memberCapital(m) → its capital
export function buildPortfolio(p, { memberTrades, memberCapital, execsByTrade, inputs, livePrices, refTrades }) {
  const members = p.members || []
  const excluded = new Set(p.excluded_trade_ids || [])
  const seen = new Set()
  const all = []
  members.forEach(m => memberTrades(m).forEach(t => {
    if (!seen.has(t.id) && String(t.entry_date).slice(0,10) >= RISK_START_DATE) { seen.add(t.id); all.push(t) }
  }))
  all.sort((a,b) => String(a.entry_date).localeCompare(String(b.entry_date)) || String(a.created_at).localeCompare(String(b.created_at)))
  // One row per position (ticker across all accounts); inputs are keyed by the position's first trade
  const rows = buildPositions(all, execsByTrade, inputs, livePrices, excluded, p.portfolio_size, refTrades)
  const excludedRows = all.filter(t => excluded.has(t.id)).map(t => buildRow(t, execsByTrade[t.id] || [], undefined, livePrices[t.ticker]))
  // Portfolio Size, when entered, is the capital; otherwise net deposits + realised P/L
  const capital = Number(p.portfolio_size) > 0 ? Number(p.portfolio_size) : members.reduce((s,m) => s + memberCapital(m), 0)
  return { rows, excludedRows, summary: summarize(rows, capital) }
}

// Ticker-wise Summary rows: open positions only, one cell per portfolio
//   → [{ symbol, cells: { [portfolioId]: { open, gross, size } } }]
export function tickerLines(portfolios, portfolioData) {
  const map = {}
  portfolios.forEach(p => {
    const cap = portfolioData[p.id]?.summary?.capital
    const size = cap > 0 ? cap : null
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
}
