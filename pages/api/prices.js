import { setCors } from '../../lib/cors'
import { getQuote } from '../../lib/yahooQuote'

// Batch quotes: /api/prices?symbols=RELIANCE,TCS → { RELIANCE: {...}, TCS: {...} }
export default async function handler(req, res) {
  setCors(res)
  if (req.method === 'OPTIONS') return res.status(200).end()
  const symbols = [...new Set(String(req.query.symbols || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean))].slice(0, 100)
  if (!symbols.length) return res.status(400).json({ error: 'symbols required' })
  const out = {}
  // A few at a time so Yahoo doesn't throttle us
  for (let i = 0; i < symbols.length; i += 10) {
    const part = symbols.slice(i, i + 10)
    const quotes = await Promise.all(part.map(s => getQuote(s).catch(() => null)))
    part.forEach((s, j) => { if (quotes[j]) out[s] = quotes[j] })
  }
  res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=300')
  return res.status(200).json(out)
}
