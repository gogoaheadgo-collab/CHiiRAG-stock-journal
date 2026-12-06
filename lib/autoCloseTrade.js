// Server-side safety net: once a trade's sell executions cover its whole quantity, mark it CLOSED.
// Clients also send their own close request (with exit reason), but if that second request is lost
// the trade would otherwise stay OPEN with zero shares left.
export async function autoCloseIfFullySold(client, tradeId, userId) {
  try {
    const [{ data: trade }, { data: execs }] = await Promise.all([
      client.from('trades').select('id, quantity, entry_price, status').eq('id', tradeId).eq('user_id', userId).single(),
      client.from('executions').select('quantity, price, date, created_at').eq('trade_id', tradeId).eq('user_id', userId),
    ])
    if (!trade || trade.status === 'CLOSED' || !execs?.length) return
    const sold = execs.reduce((s, e) => s + Number(e.quantity), 0)
    if (sold < Number(trade.quantity)) return
    const last = [...execs].sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.created_at).localeCompare(String(b.created_at))).pop()
    const entry = Number(trade.entry_price) || 0
    await client.from('trades').update({
      status: 'CLOSED',
      exit_date: last.date,
      exit_price: Number(last.price),
      realized_gains: execs.reduce((s, e) => s + (Number(e.price) - entry) * Number(e.quantity), 0),
    }).eq('id', tradeId).eq('user_id', userId)
  } catch (e) {
    console.error('autoCloseIfFullySold', tradeId, e?.message)
  }
}
