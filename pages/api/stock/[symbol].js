import { setCors } from '../../../lib/cors'
import { getQuote } from '../../../lib/yahooQuote'

export default async function handler(req, res) {
  setCors(res)
  if (req.method === 'OPTIONS') return res.status(200).end()
  const { symbol } = req.query
  if (!symbol) return res.status(400).json({ error: 'Symbol required' })
  const data = await getQuote(symbol)
  if (!data) return res.status(200).json({ error: 'Price unavailable', price: null })
  // Let Vercel's CDN reuse the answer for 15 minutes
  res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=300')
  return res.status(200).json(data)
}
