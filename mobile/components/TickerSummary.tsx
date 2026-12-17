import { useMemo, useState } from 'react'
import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native'
import { colors, radius, spacing } from '../lib/theme'

// Data from /api/ticker-summary (same numbers as the web Dashboard)
export type TickerSummaryData = {
  portfolios: { id: string; name: string; size: number | null }[]
  lines: { symbol: string; cells: Record<string, { open: number; gross: number | null; size: number | null }> }[]
}

const toINR0 = (n: number) => Math.round(Number(n || 0)).toLocaleString('en-IN')
const pct = (x: number) => `${(x * 100).toFixed(2)}%`
const TICK_W = 92, PS_W = 70, GP_W = 118

type Sort = { key: string; dir: 'asc' | 'desc' } | null

// Ticker-wise Summary: open positions only, a Position Size + Gross P&L (%) pair per portfolio
export default function TickerSummary({ data }: { data: TickerSummaryData }) {
  const { portfolios, lines } = data
  const [sort, setSort] = useState<Sort>(null)
  // Default order: highest Position Size in the first portfolio
  const eff: Sort = sort || (portfolios[0] ? { key: `${portfolios[0].id}:ps`, dir: 'desc' } : null)

  const shown = useMemo(() => {
    if (!eff) return lines
    const [pid, kind] = eff.key.split(':')
    const val = (x: any) => {
      if (eff.key === 'symbol') return x.symbol
      const c = x.cells[pid]; if (!c) return null
      return kind === 'ps' ? (c.open || null) : c.gross
    }
    return [...lines].sort((a, b) => {
      const x = val(a), y = val(b)
      if (x === null || x === undefined) return 1        // blanks always last
      if (y === null || y === undefined) return -1
      const c = typeof x === 'number' ? x - (y as number) : String(x).localeCompare(String(y))
      return eff.dir === 'asc' ? c : -c
    })
  }, [lines, eff?.key, eff?.dir]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!portfolios.length || !lines.length) return null

  const toggle = (key: string) => {
    const first: 'asc' | 'desc' = key === 'symbol' ? 'asc' : 'desc'
    const second: 'asc' | 'desc' = first === 'asc' ? 'desc' : 'asc'
    setSort(!eff || eff.key !== key ? { key, dir: first } : eff.dir === first ? { key, dir: second } : null)
  }
  const SortBtn = ({ k }: { k: string }) => {
    const on = eff?.key === k
    return (
      <TouchableOpacity onPress={() => toggle(k)} hitSlop={8} style={[st.sortBtn, on && st.sortOn]}>
        <Text style={[st.sortTxt, on && { color: '#fff' }]}>{on ? (eff!.dir === 'asc' ? '▲' : '▼') : '⇅'}</Text>
      </TouchableOpacity>
    )
  }
  const PS = (open: number, size: number | null) =>
    !open ? <Text style={st.dash}>—</Text> : <Text style={st.num}>{size ? pct(open / size) : `₹${toINR0(open)}`}</Text>
  const GP = (g: number | null, size: number | null) =>
    g === null || g === undefined ? <Text style={st.dash}>—</Text>
      : <Text style={[st.num, { color: g >= 0 ? colors.bull : colors.bear, fontWeight: '700' }]}>{g >= 0 ? '+' : '−'}{toINR0(Math.abs(g))}{size ? ` (${pct(g / size)})` : ''}</Text>

  const tot: Record<string, { open: number; gross: number | null; size: number | null }> = {}
  portfolios.forEach(p => {
    const cs = shown.map(x => x.cells[p.id]).filter(Boolean)
    tot[p.id] = { open: cs.reduce((s, c) => s + c.open, 0), gross: cs.some(c => c.gross !== null) ? cs.reduce((s, c) => s + (c.gross || 0), 0) : null, size: p.size }
  })

  const Row = ({ label, cells, bold, bg }: { label: string; cells: Record<string, any>; bold?: boolean; bg?: string }) => (
    <View style={[st.row, bg ? { backgroundColor: bg } : null]}>
      {portfolios.map(p => {
        const c = cells[p.id]
        return (
          <View key={p.id} style={st.pair}>
            <View style={[st.cell, { width: PS_W }]}>{c ? PS(c.open, c.size) : <Text style={st.dash}>—</Text>}</View>
            <View style={[st.cell, { width: GP_W }]}>{c ? GP(c.gross, c.size) : <Text style={st.dash}>—</Text>}</View>
          </View>
        )
      })}
    </View>
  )

  return (
    <View style={st.wrap}>
      <Text style={st.note}>Open positions only · Position size = open shares at buy price ÷ portfolio value · Gross P&L ₹ (% of portfolio value)</Text>
      <View style={{ flexDirection: 'row' }}>
        {/* Ticker column stays put while the portfolio columns scroll sideways */}
        <View style={{ width: TICK_W }}>
          <View style={[st.head1, { justifyContent: 'flex-start' }]} />
          <View style={[st.head2, st.tickHead]}><Text style={st.headTxt}>TICKER</Text><SortBtn k="symbol" /></View>
          {shown.map(x => <View key={x.symbol} style={[st.row, st.tickCell]}><Text style={st.tick} numberOfLines={1}>{x.symbol}</Text></View>)}
          <View style={[st.row, st.tickCell, { backgroundColor: colors.surface2 }]}><Text style={[st.tick, { fontWeight: '800' }]}>TOTAL</Text></View>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator>
          <View>
            <View style={st.head1}>
              {portfolios.map(p => <View key={p.id} style={[st.pairHead, { width: PS_W + GP_W }]}><Text style={st.pName} numberOfLines={1}>{p.name}</Text></View>)}
            </View>
            <View style={st.head2}>
              {portfolios.map(p => (
                <View key={p.id} style={st.pair}>
                  <View style={[st.hcell, { width: PS_W }]}><Text style={st.headTxt}>{'POSITION\nSIZE'}</Text><SortBtn k={`${p.id}:ps`} /></View>
                  <View style={[st.hcell, { width: GP_W }]}><Text style={st.headTxt}>{'GROSS\nP&L (%)'}</Text><SortBtn k={`${p.id}:gp`} /></View>
                </View>
              ))}
            </View>
            {shown.map(x => <Row key={x.symbol} label={x.symbol} cells={x.cells} />)}
            <Row label="TOTAL" cells={tot} bold bg={colors.surface2} />
          </View>
        </ScrollView>
      </View>
    </View>
  )
}

const ROW_H = 34
const st = StyleSheet.create({
  wrap:     { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.accent, borderRadius: radius.lg, padding: spacing.sm, marginBottom: spacing.md },
  note:     { fontSize: 10, color: colors.muted, marginBottom: 6 },
  head1:    { height: 24, flexDirection: 'row', alignItems: 'center' },
  head2:    { height: 40, flexDirection: 'row', borderBottomWidth: 1, borderColor: colors.border },
  tickHead: { alignItems: 'center', justifyContent: 'space-between', paddingRight: 4 },
  pairHead: { borderLeftWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  pName:    { fontSize: 11, fontWeight: '700', color: colors.text },
  pair:     { flexDirection: 'row', borderLeftWidth: 1, borderColor: colors.border },
  hcell:    { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', paddingHorizontal: 4, gap: 3 },
  headTxt:  { fontSize: 9, fontWeight: '700', color: colors.muted, textAlign: 'right' },
  row:      { height: ROW_H, flexDirection: 'row', borderBottomWidth: 1, borderColor: colors.border },
  tickCell: { alignItems: 'center' },
  tick:     { fontSize: 12, fontWeight: '700', color: colors.text },
  cell:     { justifyContent: 'center', alignItems: 'flex-end', paddingHorizontal: 4 },
  num:      { fontSize: 12, color: colors.text, fontVariant: ['tabular-nums'] },
  dash:     { fontSize: 12, color: colors.muted },
  sortBtn:  { minWidth: 22, height: 22, borderRadius: 5, borderWidth: 1, borderColor: colors.border2, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  sortOn:   { backgroundColor: colors.accent, borderColor: colors.accent },
  sortTxt:  { fontSize: 11, color: colors.muted },
})
