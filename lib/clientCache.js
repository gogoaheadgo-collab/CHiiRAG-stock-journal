// Browser-side cache so moving between pages doesn't reload everything.
//  • Data (trades, subscriber data…): kept 15 min in memory + sessionStorage (this tab only).
//    Any save (POST/PUT/PATCH/DELETE to /api/*) clears it — see installWriteInvalidation in _app.js.
//  • Live prices: kept 15 min in localStorage (shared by all tabs), fetched in one batch call.

export const DATA_TTL = 15 * 60 * 1000
export const PRICE_TTL = 15 * 60 * 1000
const DATA_PREFIX = 'dc:'
const PRICE_KEY = 'px:v1'

const mem = new Map()          // key → { ts, value }
const inflight = new Map()     // key → Promise

const ss = () => { try { return typeof window !== 'undefined' ? window.sessionStorage : null } catch { return null } }
const ls = () => { try { return typeof window !== 'undefined' ? window.localStorage : null } catch { return null } }

// Return a cached value for `key`, or run `loader()` and cache what it returns.
export async function cached(key, loader, { ttl = DATA_TTL, force = false } = {}) {
  if (!force) {
    const m = mem.get(key)
    if (m && Date.now() - m.ts < ttl) return m.value
    const raw = ss()?.getItem(DATA_PREFIX + key)
    if (raw) {
      try {
        const s = JSON.parse(raw)
        if (Date.now() - s.ts < ttl) { mem.set(key, s); return s.value }
      } catch {}
    }
    if (inflight.has(key)) return inflight.get(key)
  }
  const p = (async () => {
    const value = await loader()
    const entry = { ts: Date.now(), value }
    mem.set(key, entry)
    try { ss()?.setItem(DATA_PREFIX + key, JSON.stringify(entry)) } catch {}   // quota full → memory only
    return value
  })()
  inflight.set(key, p)
  try { return await p } finally { inflight.delete(key) }
}

// GET a JSON API with the user's token, cached. Errors are not cached.
export function cachedJson(url, token, opts) {
  return cached(`json:${url}`, async () => {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    const d = await r.json()
    if (!r.ok || d?.error) throw new Error(d?.error || `HTTP ${r.status}`)
    return d
  }, opts).catch(() => null)
}

export function clearDataCache() {
  mem.clear()
  const s = ss()
  if (!s) return
  Object.keys(s).filter(k => k.startsWith(DATA_PREFIX)).forEach(k => s.removeItem(k))
}

// Wrap window.fetch once: any write to our own API clears the data cache.
export function installWriteInvalidation() {
  if (typeof window === 'undefined' || window.__dcWrapped) return
  window.__dcWrapped = true
  const orig = window.fetch.bind(window)
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input?.url || ''
    const method = (init?.method || input?.method || 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD' && (url.startsWith('/api/') || url.includes(window.location.host + '/api/'))) clearDataCache()
    return orig(input, init)
  }
}

// ── Prices ──
function readPrices() { try { return JSON.parse(ls()?.getItem(PRICE_KEY) || '{}') } catch { return {} } }
function writePrices(map) { try { ls()?.setItem(PRICE_KEY, JSON.stringify(map)) } catch {} }

// Returns { TICKER: quote } for every ticker we have a price for. Only stale/missing ones hit the server,
// all in one request (split into chunks of 50).
export async function getPrices(tickers, { force = false } = {}) {
  const want = [...new Set((tickers || []).filter(Boolean).map(t => String(t).toUpperCase()))]
  const store = readPrices()
  const now = Date.now()
  const stale = want.filter(t => force || !store[t] || now - store[t].ts >= PRICE_TTL)
  for (let i = 0; i < stale.length; i += 50) {
    const part = stale.slice(i, i + 50)
    try {
      const r = await fetch(`/api/prices?symbols=${encodeURIComponent(part.sort().join(','))}`)
      const d = await r.json()
      Object.entries(d || {}).forEach(([t, q]) => { if (q?.price) store[t] = { ts: Date.now(), q } })
    } catch {}
  }
  if (stale.length) writePrices(store)
  const out = {}
  want.forEach(t => { if (store[t]?.q) out[t] = store[t].q })
  return out
}

// Time until the oldest of these tickers' prices goes stale (ms), for countdown displays
export function nextPriceRefreshIn(tickers) {
  const store = readPrices()
  const ages = (tickers || []).map(t => store[String(t).toUpperCase()]?.ts).filter(Boolean)
  if (!ages.length) return 0
  return Math.max(0, Math.min(...ages) + PRICE_TTL - Date.now())
}
