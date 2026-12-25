/**
 * Host half of the DeepSeek cost monitor.
 *
 * Serves the Client half over three local HTTP routes:
 *   GET  /deepseek-cost-monitor/api/status   balance, billing period, session model
 *   POST /deepseek-cost-monitor/api/refresh  force one balance read
 *   POST /deepseek-cost-monitor/api/key      store or remove the DeepSeek API key
 *
 * The billing calendar, the price table and the money arithmetic live in
 * `pure.js`, which the unit tests import directly; this half only adds the
 * clock, the filesystem and the network.
 */

import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  DATA_YEAR,
  dataFresh,
  holidaySet,
  isHuoshenProvider,
  nextBoundary,
  periodAt,
  priceTable,
  sumWallets,
} from './pure.js'

const DEFAULT_API_ENV = 'DEEPSEEK_API_KEY'
const DEFAULT_API_BASE = 'https://api.deepseek.com'
const DEFAULT_HUOSHEN_BASE = 'https://huoshenai.net'
const DEFAULT_HUOSHEN_EMAIL_ENV = 'HUOSHEN_DASHBOARD_EMAIL'
const DEFAULT_HUOSHEN_PASSWORD_ENV = 'HUOSHEN_DASHBOARD_PASSWORD'
const DEFAULT_REFRESH_SECONDS = 300
const ROUTE_PREFIX = '/dsh-deepseek-cost-monitor/api'
const MAX_BODY_BYTES = 4096
const REQUEST_TIMEOUT_MS = 15000
/** Provider ids that bill the DeepSeek open-platform balance. */
const BILLED_PROVIDER = /^deepseek-/
const PROVIDER_LABELS = {
  'deepseek-account': 'DeepSeek 账号',
  'deepseek-official': 'DeepSeek API Key',
  huoshen: '火神AI',
}

export const inject = ['webServer']

export function apply(ctx, rawConfig = {}) {
  const config = rawConfig !== null && typeof rawConfig === 'object' ? rawConfig : {}
  const apiKeyEnv = typeof config.apiKeyEnv === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(config.apiKeyEnv)
    ? config.apiKeyEnv
    : DEFAULT_API_ENV
  const apiBaseUrl = normalizeBaseUrl(config.apiBaseUrl)
  const huoshenBaseUrl = normalizeBaseUrl(config.huoshenBaseUrl, DEFAULT_HUOSHEN_BASE)
  const huoshenEmailEnv = envName(config.huoshenEmailEnv, DEFAULT_HUOSHEN_EMAIL_ENV)
  const huoshenPasswordEnv = envName(config.huoshenPasswordEnv, DEFAULT_HUOSHEN_PASSWORD_ENV)
  const huoshenEmailConfig = typeof config.huoshenEmail === 'string' ? config.huoshenEmail.trim() : ''
  const huoshenPasswordConfig = typeof config.huoshenPassword === 'string' ? config.huoshenPassword.trim() : ''
  const refreshSeconds = clamp(Number(config.refreshSeconds) || DEFAULT_REFRESH_SECONDS, 30, 3600)
  const configKey = typeof config.apiKey === 'string' ? config.apiKey.trim() : ''
  const extraHolidays = Array.isArray(config.holidays) ? config.holidays : []

  const webServer = ctx.webServer
  // Resolved on every call, never captured: on a cold start the credential
  // store can mount after this plugin, and a captured value would stay
  // undefined for the whole process.
  const credentialsService = () => {
    const service = ctx.get('credentials')
    return service === undefined || service === null ? undefined : service
  }
  const state = { balance: null, fetchedAt: 0, error: null, inflight: null, exhausted: false, storeError: null, source: null }
  const huoshenState = { balance: null, fetchedAt: 0, error: null, inflight: null, exhausted: false, token: null, tokenExpiresAt: 0 }

  const holidayLookup = holidaySet(extraHolidays)
  const holidays = Array.from(holidayLookup).sort()

  async function keyState() {
    const credentials = credentialsService()
    state.storeError = null
    let info = null
    if (credentials !== undefined) {
      try {
        info = await credentials.describe(apiKeyEnv)
      } catch (error) {
        state.storeError = error instanceof Error ? error.message : String(error)
      }
    }
    if (info !== null && info !== undefined && info.configured === true) {
      return {
        configured: true,
        source: info.source === undefined ? 'store' : info.source,
        writable: info.writable !== false,
        storeAvailable: true,
      }
    }
    // The read path is authoritative: if a value resolves, the key is usable
    // even when describe() disagrees or the store service was late.
    const resolved = await keyValue()
    if (resolved !== null) {
      const fromEnv = (process.env[apiKeyEnv] || '').trim() !== ''
      return {
        configured: true,
        source: credentials !== undefined ? 'store' : fromEnv ? 'env' : 'config',
        writable: credentials !== undefined,
        storeAvailable: credentials !== undefined,
      }
    }
    return { configured: false, source: null, writable: credentials !== undefined, storeAvailable: credentials !== undefined }
  }

  async function keyValue() {
    const credentials = credentialsService()
    if (credentials !== undefined) {
      try {
        const hit = await credentials.resolve(apiKeyEnv)
        if (hit !== undefined && hit !== null && typeof hit.value === 'string' && hit.value.trim() !== '') {
          return hit.value.trim()
        }
      } catch {
        // Fall through.
      }
    }
    const fromEnv = (process.env[apiKeyEnv] || '').trim()
    if (fromEnv !== '') return fromEnv
    return configKey === '' ? null : configKey
  }

  /** A credential reference, the launch environment, then an optional inline value. */
  async function credentialValue(ref, inline) {
    const credentials = credentialsService()
    if (credentials !== undefined) {
      try {
        const hit = await credentials.resolve(ref)
        if (hit !== undefined && hit !== null && typeof hit.value === 'string' && hit.value.trim() !== '') {
          return hit.value.trim()
        }
      } catch {
        // Fall through to the environment.
      }
    }
    const fromEnv = (process.env[ref] || '').trim()
    if (fromEnv !== '') return fromEnv
    return inline === '' ? null : inline
  }

  /** Identity headers the Platform account service expects for one balance read. */
  function clientMetadata() {
    return {
      version: process.env.DSH_CLIENT_VERSION || '0.2.2-rc.5',
      locale: 'zh',
      timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
    }
  }

  /** Candidate DSH home directories, most specific first. */
  function dshHomes() {
    const candidates = []
    const fromEnv = (process.env.DSH_HOME || '').trim()
    if (fromEnv !== '') candidates.push(fromEnv)
    candidates.push(path.join(os.homedir(), '.dsh'))
    return Array.from(new Set(candidates))
  }

  /** Parse the projection cache document of the most recently written session. */
  async function newestSessionDoc() {
    let newestFile = null
    let newestTime = -1
    for (const home of dshHomes()) {
      const dir = path.join(home, 'storages', 'session_projcache', 'sessions')
      let names
      try {
        names = await fsp.readdir(dir)
      } catch {
        continue
      }
      for (const name of names) {
        if (!name.endsWith('.json')) continue
        const file = path.join(dir, name)
        try {
          const stats = await fsp.stat(file)
          if (stats.mtimeMs > newestTime) {
            newestTime = stats.mtimeMs
            newestFile = file
          }
        } catch {
          // Skip an unreadable entry.
        }
      }
    }
    if (newestFile === null) return null
    try {
      return JSON.parse(await fsp.readFile(newestFile, 'utf8'))
    } catch {
      return null
    }
  }

  /**
   * The model the given session is currently pinned to, read from its
   * projection cache. Returns null for unknown, malformed or unreadable ids —
   * the id arrives from the browser, so it is validated before any path use.
   * Without an id (or without that session's cache) the newest cache is used
   * and flagged `guessed`, so the Client can say so instead of lying.
   */
  async function sessionModel(sessionId) {
    const usable = typeof sessionId === 'string' && /^[A-Za-z0-9._-]{4,128}$/.test(sessionId)
    const relative = usable ? path.join('storages', 'session_projcache', 'sessions', sessionId + '.json') : null
    let doc = null
    if (relative !== null) {
      for (const home of dshHomes()) {
        try {
          doc = JSON.parse(await fsp.readFile(path.join(home, relative), 'utf8'))
          break
        } catch {
          // Try the next candidate home.
        }
      }
    }
    let guessed = false
    if (doc === null) {
      doc = await newestSessionDoc()
      guessed = doc !== null
    }
    if (doc === null) return null
    const last = doc?.record?.rows?.modelSelection?.val?.lastUsed
    if (last === null || last === undefined || typeof last.provider !== 'string') return null
    const provider = last.provider
    return {
      provider,
      model: typeof last.model === 'string' ? last.model : '?',
      label: isHuoshenProvider(provider) ? PROVIDER_LABELS.huoshen : PROVIDER_LABELS[provider] ?? provider,
      billable: BILLED_PROVIDER.test(provider),
      balanceProvider: isHuoshenProvider(provider) ? 'huoshen' : 'deepseek',
      guessed,
    }
  }

  /**
   * Read the balance through the signed-in DeepSeek account, so no API key is
   * needed. Returns null when that service is absent, signed out, or the
   * Platform query failed; the caller then falls back to the API-key route.
   */
  async function accountBalance() {
    const service = ctx.get('deepseekAccount')
    if (service === undefined || service === null || typeof service.getBalance !== 'function') return null
    let result
    try {
      result = await service.getBalance(clientMetadata())
    } catch {
      return null
    }
    if (result === null || result === undefined || result.status !== 'ready') return null
    const toppedUp = sumWallets(Array.isArray(result.value) ? result.value : [])
    const granted = sumWallets(Array.isArray(result.bonusWallets) ? result.bonusWallets : [])
    const currencies = Array.from(new Set([...toppedUp.keys(), ...granted.keys()]))
    if (currencies.length === 0) currencies.push('CNY')
    return {
      isAvailable: true,
      infos: currencies.map((currency) => {
        const topped = toppedUp.get(currency) ?? 0
        const bonus = granted.get(currency) ?? 0
        return {
          currency,
          totalBalance: String(topped + bonus),
          grantedBalance: String(bonus),
          toppedUpBalance: String(topped),
        }
      }),
    }
  }

  async function readBalance() {
    // The signed-in account is the preferred source: it carries the same
    // Platform numbers the console shows and needs no API key.
    const signedIn = await accountBalance()
    if (signedIn !== null) {
      state.balance = signedIn
      state.source = 'account'
      state.error = null
      state.fetchedAt = Date.now()
      state.exhausted = true
      return
    }

    const key = await keyValue()
    if (key === null) {
      state.balance = null
      state.error = null
      state.fetchedAt = Date.now()
      // Throttle like a successful read: without a credential the account probe
      // above still costs a Platform round-trip on every poll.
      state.exhausted = true
      state.source = null
      return
    }
    state.source = 'key'
    try {
      const response = await fetch(apiBaseUrl + '/user/balance', {
        method: 'GET',
        headers: { authorization: 'Bearer ' + key, accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (!response.ok) {
        state.error = response.status === 401
          ? 'API Key 无效或已过期（HTTP 401），请在下方重新填写'
          : '余额接口返回 HTTP ' + response.status
        return
      }
      const body = await response.json()
      const infos = Array.isArray(body && body.balance_infos) ? body.balance_infos : []
      state.balance = {
        isAvailable: body !== null && typeof body === 'object' && body.is_available === true,
        infos: infos.map((info) => ({
          currency: typeof info.currency === 'string' ? info.currency : '',
          totalBalance: String(info.total_balance === undefined ? '' : info.total_balance),
          grantedBalance: String(info.granted_balance === undefined ? '' : info.granted_balance),
          toppedUpBalance: String(info.topped_up_balance === undefined ? '' : info.topped_up_balance),
        })),
      }
      state.error = null
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      state.error = '无法连接 DeepSeek 余额接口：' + reason
    } finally {
      state.fetchedAt = Date.now()
      state.exhausted = true
    }
  }

  async function ensureBalance(force) {
    if (force !== true && state.exhausted === true && Date.now() - state.fetchedAt < refreshSeconds * 1000) {
      return
    }
    if (state.inflight !== null) {
      await state.inflight
      return
    }
    state.inflight = readBalance().finally(() => { state.inflight = null })
    await state.inflight
  }

  /**
   * Sign in to the Huoshen AI dashboard. Its balance lives on the website
   * account rather than on an open-platform API key, so the email/password
   * pair (from the credential store, the environment or config) is exchanged
   * for the dashboard token used by the balance read.
   */
  async function huoshenLogin(email, password) {
    const response = await fetch(huoshenBaseUrl + '/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    let body = null
    try {
      body = await response.json()
    } catch {
      body = null
    }
    if (!response.ok || body === null || body.code !== 0 || typeof body?.data?.access_token !== 'string') {
      const detail = body !== null && typeof body.message === 'string' && body.message !== '' ? body.message : 'HTTP ' + response.status
      throw new Error('登录失败：' + detail)
    }
    huoshenState.token = body.data.access_token
    const expires = Number(body.data.expires_in)
    huoshenState.tokenExpiresAt = Date.now()
      + (Number.isFinite(expires) && expires > 0 ? expires * 1000 : 86400000)
      - 60000
    return body.data.user
  }

  /** Read the signed-in dashboard account; null asks the caller to sign in again. */
  async function huoshenMe() {
    if (huoshenState.token === null || Date.now() >= huoshenState.tokenExpiresAt) return null
    const response = await fetch(huoshenBaseUrl + '/api/v1/auth/me', {
      headers: { authorization: 'Bearer ' + huoshenState.token, accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (response.status === 401 || response.status === 403) {
      huoshenState.token = null
      return null
    }
    let body = null
    try {
      body = await response.json()
    } catch {
      body = null
    }
    if (!response.ok || body === null || body.code !== 0 || body.data === null || typeof body.data !== 'object') {
      throw new Error('余额接口返回 HTTP ' + response.status)
    }
    return body.data
  }

  async function readHuoshenBalance() {
    const email = await credentialValue(huoshenEmailEnv, huoshenEmailConfig)
    const password = await credentialValue(huoshenPasswordEnv, huoshenPasswordConfig)
    if (email === null || password === null) {
      huoshenState.balance = null
      huoshenState.error = '尚未配置火神AI 仪表盘账号（凭据 ' + huoshenEmailEnv + ' / ' + huoshenPasswordEnv + '）'
      huoshenState.fetchedAt = Date.now()
      huoshenState.exhausted = true
      return
    }
    try {
      let user = await huoshenMe()
      if (user === null) user = await huoshenLogin(email, password)
      if (user === null || typeof user !== 'object') throw new Error('登录响应缺少账户信息')
      const balanceValue = Number(user.balance)
      if (!Number.isFinite(balanceValue)) throw new Error('账户信息缺少余额字段')
      const frozenValue = Number(user.frozen_balance ?? 0)
      huoshenState.balance = {
        isAvailable: true,
        infos: [{
          currency: 'USD',
          totalBalance: String(balanceValue),
          grantedBalance: '',
          toppedUpBalance: '',
        }],
        frozenBalance: String(Number.isFinite(frozenValue) ? frozenValue : 0),
        provider: 'huoshen',
      }
      huoshenState.error = null
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      huoshenState.error = '火神AI 余额读取失败：' + reason
    } finally {
      huoshenState.fetchedAt = Date.now()
      huoshenState.exhausted = true
    }
  }

  async function ensureHuoshenBalance(force) {
    if (force !== true && huoshenState.exhausted === true && Date.now() - huoshenState.fetchedAt < refreshSeconds * 1000) {
      return
    }
    if (huoshenState.inflight !== null) {
      await huoshenState.inflight
      return
    }
    huoshenState.inflight = readHuoshenBalance().finally(() => { huoshenState.inflight = null })
    await huoshenState.inflight
  }

  /** Refresh whichever provider the session is currently pinned to. */
  async function ensureBalanceForSession(session, force) {
    if (session !== null && isHuoshenProvider(session.provider)) await ensureHuoshenBalance(force)
    else await ensureBalance(force)
  }

  async function statusPayload(sessionId) {
    const session = await sessionModel(sessionId)
    await ensureBalanceForSession(session, false)
    const balanceProvider = session !== null && isHuoshenProvider(session.provider) ? 'huoshen' : 'deepseek'
    const shown = balanceProvider === 'huoshen' ? huoshenState : state
    const fromAccount = balanceProvider === 'deepseek' && shown.source === 'account'
    const accountPresent = ctx.get('deepseekAccount') !== undefined
    // While the account answers, the key row describes that source: nothing to
    // store, nothing to replace, nothing to clear.
    const key = balanceProvider === 'huoshen'
      ? { configured: true, source: 'huoshen', writable: false, storeAvailable: false }
      : fromAccount
        ? { configured: true, source: 'account', writable: false, storeAvailable: false }
        : await keyState()
    const now = Date.now()
    const stale = shown.balance !== null && now - shown.fetchedAt > refreshSeconds * 2000
    const currency = config.currency === 'USD' ? 'USD' : 'CNY'
    const period = periodAt(now, holidayLookup)
    return {
      ok: true,
      settings: {
        apiKeyEnv,
        refreshSeconds,
        timezone: 'Asia/Shanghai',
        currency,
        holidays,
        balanceSource: balanceProvider === 'huoshen' ? 'huoshen' : state.source,
        balanceProvider,
        accountPresent,
        dataYear: DATA_YEAR,
        dataFresh: dataFresh(now),
      },
      // The calendar, the prices and the next switch come from `pure.js`, so
      // the Client renders facts instead of recomputing them.
      billing: {
        peak: period === 'peak',
        nextBoundaryAt: nextBoundary(now, holidayLookup),
        prices: priceTable(currency),
      },
      session,
      key,
      balance: shown.balance === null ? null : { ...shown.balance, fetchedAt: shown.fetchedAt, stale },
      balanceProvider,
      error: shown.error,
      storeError: balanceProvider === 'huoshen' ? null : state.storeError,
    }
  }

  // Route guard. Prefer the Host admission layer: `connection.requestRejection`
  // applies Connection's own Host/Origin checks *and* browser credential
  // authentication, which also closes the DNS-rebinding gap that comparing
  // Origin against Host cannot. Returns 401 / 403 / undefined.
  function rejectionStatus(request) {
    const connection = ctx.get('connection')
    if (connection !== undefined && connection !== null && typeof connection.requestRejection === 'function') {
      try {
        const rejection = connection.requestRejection({ headers: request.headers })
        return rejection === 401 || rejection === 403 ? rejection : undefined
      } catch {
        return 403
      }
    }
    return trustedByOrigin(request) ? undefined : 403
  }

  // Fallback for Hosts without the admission layer: same-Origin-or-no-Origin.
  // Same-origin GET requests carry no Origin header, so an absent Origin must
  // stay acceptable here.
  function trustedByOrigin(request) {
    const origin = request.headers.origin
    if (origin === undefined) return true
    try {
      return new URL(origin).host === request.headers.host
    } catch {
      return false
    }
  }

  /** `?session=<id>` from the request URL, or undefined when absent. */
  function sessionIdOf(request) {
    try {
      const url = new URL(typeof request.url === 'string' ? request.url : '/', 'http://localhost')
      const value = url.searchParams.get('session')
      return value === null || value === '' ? undefined : value
    } catch {
      return undefined
    }
  }

  function sendJson(response, status, body) {
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
    response.end(JSON.stringify(body))
  }

  async function readJsonBody(request) {
    const chunks = []
    let size = 0
    for await (const chunk of request) {
      size += chunk.length
      if (size > MAX_BODY_BYTES) throw new Error('请求体过大')
      chunks.push(chunk)
    }
    if (size === 0) return {}
    const text = Buffer.concat(chunks).toString('utf8')
    const parsed = JSON.parse(text)
    return parsed !== null && typeof parsed === 'object' ? parsed : {}
  }

  ctx.effect(() => {
    const disposers = [
      webServer.register({
        kind: 'exact',
        path: ROUTE_PREFIX + '/status',
        handler: (request, response) => {
          const rejection = rejectionStatus(request)
          if (rejection !== undefined) {
            return sendJson(response, rejection, { ok: false, error: rejection === 401 ? 'unauthorized' : 'forbidden' })
          }
          if (request.method !== 'GET' && request.method !== 'HEAD') {
            return sendJson(response, 405, { ok: false, error: 'method not allowed' })
          }
          statusPayload(sessionIdOf(request)).then(
            (payload) => sendJson(response, 200, payload),
            (error) => sendJson(response, 500, { ok: false, error: error instanceof Error ? error.message : String(error) }),
          )
        },
      }),
      webServer.register({
        kind: 'exact',
        path: ROUTE_PREFIX + '/refresh',
        handler: (request, response) => {
          const rejection = rejectionStatus(request)
          if (rejection !== undefined) {
            return sendJson(response, rejection, { ok: false, error: rejection === 401 ? 'unauthorized' : 'forbidden' })
          }
          if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'method not allowed' })
          request.resume()
          ;(async () => {
            const sessionId = sessionIdOf(request)
            await ensureBalanceForSession(await sessionModel(sessionId), true)
            return statusPayload(sessionId)
          })().then(
            (payload) => sendJson(response, 200, payload),
            (error) => sendJson(response, 500, { ok: false, error: error instanceof Error ? error.message : String(error) }),
          )
        },
      }),
      webServer.register({
        kind: 'exact',
        path: ROUTE_PREFIX + '/key',
        handler: async (request, response) => {
          const rejection = rejectionStatus(request)
          if (rejection !== undefined) {
            return sendJson(response, rejection, { ok: false, error: rejection === 401 ? 'unauthorized' : 'forbidden' })
          }
          if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'method not allowed' })
          let body
          try {
            body = await readJsonBody(request)
          } catch (error) {
            return sendJson(response, 400, { ok: false, error: '请求体无效：' + (error instanceof Error ? error.message : String(error)) })
          }
          const credentials = credentialsService()
          if (credentials === undefined) {
            return sendJson(response, 409, {
              ok: false,
              error: '此环境没有凭据存储，请改用环境变量 ' + apiKeyEnv,
            })
          }
          try {
            if (body.clear === true) {
              await credentials.unset(apiKeyEnv)
            } else {
              const next = typeof body.apiKey === 'string' ? body.apiKey.trim() : ''
              if (next.length < 8 || next.length > 300 || !/^[\x21-\x7e]+$/.test(next)) {
                return sendJson(response, 400, { ok: false, error: '请填写有效的 DeepSeek API Key（以 sk- 开头的 ASCII 字符串）' })
              }
              await credentials.set(apiKeyEnv, next)
            }
          } catch (error) {
            return sendJson(response, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
          }
          state.fetchedAt = 0
          state.exhausted = false
          state.error = null
          await ensureBalance(true)
          sendJson(response, 200, await statusPayload(sessionIdOf(request)))
        },
      }),
    ]
    return () => { for (const dispose of disposers) dispose() }
  }, 'deepseek-cost-monitor: balance routes')
}

function normalizeBaseUrl(candidate, fallback = DEFAULT_API_BASE) {
  if (typeof candidate !== 'string' || candidate.trim() === '') return fallback
  try {
    const parsed = new URL(candidate.trim())
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return fallback
    return parsed.origin + parsed.pathname.replace(/\/+$/, '')
  } catch {
    return fallback
  }
}

function envName(candidate, fallback) {
  return typeof candidate === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(candidate) ? candidate : fallback
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}
