/**
 * Client half of the DeepSeek cost monitor.
 *
 * Renders one ambient row under the composer: the current DeepSeek billing
 * period (peak / off-peak) with a live countdown, the current token prices and
 * the DeepSeek open-platform account balance. Clicking it opens the detailed
 * panel with both models, both periods, the model this session is pinned to and
 * the API-key fallback controls.
 *
 * The calendar, the prices and the next switch come from the Host half, which
 * computes them in `pure.js`; this half only ticks the countdown and renders.
 */
window.__ModuleLoader__.load({
  id: 'dsh-deepseek-cost-monitor',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const useState = React.useState
    const useEffect = React.useEffect
    const useCallback = React.useCallback
    const useRef = React.useRef

    const NS = 'dsh-deepseek-cost-monitor'
    const API = '/dsh-deepseek-cost-monitor/api'
    const TZ_OFFSET_MS = 8 * 3600000
    const BEIJING_OFFSET_LABEL = 'UTC+8'

    // The holiday calendar, the price table and the peak windows live in the
    // Host half (`pure.js`); this half only renders what `/status` returns.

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
        'balance.granted': '赠送',
        'balance.toppedUp': '充值',
        'balance.updated': '更新于',
        'balance.refresh': '刷新',
        'balance.low': '余额不足',
        'balance.stale': '数据可能已过期',
        'balance.title.unconfigured': '尚未配置 DeepSeek API Key',
        'balance.accountUnavailable': '已登录账号，但余额读取失败',
        'balance.unavailable': '余额暂不可用',
        'balance.frozen': '冻结',
        'huoshen.name': '火神AI',
        'panel.title.huoshen': '火神AI 余额',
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
        'key.source.account': 'DSH 登录账号',
        'key.account.hint': '余额来自 DSH 已登录的 DeepSeek 账号，不需要 API Key。',
        'error.host': '插件后台未就绪，余额暂不可用',
        'footer.source': '价格与时段依据 DeepSeek 官方文档，价格单位：元 / 百万 tokens。',
        'footer.huoshen': '火神AI 余额来自其仪表盘账户，凭据保存在本机凭据存储。',
        'open': '展开计费详情',
        'close': '收起',
        'session.label': '当前会话',
        'session.recent': '最近会话',
        'session.unknown': '未知模型',
        'session.noId': '未取得会话 id',
        'session.noCache': '读取会话缓存失败',
        'session.billed': '计入 DeepSeek 余额',
        'session.free': '不扣 DeepSeek 余额',
        'session.hsBilled': '计入火神AI余额',
        'session.billedHint': '这个会话的每次调用都会扣 DeepSeek 余额；切到第三方模型可停止计费。',
        'data.stale': '价格与节假日表只覆盖到 {year} 年，请更新插件',
        'skeleton.loading': '正在读取…',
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
        'balance.granted': 'Granted',
        'balance.toppedUp': 'Topped up',
        'balance.updated': 'Updated',
        'balance.refresh': 'Refresh',
        'balance.low': 'Insufficient balance',
        'balance.stale': 'may be stale',
        'balance.title.unconfigured': 'DeepSeek API key not set',
        'balance.accountUnavailable': 'Signed in, but the balance read failed',
        'balance.unavailable': 'Balance unavailable',
        'balance.frozen': 'Frozen',
        'huoshen.name': 'Huoshen AI',
        'panel.title.huoshen': 'Huoshen AI balance',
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
        'key.source.account': 'DSH signed-in account',
        'key.account.hint': 'Balance comes from the DeepSeek account signed in to DSH; no API key is needed.',
        'error.host': 'Plugin host is not ready; balance unavailable',
        'footer.source': 'Prices and periods follow the DeepSeek documentation; amounts are per 1M tokens.',
        'footer.huoshen': 'Huoshen AI balance is read from its dashboard account; credentials stay in the local credential store.',
        'open': 'Show billing details',
        'close': 'Hide',
        'session.label': 'This session',
        'session.recent': 'Most recent session',
        'session.unknown': 'unknown model',
        'session.noId': 'no session id available',
        'session.noCache': 'session cache unreadable',
        'session.billed': 'bills the DeepSeek balance',
        'session.free': 'does not bill the DeepSeek balance',
        'session.hsBilled': 'bills the Huoshen AI balance',
        'session.billedHint': 'Every call in this session charges the DeepSeek balance; switch to a third-party model to stop it.',
        'data.stale': 'Prices and holidays only cover through {year}; update the plugin',
        'skeleton.loading': 'Loading…',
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
        padding: '14px 16px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 12,
        background: 'var(--dsw-alias-bg-overlay)',
        color: 'var(--dsw-alias-label-primary)',
        boxShadow: 'var(--dsw-shadow-lv3, 0 12px 32px rgba(0, 0, 0, 0.14))',
        fontSize: 12,
        lineHeight: '18px',
        maxHeight: 'min(62vh, 460px)',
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
      block: { marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--dsw-alias-border-l1)' },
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
      skeletonBox: { display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 6 },
      skeletonBar: {
        height: 10,
        borderRadius: 4,
        background: 'var(--dsw-alias-bg-layer-2)',
        opacity: 0.7,
      },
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

    function pad2(value) {
      return value < 10 ? '0' + value : String(value)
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

    /** Money amounts always show exactly two decimals; prices keep formatAmount. */
    function formatMoney(value) {
      if (value === '' || value === null || value === undefined) return '—'
      const numeric = Number(value)
      if (!Number.isFinite(numeric)) return String(value)
      return numeric.toFixed(2)
    }

    function symbolOf(currency) {
      return currency === 'USD' ? '$' : '¥'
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
          }, 'deepseek-cost-monitor: locale')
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
      if (source === 'account') return t('key.source.account')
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
      const rootRef = useRef(null)
      const panelRef = useRef(null)
      const pillRef = useRef(null)
      const wasOpen = useRef(false)
      const flippedBoundary = useRef(0)

      useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(timer)
      }, [])

      const sessionId = typeof props.sessionId === 'string' && props.sessionId !== ''
        ? props.sessionId
        : typeof props.injectedSessionId === 'string' ? props.injectedSessionId : ''
      const withSession = useCallback((path) => {
        return sessionId === '' ? path : path + '?session=' + encodeURIComponent(sessionId)
      }, [sessionId])

      const load = useCallback(async (force) => {
        try {
          const response = await fetch(
            force === true ? withSession(API + '/refresh') : withSession(API + '/status'),
            force === true ? { method: 'POST' } : undefined,
          )
          const body = await response.json().catch(() => ({}))
          if (!response.ok || body.ok === false) throw new Error(body.error === undefined ? 'HTTP ' + response.status : body.error)
          setStatus(body)
          setError('')
          return true
        } catch (failure) {
          setError(failure && failure.message ? failure.message : String(failure))
          return false
        }
      }, [withSession])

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

      // A press anywhere outside the widget closes the panel; the pill lives
      // inside the same root, so clicking it keeps its own toggle behaviour.
      useEffect(() => {
        if (!open) return undefined
        const onPointerDown = (event) => {
          const root = rootRef.current
          if (root === null || root === undefined) return
          if (typeof root.contains === 'function' && root.contains(event.target)) return
          setOpen(false)
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        return () => document.removeEventListener('pointerdown', onPointerDown, true)
      }, [open])

      // Move focus into the panel when it opens and hand it back to the pill
      // when it closes, so keyboard users never lose their place.
      useEffect(() => {
        if (open) {
          wasOpen.current = true
          const node = panelRef.current
          if (node !== null && node !== undefined && typeof node.focus === 'function') node.focus()
          return
        }
        if (!wasOpen.current) return
        wasOpen.current = false
        const node = pillRef.current
        if (node !== null && node !== undefined && typeof node.focus === 'function') node.focus()
      }, [open])

      const hostReady = status !== null
      const currency = status !== null && status.settings !== undefined && status.settings.currency === 'USD' ? 'USD' : 'CNY'
      const symbol = symbolOf(currency)
      const billing = hostReady && status.billing !== undefined && status.billing !== null ? status.billing : null
      const isPeak = billing !== null && billing.peak === true
      const nextAt = billing === null || !Number.isFinite(billing.nextBoundaryAt) ? null : billing.nextBoundaryAt
      const remaining = nextAt === null ? null : Math.max(0, nextAt - now)
      const priceRows = billing !== null && Array.isArray(billing.prices) ? billing.prices : []
      const flash = priceRows.find((row) => row.id === 'flash') ?? priceRows[0] ?? { miss: [0, 0], out: [0, 0] }
      const slot = isPeak ? 1 : 0
      const session = hostReady && status.session !== undefined && status.session !== null ? status.session : null
      const dataFresh = hostReady && status.settings !== undefined && status.settings.dataFresh === false
      const dataYear = hostReady && status.settings !== undefined ? status.settings.dataYear : null
      const key = hostReady && status.key !== undefined ? status.key : { configured: false, source: null, writable: false, storeAvailable: undefined }
      const balance = hostReady ? status.balance : null
      const info = balance !== null && Array.isArray(balance.infos) && balance.infos.length > 0 ? balance.infos[0] : null
      const balanceSymbol = info === null ? symbol : symbolOf(info.currency)
      const balanceError = hostReady && typeof status.error === 'string' ? status.error : ''
      const isHuoshen = hostReady && status.balanceProvider === 'huoshen'
      const accountPresent = hostReady && status.settings !== undefined && status.settings.accountPresent === true
      const storeError = hostReady && typeof status.storeError === 'string' ? status.storeError : ''
      const storeAvailable = !hostReady || key.storeAvailable !== false
      const unconfigured = hostReady && key.configured !== true
      const showEditor = editing || (unconfigured && storeAvailable)

      // The Host owns the calendar; once the countdown reaches the switch, ask
      // it once more so the peak flag and prices follow the real period.
      useEffect(() => {
        if (nextAt === null) return
        if (now < nextAt) return
        if (flippedBoundary.current === nextAt) return
        flippedBoundary.current = nextAt
        load(false)
      }, [now, nextAt, load])

      // Tab closes the panel instead of walking through it; the close effect
      // below hands focus back to the pill.
      function onPanelKeyDown(event) {
        if (event.key !== 'Tab') return
        event.preventDefault()
        setOpen(false)
      }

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

      const balanceText = info === null ? '—' : balanceSymbol + formatMoney(info.totalBalance)
      const pillText = isHuoshen
        ? [
            h('span', { key: 'state', style: S.strong }, t('huoshen.name')),
            h('span', { key: 'balance', style: { whiteSpace: 'nowrap' } },
              t('balance.title') + ' ' + balanceText),
          ]
        : [
            h('span', { key: 'state', style: S.strong }, isPeak ? t('period.peak') : t('period.off')),
            h('span', { key: 'switch', style: { whiteSpace: 'nowrap' } },
              (isPeak ? t('switch.toOff') : t('switch.toPeak')) + ' ' + formatCountdown(remaining, t)),
            h('span', { key: 'price', style: { whiteSpace: 'nowrap' } },
              'Flash ' + t('price.input') + ' ' + symbol + formatAmount(flash.miss[slot], currency) +
              ' · ' + t('price.out') + ' ' + symbol + formatAmount(flash.out[slot], currency)),
            h('span', { key: 'balance', style: { whiteSpace: 'nowrap' } },
              t('balance.title') + ' ' + balanceText),
          ]

      return h('div', { style: S.wrap, ref: rootRef },
        open ? h('div', {
          style: S.panel,
          role: 'dialog',
          'aria-label': isHuoshen ? t('panel.title.huoshen') : t('panel.title'),
          ref: panelRef,
          tabIndex: -1,
          onKeyDown: onPanelKeyDown,
        },
          h('div', { style: S.head },
            h('div', { style: S.title }, isHuoshen ? t('panel.title.huoshen') : t('panel.title')),
            h('div', { style: S.muted }, t('panel.beijingTime') + ' ' + formatClock(now, true) + ' · ' + BEIJING_OFFSET_LABEL),
          ),
          hostReady ? null : h('div', { style: S.skeletonBox },
            h('div', { style: S.skeletonBar }),
            h('div', { style: S.skeletonBar }),
            h('div', { style: S.skeletonBar }),
            h('div', { style: S.muted }, t('skeleton.loading')),
          ),
          isHuoshen ? null : h('div', { style: S.row },
            h('span', { style: S.badge(isPeak) }, h('span', { style: S.dot(isPeak) }), isPeak ? t('period.peak') : t('period.off')),
            h('span', { style: { ...S.muted, whiteSpace: 'nowrap' } },
              (isPeak ? t('switch.toOff') : t('switch.toPeak')) + ' ' + formatCountdown(remaining, t)),
            h('span', { style: { ...S.muted, whiteSpace: 'nowrap' } }, t('panel.peakRule')),
          ),
          h('div', { style: S.block },
            h('div', { style: S.blockTitle }, session !== null && session.guessed === true ? t('session.recent') : t('session.label')),
            session === null
              ? h('div', { style: S.muted },
                t('session.unknown') + ' · ' + (sessionId === '' ? t('session.noId') : t('session.noCache')))
              : h('div', { style: S.row },
                h('span', { style: S.strong }, session.label + ' · ' + session.model),
                h('span', { style: { color: session.billable || isHuoshen ? 'var(--dsw-alias-state-warn-primary)' : 'var(--dsw-alias-label-secondary)' } },
                  session.billable ? t('session.billed') : isHuoshen ? t('session.hsBilled') : t('session.free')),
              ),
            session !== null && session.billable
              ? h('div', { style: { ...S.muted, marginTop: 2 } }, t('session.billedHint'))
              : null,
          ),
          isHuoshen ? null : h('div', { style: S.block },
            h('div', { style: S.blockTitle },
              t('unit.perMillion') + ' · ' + t('panel.current') + ' ' + (isPeak ? t('period.peak') : t('period.off'))),
            priceRows.map((model) => {
              const renderPeriod = (peak) => {
                const active = peak === isPeak
                const index = peak ? 1 : 0
                const valueStyle = active ? S.priceValue : S.priceValueMuted
                return h('div', { key: peak ? 'peak' : 'off', style: active ? S.periodRowActive : S.periodRow },
                  h('span', { style: active ? S.periodLabelActive : S.periodLabel }, peak ? t('period.peak') : t('period.off')),
                  h('span', { style: S.priceLine },
                    h('span', { style: valueStyle }, t('price.hit') + ' ' + symbol + formatAmount(model.hit[index], currency)),
                    h('span', { style: valueStyle }, t('price.miss') + ' ' + symbol + formatAmount(model.miss[index], currency)),
                    h('span', { style: valueStyle }, t('price.out') + ' ' + symbol + formatAmount(model.out[index], currency)),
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
            h('div', { style: S.blockTitle }, isHuoshen ? t('huoshen.name') + ' ' + t('balance.title') : t('balance.title')),
            info === null
              ? h('div', { style: balanceError === '' ? S.muted : S.error },
                !hostReady
                  ? t('host.connecting')
                  : balanceError !== ''
                    ? balanceError
                    : isHuoshen
                      ? t('balance.unavailable')
                      : accountPresent && unconfigured
                        ? t('balance.accountUnavailable')
                        : unconfigured
                          ? t('balance.title.unconfigured')
                          : t('balance.unavailable'))
              : h('div', { style: S.balanceRow },
                h('span', { style: S.amount }, balanceSymbol + formatMoney(info.totalBalance)),
                isHuoshen
                  ? (balance !== null && balance.frozenBalance !== undefined
                    ? h('span', { style: S.muted }, t('balance.frozen') + ' ' + balanceSymbol + formatMoney(balance.frozenBalance))
                    : null)
                  : h('span', { style: S.muted }, t('balance.granted') + ' ' + balanceSymbol + formatMoney(info.grantedBalance)),
                isHuoshen
                  ? null
                  : h('span', { style: S.muted }, t('balance.toppedUp') + ' ' + balanceSymbol + formatMoney(info.toppedUpBalance)),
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
              hostReady && key.configured === true && key.writable !== false && !editing
                ? h('button', { type: 'button', style: S.button, onClick: () => { setEditing(true); setNotice('') } }, t('key.change'))
                : null,
            ),
            error === ''
              ? null
              : h('div', { style: S.error }, t('error.host') + '：' + error),
          ),
          isHuoshen ? null : h('div', { style: S.block },
            h('div', { style: S.blockTitle },
              key.source === 'account'
                ? t('balance.title') + ' · ' + sourceLabel(t, 'account')
                : t('key.configured') + (key.configured === true ? ' · ' + sourceLabel(t, key.source) : '')),
            key.source === 'account'
              ? h('div', { style: S.muted }, t('key.account.hint'))
              : null,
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
            hostReady && key.configured === true && key.writable !== false
              ? h('div', { style: S.row },
                h('button', { type: 'button', style: S.button, disabled: busy, onClick: () => submitKey(true) }, t('key.clear')),
              )
              : null,
            storeError === '' ? null : h('div', { style: S.error }, storeError),
            notice === '' ? null : h('div', { style: S.error }, notice),
          ),
          h('div', { style: S.footer }, isHuoshen ? t('footer.huoshen') : t('footer.source')),
          !isHuoshen && dataFresh
            ? h('div', { style: { ...S.footer, color: 'var(--dsw-alias-state-warn-primary)' } },
              t('data.stale', { year: String(dataYear ?? '') }))
            : null,
        ) : null,
        h('button', {
          type: 'button',
          style: S.pill,
          ref: pillRef,
          onClick: () => setOpen(!open),
          'aria-expanded': open,
          title: open ? t('close') : t('open'),
        },
          h('span', { style: S.dot(isPeak && !isHuoshen) }),
          pillText,
          h('span', { style: S.chevron }, open ? '▾' : '▴'),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const t = makeTranslator(ctx)
        // The parent renders this entry with no explicit props but the framework
        // composes the session toolkit (sessionId, useSession, useProjection)
        // into them. Forward everything, or the component loses the session.
        ctx.slots.inject('conversation.composer.dock', (injectedSessionId) => {
          const Entry = (slotProps) => h(Monitor, { ...(slotProps ?? {}), t, injectedSessionId })
          return ctx.slots.register({
            name: 'conversation.composer.dock',
            id: 'dsh-deepseek-cost-monitor',
            order: 3,
          }, Entry)
        })
      },
    }
  },
})
