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
  nextBoundary,
  periodAt,
  priceTable,
  sumWallets,
} from './pure.js'

const DEFAULT_API_ENV = 'DEEPSEEK_API_KEY'
const DEFAULT_API_BASE = 'https://api.deepseek.com'
const DEFAULT_REFRESH_SECONDS = 300
const ROUTE_PREFIX = '/dsh-deepseek-cost-monitor/api'
const MAX_BODY_BYTES = 4096
const REQUEST_TIMEOUT_MS = 15000
/** Provider ids that bill the DeepSeek open-platform balance. */
const BILLED_PROVIDER = /^deepseek-/
const PROVIDER_LABELS = {
  'deepseek-account': 'DeepSeek 账号',
  'deepseek-official': 'DeepSeek API Key',
}

export const inject = ['webServer']

export function apply(ctx, rawConfig = {}) {
  const config = rawConfig !== null && typeof rawConfig === 'object' ? rawConfig : {}
  const apiKeyEnv = typeof config.apiKeyEnv === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(config.apiKeyEnv)
    ? config.apiKeyEnv
    : DEFAULT_API_ENV
  const apiBaseUrl = normalizeBaseUrl(config.apiBaseUrl)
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
      label: PROVIDER_LABELS[provider] ?? provider,
      billable: BILLED_PROVIDER.test(provider),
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

  async function statusPayload(sessionId) {
    await ensureBalance(false)
    const fromAccount = state.source === 'account'
    const accountPresent = ctx.get('deepseekAccount') !== undefined
    // While the account answers, the key row describes that source: nothing to
    // store, nothing to replace, nothing to clear.
    const key = fromAccount
      ? { configured: true, source: 'account', writable: false, storeAvailable: false }
      : await keyState()
    const now = Date.now()
    const stale = state.balance !== null && now - state.fetchedAt > refreshSeconds * 2000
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
        balanceSource: state.source,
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
      session: await sessionModel(sessionId),
      key,
      balance: state.balance === null ? null : { ...state.balance, fetchedAt: state.fetchedAt, stale },
      error: state.error,
      storeError: state.storeError,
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
          ensureBalance(true).then(
            () => statusPayload(sessionIdOf(request)).then((payload) => sendJson(response, 200, payload)),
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

function normalizeBaseUrl(candidate) {
  const fallback = DEFAULT_API_BASE
  if (typeof candidate !== 'string' || candidate.trim() === '') return fallback
  try {
    const parsed = new URL(candidate.trim())
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return fallback
    return parsed.origin + parsed.pathname.replace(/\/+$/, '')
  } catch {
    return fallback
  }
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}
