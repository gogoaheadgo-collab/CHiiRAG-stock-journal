// Live quote from Yahoo (NSE first, then BSE). Shared by /api/stock/[symbol] and /api/prices.
const priceCache = {}          // per server instance; the CDN cache in front does most of the work
const CACHE_TTL = 15 * 60 * 1000

export async function getQuote(symbol) {
  const key = String(symbol).toUpperCase()
  const cached = priceCache[key]
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) return cached.data
  const tickers = key.includes('.') ? [key] : [`${key}.NS`, `${key}.BO`]
  for (const ticker of tickers) {
    for (const source of [fetchYahooQ1, fetchYahooQ2]) {
      try {
        const data = await source(ticker)
        if (data?.price) { priceCache[key] = { data, timestamp: Date.now() }; return data }
      } catch {}
    }
  }
  return null
}

async function fetchYahooQ1(ticker) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=1d&range=1d`, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'application/json',
      'Referer': 'https://finance.yahoo.com',
      'Origin': 'https://finance.yahoo.com',
    }
  })
  const data = await r.json()
  const meta = data?.chart?.result?.[0]?.meta
  if (!meta?.regularMarketPrice) throw new Error('No data')
  const prev = meta.chartPreviousClose || meta.previousClose || meta.regularMarketPrice
  return {
    symbol: meta.symbol,
    price: meta.regularMarketPrice,
    previousClose: prev,
    change: meta.regularMarketPrice - prev,
    changePercent: ((meta.regularMarketPrice - prev) / prev) * 100,
    marketState: meta.marketState,
  }
}

async function fetchYahooQ2(ticker) {
  const r = await fetch(`https://query2.finance.yahoo.com/v8/finance/chart/${ticker}?interval=1d&range=1d`, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
      'Accept': '*/*',
      'Referer': 'https://finance.yahoo.com',
    }
  })
  const data = await r.json()
  const meta = data?.chart?.result?.[0]?.meta
  if (!meta?.regularMarketPrice) throw new Error('No data')
  const prev = meta.chartPreviousClose || meta.regularMarketPrice
  return {
    symbol: meta.symbol,
    price: meta.regularMarketPrice,
    previousClose: prev,
    change: meta.regularMarketPrice - prev,
    changePercent: ((meta.regularMarketPrice - prev) / prev) * 100,
    marketState: meta.marketState,
  }
}
