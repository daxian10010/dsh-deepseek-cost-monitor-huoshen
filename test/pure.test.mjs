import test from 'node:test'
import assert from 'node:assert/strict'

import {
  PUBLIC_HOLIDAYS,
  PEAK_WINDOWS,
  DATA_YEAR,
  holidaySet,
  periodAt,
  nextBoundary,
  dayKey,
  shanghaiParts,
  money,
  sumWallets,
  estimateCost,
  isHuoshenProvider,
  priceTable,
  dataFresh,
} from '../pure.js'

const BEIJING = 8 * 3600000
/** Milliseconds for a Beijing wall-clock time. */
const bj = (y, m, d, hh, mm = 0) => Date.UTC(y, m - 1, d, hh, mm) - BEIJING

const holidays = holidaySet()

test('Huoshen provider detection accepts ids containing huoshen, case-insensitively', () => {
  assert.equal(isHuoshenProvider('huoshen'), true)
  assert.equal(isHuoshenProvider('huoshen-openai'), true)
  assert.equal(isHuoshenProvider('my-HuoShen-gateway'), true)
  assert.equal(isHuoshenProvider('deepseek-official'), false)
  assert.equal(isHuoshenProvider(undefined), false)
})

test('peak windows are 9-12 and 14-18', () => {
  assert.deepEqual(PEAK_WINDOWS, [[540, 720], [840, 1080]])
})

test('a Tuesday morning is peak, the lunch gap is off-peak', () => {
  assert.equal(periodAt(bj(2026, 12, 15, 10, 0), holidays), 'peak')
  assert.equal(periodAt(bj(2026, 12, 15, 12, 30), holidays), 'off')
  assert.equal(periodAt(bj(2026, 12, 15, 18, 0), holidays), 'off')
  assert.equal(periodAt(bj(2026, 12, 15, 17, 59), holidays), 'peak')
})

test('weekends and public holidays are off-peak all day', () => {
  assert.equal(periodAt(bj(2026, 12, 13, 10, 0), holidays), 'off')
  assert.equal(periodAt(bj(2026, 10, 1, 10, 0), holidays), 'off')
})

test('caller-supplied holidays join the built-in list only when well formed', () => {
  const extra = holidaySet(['2026-12-15', 'not-a-date', 42, '2026-12-16'])
  assert.equal(extra.has('2026-12-15'), true)
  assert.equal(holidaySet(['2026-12-15']).size, PUBLIC_HOLIDAYS.length + 1)
  assert.equal(holidaySet(['nope']).size, PUBLIC_HOLIDAYS.length)
})

test('nextBoundary returns the next switch and that instant carries a new period', () => {
  const at = bj(2026, 12, 15, 10, 0)
  const boundary = nextBoundary(at, holidays)
  assert.equal(boundary, bj(2026, 12, 15, 12, 0))
  assert.notEqual(periodAt(boundary, holidays), periodAt(at, holidays))
  assert.ok(boundary > at)
})

test('nextBoundary skips the whole weekend', () => {
  const sunday = bj(2026, 12, 13, 10, 0)
  assert.equal(nextBoundary(sunday, holidays), bj(2026, 12, 14, 9, 0))
})

test('nextBoundary still resolves across a holiday block', () => {
  const newYear = bj(2027, 1, 1, 10, 0)
  const boundary = nextBoundary(newYear, holidays)
  assert.ok(boundary !== null)
  assert.notEqual(periodAt(boundary, holidays), 'off')
})

test('date helpers agree on the Beijing calendar day', () => {
  assert.equal(dayKey(bj(2026, 12, 12, 23, 59)), '2026-12-12')
  assert.equal(dayKey(bj(2026, 12, 13, 0, 1)), '2026-12-13')
  assert.equal(shanghaiParts(bj(2026, 12, 12, 21, 15)).weekday, 6)
})

test('money always prints two decimals and degrades gracefully', () => {
  assert.equal(money('58'), '58.00')
  assert.equal(money(55.61), '55.61')
  assert.equal(money('0.1'), '0.10')
  assert.equal(money(''), '—')
  assert.equal(money(null), '—')
  assert.equal(money('abc'), 'abc')
})

test('sumWallets merges by currency and skips malformed rows', () => {
  const merged = sumWallets([
    { currency: 'CNY', balance: '55.61' },
    { currency: 'CNY', balance: '2.39' },
    { currency: 'USD', balance: '1.00' },
    { currency: 'CNY', balance: 'oops' },
    null,
    { balance: '3' },
  ])
  assert.equal(merged.get('CNY'), 58)
  assert.equal(merged.get('USD'), 1)
  assert.equal(sumWallets(undefined).size, 0)
})

test('estimateCost prices input, cache hits and output separately', () => {
  const price = { hit: 0.04, miss: 2, out: 8 }
  const cost = estimateCost({ input: 1e6, cacheHit: 1e6, output: 1e6 }, price)
  assert.equal(cost, 2 + 0.04 + 8)
  assert.equal(estimateCost({}, price), 0)
})

test('priceTable exposes both periods per model and honours the currency', () => {
  const cny = priceTable('CNY')
  assert.equal(cny.length, 2)
  assert.deepEqual(cny[0].miss, [1, 2])
  const usd = priceTable('USD')
  assert.deepEqual(usd[0].miss, [0.15, 0.3])
  assert.deepEqual(priceTable('nonsense'), cny)
})

test('dataFresh reports table coverage against the Beijing year', () => {
  assert.equal(dataFresh(bj(DATA_YEAR, 12, 31, 23, 0)), true)
  assert.equal(dataFresh(bj(DATA_YEAR + 1, 1, 1, 0, 1)), false)
})
