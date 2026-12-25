/**
 * Pure billing facts shared by the Host half and the unit tests: the peak
 * calendar, the published price table, money formatting, wallet merging and
 * cost arithmetic. Nothing here touches the clock indirectly, the network, the
 * filesystem or Cordis — every function takes its inputs and returns a value.
 *
 * The Client half renders what this module computes, so a price or calendar fix
 * lands in exactly one place.
 */

/** Chinese mainland public holidays (off-peak all day for DeepSeek billing).
 *  2026: 国办发明电〔2025〕7号 — 2027: 国办发明电〔2026〕10号. */
export const PUBLIC_HOLIDAYS = [
  // 2026
  '2026-01-01', '2026-01-02', '2026-01-03',
  '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
  '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
  '2026-04-04', '2026-04-05', '2026-04-06',
  '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
  '2026-06-19', '2026-06-20', '2026-06-21',
  '2026-09-25', '2026-09-26', '2026-09-27',
  '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05',
  '2026-10-06', '2026-10-07',
  // 2027
  '2027-01-01', '2027-01-02', '2027-01-03',
  '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09',
  '2027-02-10', '2027-02-11', '2027-02-12', '2027-02-13',
  '2027-04-03', '2027-04-04', '2027-04-05',
  '2027-05-01', '2027-05-02', '2027-05-03', '2027-05-04', '2027-05-05',
  '2027-06-09',
  '2027-09-15',
  '2027-10-01', '2027-10-02', '2027-10-03', '2027-10-04', '2027-10-05',
  '2027-10-06', '2027-10-07',
]

/** Peak windows in Beijing minutes-of-day: [start, end). */
export const PEAK_WINDOWS = [[9 * 60, 12 * 60], [14 * 60, 18 * 60]]

/** Beijing is fixed at UTC+8; the mainland has no daylight saving time. */
export const TZ_OFFSET_MS = 8 * 3600000

/** Last calendar year the built-in price and holiday tables cover. */
export const DATA_YEAR = 2027

/** Published prices per 1M tokens, indexed [off-peak, peak]. */
const PRICES = {
  flash: {
    name: 'deepseek-flash',
    note: 'V4.1 Flash',
    CNY: { hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] },
    USD: { hit: [0.003, 0.006], miss: [0.15, 0.3], out: [0.6, 1.2] },
  },
  pro: {
    name: 'deepseek-v4-pro',
    note: 'V4 Pro',
    CNY: { hit: [0.15, 0.3], miss: [4.5, 9], out: [13.5, 27] },
    USD: { hit: [0.022, 0.044], miss: [0.66, 1.32], out: [1.98, 3.96] },
  },
}

/** Two-digit zero padding. */
export function pad2(value) {
  return value < 10 ? '0' + value : String(value)
}

/** Beijing wall-clock parts for one instant. */
export function shanghaiParts(nowMs) {
  const date = new Date(nowMs + TZ_OFFSET_MS)
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    weekday: date.getUTCDay(),
    minutes: date.getUTCHours() * 60 + date.getUTCMinutes(),
    seconds: date.getUTCSeconds(),
  }
}

/** `YYYY-MM-DD` for one instant in Beijing time. */
export function dayKey(nowMs) {
  const parts = shanghaiParts(nowMs)
  return parts.year + '-' + pad2(parts.month) + '-' + pad2(parts.day)
}

/** Base holidays plus caller-supplied dates, as a lookup Set. */
export function holidaySet(extra = []) {
  const set = new Set(PUBLIC_HOLIDAYS)
  for (const day of extra) {
    if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) set.add(day)
  }
  return set
}

/**
 * Billing period at one instant: holidays and weekends are off-peak all day,
 * weekdays are peak inside a peak window.
 * @returns {'peak' | 'off'}
 */
export function periodAt(nowMs, holidays) {
  const parts = shanghaiParts(nowMs)
  if (holidays.has(dayKey(nowMs))) return 'off'
  if (parts.weekday === 0 || parts.weekday === 6) return 'off'
  for (const window of PEAK_WINDOWS) {
    if (parts.minutes >= window[0] && parts.minutes < window[1]) return 'peak'
  }
  return 'off'
}

/**
 * Next instant whose period differs from the current one, or null when none of
 * the next ten days carries a switch.
 */
export function nextBoundary(nowMs, holidays) {
  const current = periodAt(nowMs, holidays)
  const parts = shanghaiParts(nowMs)
  const dayStart = Date.UTC(parts.year, parts.month - 1, parts.day) - TZ_OFFSET_MS
  const candidates = []
  for (let offset = 0; offset <= 10; offset += 1) {
    const base = dayStart + offset * 86400000
    for (const minutes of [0, PEAK_WINDOWS[0][0], PEAK_WINDOWS[0][1], PEAK_WINDOWS[1][0], PEAK_WINDOWS[1][1]]) {
      candidates.push(base + minutes * 60000)
    }
  }
  candidates.sort((a, b) => a - b)
  for (const candidate of candidates) {
    if (candidate > nowMs && periodAt(candidate, holidays) !== current) return candidate
  }
  return null
}

/** Whether the built-in tables still cover the current Beijing year. */
export function dataFresh(nowMs) {
  return shanghaiParts(nowMs).year <= DATA_YEAR
}

/** Whether a provider id routes through Huoshen AI, including named variants. */
export function isHuoshenProvider(provider) {
  return typeof provider === 'string' && provider.toLowerCase().includes('huoshen')
}

/**
 * Price rows for the Client: one entry per model, each with `hit`, `miss` and
 * `out` arrays indexed [off-peak, peak].
 */
export function priceTable(currency = 'CNY') {
  const key = currency === 'USD' ? 'USD' : 'CNY'
  return Object.entries(PRICES).map(([id, model]) => ({
    id,
    name: model.name,
    note: model.note,
    hit: [...model[key].hit],
    miss: [...model[key].miss],
    out: [...model[key].out],
  }))
}

/** Fixed two-decimal money text; empty or unusable input becomes an em dash. */
export function money(value) {
  if (value === '' || value === null || value === undefined) return '—'
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return String(value)
  return numeric.toFixed(2)
}

/** Sum wallet rows into one amount per currency; malformed rows are skipped. */
export function sumWallets(list) {
  const amounts = new Map()
  for (const wallet of Array.isArray(list) ? list : []) {
    if (wallet === null || typeof wallet !== 'object') continue
    if (wallet.currency !== 'CNY' && wallet.currency !== 'USD') continue
    const value = Number(wallet.balance)
    if (!Number.isFinite(value)) continue
    amounts.set(wallet.currency, (amounts.get(wallet.currency) ?? 0) + value)
  }
  return amounts
}

/**
 * Cost in the table's currency for a token count, using the published
 * per-million rates. `tokens` carries `input` (cache misses), `cacheHit` and
 * `output`.
 */
export function estimateCost(tokens, price) {
  const input = Number(tokens?.input ?? 0)
  const hit = Number(tokens?.cacheHit ?? 0)
  const output = Number(tokens?.output ?? 0)
  return (input / 1e6) * Number(price.miss) + (hit / 1e6) * Number(price.hit) + (output / 1e6) * Number(price.out)
}
