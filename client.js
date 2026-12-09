/**
 * Client half of the DeepSeek cost monitor.
 *
 * Renders one ambient row under the composer: the current DeepSeek billing
 * period (peak / off-peak) with a live countdown, the current token prices and
 * the DeepSeek open-platform account balance. Clicking it opens the detailed
 * panel with both models, both periods and the API-key controls.
 *
 * The billing period and prices are static facts plus a clock, so they are
 * computed here; the balance comes from the Host half over a local route.
 */
window.__ModuleLoader__.load({
  id: 'dsh-deepseek-cost-monitor',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const useState = React.useState
    const useEffect = React.useEffect
    const useCallback = React.useCallback
    const useMemo = React.useMemo

    const NS = 'dsh-deepseek-cost-monitor'
    const API = '/dsh-deepseek-cost-monitor/api'
    const TZ_OFFSET_MS = 8 * 3600000
    const PEAK_WINDOWS = [[9 * 60, 12 * 60], [14 * 60, 18 * 60]]
    const BEIJING_OFFSET_LABEL = 'UTC+8'

    /** Chinese mainland public holidays: 2026 (国办发明电〔2025〕7号),
     *  2027 (国办发明电〔2026〕10号). The Host half sends the same list. */
    const HOLIDAYS = [
      '2026-01-01', '2026-01-02', '2026-01-03',
      '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
      '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
      '2026-04-04', '2026-04-05', '2026-04-06',
      '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
      '2026-06-19', '2026-06-20', '2026-06-21',
      '2026-09-25', '2026-09-26', '2026-09-27',
      '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05',
      '2026-10-06', '2026-10-07',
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

    /** Per 1M tokens. [off-peak, peak] — off-peak is half of peak. */
    const MODELS = [
      {
        id: 'flash',
        name: 'deepseek-flash',
        note: 'V4.1 Flash',
        CNY: { hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] },
        USD: { hit: [0.003, 0.006], miss: [0.15, 0.3], out: [0.6, 1.2] },
      },
      {
        id: 'pro',
        name: 'deepseek-v4-pro',
        note: 'V4 Pro',
        CNY: { hit: [0.15, 0.3], miss: [4.5, 9], out: [13.5, 27] },
        USD: { hit: [0.022, 0.044], miss: [0.66, 1.32], out: [1.98, 3.96] },
      },
    ]

    const DICT = {
      zh: {
        'period.peak': '高峰时段',
        'period.off': '空闲时段',
        'switch.toPeak': '距高峰',
        'switch.toOff': '距空闲',
        'unit.perMillion': '每百万 tokens',
        'price.hit': '缓存命中',
        'price.miss': '未命中',
        'price.input': '输入',
        'price.out': '输出',
        'time.days': '天',
        'time.hours': '小时',
        'time.minutes': '分',
        'time.seconds': '秒',
        'panel.title': 'DeepSeek API 计费状态',
        'panel.current': '当前',
        'panel.beijingTime': '北京时间',
        'panel.peakRule': '高峰：周一至周五 9:00–12:00、14:00–18:00',
        'balance.title': '账号余额',
        'balance.total': '总余额',
        'balance.granted': '赠送',
        'balance.toppedUp': '充值',
        'balance.updated': '更新于',
        'balance.refresh': '刷新',
        'balance.low': '余额不足',
        'balance.stale': '数据可能已过期',
        'balance.title.unconfigured': '尚未配置 DeepSeek API Key',
        'balance.unavailable': '余额暂不可用',
        'host.connecting': '正在连接插件后台…',
        'key.noStore': '此环境没有凭据存储，无法在面板里保存。请把 {env} 写入 $DSH_HOME/.env，或用环境变量启动。',
        'key.hint': '在 platform.deepseek.com 创建 API Key 后粘贴到这里。密钥保存在本机凭据存储，不写入插件配置；也可以用环境变量 {env} 提供。',
        'key.placeholder': 'sk-...',
        'key.save': '保存',
        'key.change': '更换',
        'key.clear': '清除',
        'key.cancel': '取消',
        'key.configured': '已配置',
        'key.source.store': '本机凭据存储',
        'key.source.env': '环境变量',
        'key.source.config': '插件配置',
        'error.host': '插件后台未就绪，余额暂不可用',
        'footer.source': '价格与时段依据 DeepSeek 官方文档，价格单位：元 / 百万 tokens。',
        'open': '展开计费详情',
        'close': '收起',
        'retry': '重试',
      },
      en: {
        'period.peak': 'Peak',
        'period.off': 'Off-peak',
        'switch.toPeak': 'Peak in',
        'switch.toOff': 'Off-peak in',
        'unit.perMillion': 'per 1M tokens',
        'price.hit': 'cache hit',
        'price.miss': 'cache miss',
        'price.input': 'input',
        'price.out': 'output',
        'time.days': 'd',
        'time.hours': 'h',
        'time.minutes': 'm',
        'time.seconds': 's',
        'panel.title': 'DeepSeek API billing',
        'panel.current': 'now',
        'panel.beijingTime': 'Beijing time',
        'panel.peakRule': 'Peak: Mon–Fri 9:00–12:00 and 14:00–18:00',
        'balance.title': 'Account balance',
        'balance.total': 'Total',
        'balance.granted': 'Granted',
        'balance.toppedUp': 'Topped up',
        'balance.updated': 'Updated',
        'balance.refresh': 'Refresh',
        'balance.low': 'Insufficient balance',
        'balance.stale': 'may be stale',
        'balance.title.unconfigured': 'DeepSeek API key not set',
        'balance.unavailable': 'Balance unavailable',
        'host.connecting': 'Connecting to the plugin host…',
        'key.noStore': 'This environment has no credential store. Put {env} in $DSH_HOME/.env or launch with the environment variable.',
        'key.hint': 'Paste an API key from platform.deepseek.com. It is stored in the local credential store, not in plugin configuration; the {env} environment variable also works.',
        'key.placeholder': 'sk-...',
        'key.save': 'Save',
        'key.change': 'Change',
        'key.clear': 'Clear',
        'key.cancel': 'Cancel',
        'key.configured': 'Configured',
        'key.source.store': 'local credential store',
        'key.source.env': 'environment variable',
        'key.source.config': 'plugin configuration',
        'error.host': 'Plugin host is not ready; balance unavailable',
        'footer.source': 'Prices and periods follow the DeepSeek documentation; amounts are per 1M tokens.',
        'open': 'Show billing details',
        'close': 'Hide',
        'retry': 'Retry',
      },
    }

    const S = {
      wrap: { position: 'relative', display: 'inline-flex', alignItems: 'center', padding: '2px 0', minWidth: 0, maxWidth: '100%' },
      pill: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        flexWrap: 'wrap',
        justifyContent: 'center',
        maxWidth: '100%',
        padding: '2px 10px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 999,
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-secondary)',
        font: 'inherit',
        fontSize: 12,
        lineHeight: '18px',
        cursor: 'pointer',
        textAlign: 'center',
      },
      dot: (peak) => ({
        width: 7,
        height: 7,
        borderRadius: '50%',
        flex: '0 0 auto',
        background: peak ? 'var(--dsw-alias-state-warn-primary)' : 'var(--dsw-alias-state-success-primary)',
      }),
      strong: { color: 'var(--dsw-alias-label-primary)', fontWeight: 600 },
      sep: { opacity: 0.45 },
      chevron: { fontSize: 10, opacity: 0.6, marginLeft: 2 },
      panel: {
        position: 'absolute',
        bottom: 'calc(100% + 8px)',
        left: '50%',
        transform: 'translateX(-50%)',
        width: 'min(560px, 92vw)',
        zIndex: 40,
        padding: '12px 14px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 12,
        background: 'var(--dsw-alias-bg-overlay)',
        color: 'var(--dsw-alias-label-primary)',
        boxShadow: '0 12px 32px rgba(0, 0, 0, 0.18)',
        fontSize: 12,
        lineHeight: '18px',
        maxHeight: 'min(58vh, 420px)',
        overflowY: 'auto',
        textAlign: 'left',
      },
      head: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginBottom: 8 },
      title: { fontSize: 13, fontWeight: 600 },
      muted: { color: 'var(--dsw-alias-label-secondary)' },
      badge: (peak) => ({
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        padding: '1px 8px',
        borderRadius: 999,
        fontSize: 11,
        color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-border-l1)',
      }),
      block: { marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--dsw-alias-border-l1)' },
      blockTitle: { fontSize: 11, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--dsw-alias-label-secondary)', marginBottom: 6 },
      modelBlock: { padding: '5px 0 3px' },
      modelHead: { display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 3 },
      periodRow: {
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6,
        width: '100%', padding: '1px 6px', borderRadius: 6,
      },
      periodRowActive: {
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6,
        width: '100%', padding: '1px 6px', borderRadius: 6,
        background: 'var(--dsw-alias-bg-layer-2)',
      },
      periodLabel: { color: 'var(--dsw-alias-label-secondary)', minWidth: 62 },
      periodLabelActive: { color: 'var(--dsw-alias-label-primary)', fontWeight: 600, minWidth: 62 },
      modelName: { fontWeight: 600, minWidth: 132 },
      priceLine: { display: 'flex', flexWrap: 'wrap', gap: 12 },
      priceValue: { color: 'var(--dsw-alias-label-primary)' },
      priceValueMuted: { color: 'var(--dsw-alias-label-secondary)' },
      balanceRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 10 },
      amount: { fontSize: 20, fontWeight: 600, letterSpacing: '-0.01em' },
      button: {
        font: 'inherit',
        fontSize: 12,
        lineHeight: '20px',
        padding: '1px 9px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 6,
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        cursor: 'pointer',
      },
      primary: { borderColor: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-brand-primary)' },
      input: {
        font: 'inherit',
        fontSize: 12,
        lineHeight: '20px',
        padding: '2px 8px',
        minWidth: 200,
        flex: '1 1 220px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 6,
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
        outline: 'none',
      },
      error: { color: 'var(--dsw-alias-state-error-primary)', marginTop: 4 },
      footer: { marginTop: 8, fontSize: 11, color: 'var(--dsw-alias-label-secondary)' },
      row: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 6 },
    }

    function shanghai(nowMs) {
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

    function dateKey(parts) {
      return parts.year + '-' + pad2(parts.month) + '-' + pad2(parts.day)
    }

    function pad2(value) {
      return value < 10 ? '0' + value : String(value)
    }

    function periodAt(nowMs, holidays) {
      const parts = shanghai(nowMs)
      if (holidays.has(dateKey(parts))) return 'off'
      if (parts.weekday === 0 || parts.weekday === 6) return 'off'
      for (const window of PEAK_WINDOWS) {
        if (parts.minutes >= window[0] && parts.minutes < window[1]) return 'peak'
      }
      return 'off'
    }

    function nextBoundary(nowMs, holidays) {
      const current = periodAt(nowMs, holidays)
      const parts = shanghai(nowMs)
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

    function formatCountdown(ms, t) {
      if (ms === null || !Number.isFinite(ms) || ms < 0) return '—'
      const totalSeconds = Math.floor(ms / 1000)
      const days = Math.floor(totalSeconds / 86400)
      const hours = Math.floor((totalSeconds % 86400) / 3600)
      const minutes = Math.floor((totalSeconds % 3600) / 60)
      const seconds = totalSeconds % 60
      if (days > 0) return days + t('time.days') + hours + t('time.hours')
      if (hours > 0) return hours + t('time.hours') + minutes + t('time.minutes')
      if (minutes > 0) return minutes + t('time.minutes') + seconds + t('time.seconds')
      return seconds + t('time.seconds')
    }

    function formatClock(nowMs, withSeconds) {
      const parts = shanghai(nowMs)
      const hhmm = pad2(Math.floor(parts.minutes / 60)) + ':' + pad2(parts.minutes % 60)
      return withSeconds === true ? hhmm + ':' + pad2(parts.seconds) : hhmm
    }

    function formatAmount(value, currency) {
      const numeric = Number(value)
      if (!Number.isFinite(numeric)) return String(value === '' ? '—' : value)
      const rounded = Number(numeric.toFixed(4))
      return String(rounded)
    }

    function symbolOf(currency) {
      return currency === 'USD' ? '$' : '¥'
    }

    function priceSetOf(model, currency) {
      return currency === 'USD' ? model.USD : model.CNY
    }

    function makeTranslator(ctx) {
      let translate = null
      try {
        if (ctx.locale !== undefined && typeof ctx.locale.register === 'function') {
          ctx.effect(() => {
            try {
              return ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en })
            } catch (error) {
              return () => {}
            }
          }, 'dsh-deepseek-cost-monitor: locale')
        }
        if (ctx.locale !== undefined && typeof ctx.locale.bind === 'function') translate = ctx.locale.bind(NS)
      } catch (error) {
        translate = null
      }
      return function t(key, replacements) {
        const fallback = DICT.zh[key] === undefined ? key : DICT.zh[key]
        let text = fallback
        if (translate !== null) {
          try {
            const value = translate(key)
            if (typeof value === 'string' && value !== key) text = value
          } catch {
            text = fallback
          }
        }
        if (replacements !== undefined) {
          for (const name of Object.keys(replacements)) text = text.split('{' + name + '}').join(replacements[name])
        }
        return text
      }
    }

    function sourceLabel(t, source) {
      if (source === 'env') return t('key.source.env')
      if (source === 'config') return t('key.source.config')
      return t('key.source.store')
    }

    function Monitor(props) {
      const t = props.t
      const [open, setOpen] = useState(false)
      const [status, setStatus] = useState(null)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [draft, setDraft] = useState('')
      const [editing, setEditing] = useState(false)
      const [notice, setNotice] = useState('')
      const [now, setNow] = useState(() => Date.now())

      useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(timer)
      }, [])

      const load = useCallback(async (force) => {
        try {
          const response = await fetch(force === true ? API + '/refresh' : API + '/status', force === true ? { method: 'POST' } : undefined)
          const body = await response.json().catch(() => ({}))
          if (!response.ok || body.ok === false) throw new Error(body.error === undefined ? 'HTTP ' + response.status : body.error)
          setStatus(body)
          setError('')
          return true
        } catch (failure) {
          setError(failure && failure.message ? failure.message : String(failure))
          return false
        }
      }, [])

      useEffect(() => {
        let cancelled = false
        let retry = null
        let attempt = 0
        const attemptLoad = async () => {
          if (cancelled) return
          attempt += 1
          const ok = await load(false)
          if (ok || cancelled || attempt >= 5) return
          retry = setTimeout(attemptLoad, 1000 * Math.pow(2, attempt - 1))
        }
        attemptLoad()
        const poll = setInterval(() => load(false), 30000)
        return () => {
          cancelled = true
          clearInterval(poll)
          if (retry !== null) clearTimeout(retry)
        }
      }, [load])

      useEffect(() => {
        if (!open) return undefined
        const onKeyDown = (event) => { if (event.key === 'Escape') setOpen(false) }
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
      }, [open])

      const holidaySet = useMemo(() => {
        const set = new Set(HOLIDAYS)
        const extra = status !== null && status.settings !== undefined && Array.isArray(status.settings.holidays) ? status.settings.holidays : []
        for (const day of extra) if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) set.add(day)
        return set
      }, [status])

      const currency = status !== null && status.settings !== undefined && status.settings.currency === 'USD' ? 'USD' : 'CNY'
      const symbol = symbolOf(currency)
      const period = periodAt(now, holidaySet)
      const isPeak = period === 'peak'
      const next = nextBoundary(now, holidaySet)
      const remaining = next === null ? null : next - now
      const flash = priceSetOf(MODELS[0], currency)
      const slot = isPeak ? 1 : 0
      const hostReady = status !== null
      const key = hostReady && status.key !== undefined ? status.key : { configured: false, source: null, writable: false, storeAvailable: undefined }
      const balance = hostReady ? status.balance : null
      const info = balance !== null && Array.isArray(balance.infos) && balance.infos.length > 0 ? balance.infos[0] : null
      const balanceSymbol = info === null ? symbol : symbolOf(info.currency)
      const balanceError = hostReady && typeof status.error === 'string' ? status.error : ''
      const storeError = hostReady && typeof status.storeError === 'string' ? status.storeError : ''
      const storeAvailable = !hostReady || key.storeAvailable !== false
      const unconfigured = hostReady && key.configured !== true
      const showEditor = editing || (unconfigured && storeAvailable)

      async function submitKey(clear) {
        setBusy(true)
        setNotice('')
        try {
          const response = await fetch(API + '/key', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(clear === true ? { clear: true } : { apiKey: draft }),
          })
          const body = await response.json().catch(() => ({}))
          if (!response.ok || body.ok === false) throw new Error(body.error === undefined ? 'HTTP ' + response.status : body.error)
          setStatus(body)
          setError('')
          setDraft('')
          setEditing(false)
        } catch (failure) {
          setNotice(failure && failure.message ? failure.message : String(failure))
        } finally {
          setBusy(false)
        }
      }

      async function refresh() {
        setBusy(true)
        try {
          await load(true)
        } finally {
          setBusy(false)
        }
      }

      const pillText = [
        h('span', { key: 'state', style: S.strong }, isPeak ? t('period.peak') : t('period.off')),
        h('span', { key: 'switch', style: { whiteSpace: 'nowrap' } },
          (isPeak ? t('switch.toOff') : t('switch.toPeak')) + ' ' + formatCountdown(remaining, t)),
        h('span', { key: 'price', style: { whiteSpace: 'nowrap' } },
          'Flash ' + t('price.input') + ' ' + symbol + formatAmount(flash.miss[slot], currency) +
          ' · ' + t('price.out') + ' ' + symbol + formatAmount(flash.out[slot], currency)),
        h('span', { key: 'balance', style: { whiteSpace: 'nowrap' } },
          t('balance.title') + ' ' + (info === null ? '—' : balanceSymbol + formatAmount(info.totalBalance, info.currency))),
      ]

      return h('div', { style: S.wrap },
        open ? h('div', { style: S.panel, role: 'dialog', 'aria-label': t('panel.title') },
          h('div', { style: S.head },
            h('div', { style: S.title }, t('panel.title')),
            h('div', { style: S.muted }, t('panel.beijingTime') + ' ' + formatClock(now, true) + ' · ' + BEIJING_OFFSET_LABEL),
          ),
          h('div', { style: S.row },
            h('span', { style: S.badge(isPeak) }, h('span', { style: S.dot(isPeak) }), isPeak ? t('period.peak') : t('period.off')),
            h('span', { style: { ...S.muted, whiteSpace: 'nowrap' } },
              (isPeak ? t('switch.toOff') : t('switch.toPeak')) + ' ' + formatCountdown(remaining, t)),
            h('span', { style: { ...S.muted, whiteSpace: 'nowrap' } }, t('panel.peakRule')),
          ),
          h('div', { style: S.block },
            h('div', { style: S.blockTitle },
              t('unit.perMillion') + ' · ' + t('panel.current') + ' ' + (isPeak ? t('period.peak') : t('period.off'))),
            MODELS.map((model) => {
              const prices = priceSetOf(model, currency)
              const renderPeriod = (peak) => {
                const active = peak === isPeak
                const index = peak ? 1 : 0
                const valueStyle = active ? S.priceValue : S.priceValueMuted
                return h('div', { key: peak ? 'peak' : 'off', style: active ? S.periodRowActive : S.periodRow },
                  h('span', { style: active ? S.periodLabelActive : S.periodLabel }, peak ? t('period.peak') : t('period.off')),
                  h('span', { style: S.priceLine },
                    h('span', { style: valueStyle }, t('price.hit') + ' ' + symbol + formatAmount(prices.hit[index], currency)),
                    h('span', { style: valueStyle }, t('price.miss') + ' ' + symbol + formatAmount(prices.miss[index], currency)),
                    h('span', { style: valueStyle }, t('price.out') + ' ' + symbol + formatAmount(prices.out[index], currency)),
                  ),
                )
              }
              return h('div', { key: model.id, style: S.modelBlock },
                h('div', { style: S.modelHead },
                  h('span', { style: S.modelName }, model.name),
                  h('span', { style: S.muted }, model.note === undefined ? '' : model.note),
                ),
                renderPeriod(false),
                renderPeriod(true),
              )
            }),
          ),
          h('div', { style: S.block },
            h('div', { style: S.blockTitle }, t('balance.title')),
            info === null
              ? h('div', { style: balanceError === '' ? S.muted : S.error },
                !hostReady
                  ? t('host.connecting')
                  : balanceError !== ''
                    ? balanceError
                    : unconfigured
                      ? t('balance.title.unconfigured')
                      : t('balance.unavailable'))
              : h('div', { style: S.balanceRow },
                h('span', { style: S.amount }, balanceSymbol + formatAmount(info.totalBalance, info.currency)),
                h('span', { style: S.muted }, t('balance.granted') + ' ' + balanceSymbol + formatAmount(info.grantedBalance, info.currency)),
                h('span', { style: S.muted }, t('balance.toppedUp') + ' ' + balanceSymbol + formatAmount(info.toppedUpBalance, info.currency)),
                balance !== null && balance.isAvailable === false
                  ? h('span', { style: { color: 'var(--dsw-alias-state-warn-primary)' } }, t('balance.low'))
                  : null,
                balance !== null && balance.stale === true
                  ? h('span', { style: S.muted }, t('balance.stale'))
                  : null,
              ),
            info !== null && balanceError !== ''
              ? h('div', { style: S.error }, balanceError)
              : null,
            balance !== null && balance.fetchedAt > 0
              ? h('div', { style: { ...S.muted, marginTop: 2 } }, t('balance.updated') + ' ' + formatClock(balance.fetchedAt, false))
              : null,
            h('div', { style: S.row },
              h('button', { type: 'button', style: S.button, onClick: refresh, disabled: busy },
                busy ? '…' : t('balance.refresh')),
              hostReady && key.configured === true && !editing
                ? h('button', { type: 'button', style: S.button, onClick: () => { setEditing(true); setNotice('') } }, t('key.change'))
                : null,
            ),
            error === ''
              ? null
              : h('div', { style: S.error }, t('error.host') + '：' + error),
          ),
          h('div', { style: S.block },
            h('div', { style: S.blockTitle },
              t('key.configured') + (key.configured === true ? ' · ' + sourceLabel(t, key.source) : '')),
            !hostReady
              ? h('div', { style: S.muted }, t('host.connecting'))
              : null,
            showEditor
              ? h('div', null,
                h('div', { style: S.muted }, t('key.hint', { env: (status !== null && status.settings !== undefined && status.settings.apiKeyEnv) || 'DEEPSEEK_API_KEY' })),
                h('div', { style: S.row },
                  h('input', {
                    style: S.input,
                    type: 'password',
                    autoComplete: 'off',
                    spellCheck: false,
                    placeholder: t('key.placeholder'),
                    value: draft,
                    onChange: (event) => setDraft(event.target.value),
                    onKeyDown: (event) => { if (event.key === 'Enter' && !busy) submitKey(false) },
                  }),
                  h('button', {
                    type: 'button',
                    style: { ...S.button, ...S.primary },
                    disabled: busy || draft.trim() === '',
                    onClick: () => submitKey(false),
                  }, t('key.save')),
                  key.configured === true
                    ? h('button', { type: 'button', style: S.button, onClick: () => { setEditing(false); setDraft(''); setNotice('') } }, t('key.cancel'))
                    : null,
                ),
              )
              : null,
            hostReady && unconfigured && !storeAvailable
              ? h('div', { style: S.muted }, t('key.noStore', {
                env: (status !== null && status.settings !== undefined && status.settings.apiKeyEnv) || 'DEEPSEEK_API_KEY',
              }))
              : null,
            hostReady && key.configured === true
              ? h('div', { style: S.row },
                h('button', { type: 'button', style: S.button, disabled: busy, onClick: () => submitKey(true) }, t('key.clear')),
              )
              : null,
            storeError === '' ? null : h('div', { style: S.error }, storeError),
            notice === '' ? null : h('div', { style: S.error }, notice),
          ),
          h('div', { style: S.footer }, t('footer.source')),
        ) : null,
        h('button', {
          type: 'button',
          style: S.pill,
          onClick: () => setOpen(!open),
          'aria-expanded': open,
          title: open ? t('close') : t('open'),
        },
          h('span', { style: S.dot(isPeak) }),
          pillText,
          h('span', { style: S.chevron }, open ? '▾' : '▴'),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const t = makeTranslator(ctx)
        const Entry = () => h(Monitor, { t })
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'dsh-deepseek-cost-monitor',
          order: 3,
        }, Entry))
      },
    }
  },
})
