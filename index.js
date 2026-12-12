/**
 * Host half of the DeepSeek cost monitor.
 *
 * Serves the Client half over two local HTTP routes:
 *   GET  /deepseek-cost-monitor/api/status   current DeepSeek balance + key status
 *   POST /deepseek-cost-monitor/api/refresh  force one balance read
 *   POST /deepseek-cost-monitor/api/key      store or remove the DeepSeek API key
 *
 * The billing period and token prices are static facts plus a clock, so the
 * Client computes them locally; only the account balance needs this Host half.
 */

const DEFAULT_API_ENV = 'DEEPSEEK_API_KEY'
const DEFAULT_API_BASE = 'https://api.deepseek.com'
const DEFAULT_REFRESH_SECONDS = 300
const ROUTE_PREFIX = '/deepseek-cost-monitor/api'
const MAX_BODY_BYTES = 4096
const REQUEST_TIMEOUT_MS = 15000

/** Chinese mainland public holidays (off-peak all day for DeepSeek billing).
 *  2026: 国办发明电〔2025〕7号 — 2027: 国办发明电〔2026〕10号. */
const PUBLIC_HOLIDAYS = [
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
  const state = { balance: null, fetchedAt: 0, error: null, inflight: null, exhausted: false, storeError: null }

  const holidaySet = new Set(PUBLIC_HOLIDAYS)
  for (const day of extraHolidays) {
    if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) holidaySet.add(day)
  }
  const holidays = Array.from(holidaySet).sort()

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

  async function readBalance() {
    const key = await keyValue()
    if (key === null) {
      state.balance = null
      state.error = null
      state.fetchedAt = Date.now()
      state.exhausted = false
      return
    }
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

  async function statusPayload() {
    await ensureBalance(false)
    const key = await keyState()
    const stale = state.balance !== null && Date.now() - state.fetchedAt > refreshSeconds * 2000
    return {
      ok: true,
      settings: {
        apiKeyEnv,
        refreshSeconds,
        timezone: 'Asia/Shanghai',
        currency: config.currency === 'USD' ? 'USD' : 'CNY',
        holidays,
      },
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
          statusPayload().then(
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
            () => statusPayload().then((payload) => sendJson(response, 200, payload)),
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
          sendJson(response, 200, await statusPayload())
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
