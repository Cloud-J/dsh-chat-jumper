/**
 * @dsh-external/dsh-chat-jumper — 对话圆点导航。
 * 数据源：DSH session 会话快照（ConversationSnapshot），不依赖 DOM 是否已渲染历史。
 * 每个圆点对应一条用户提问（user / steering），点击滚动到对应 DOM 节点；
 * 如果节点尚未加载，会自动触发 loadOlder() 直到加载到对应位置。
 */

declare const document: any
declare const requestAnimationFrame: any
declare const cancelAnimationFrame: any
declare const MutationObserver: any
declare const require: any
declare const window: any
declare const localStorage: any

const React = require('react')

export const inject = ['slots', 'sessions']

const PREVIEW_MAX = 40

const CSS = `
.dchj-root{position:fixed;right:10px;top:50%;transform:translateY(-50%);z-index:9999;display:flex;flex-direction:column;align-items:flex-end;pointer-events:none;font-family:system-ui,-apple-system,'Segoe UI',sans-serif}
.dchj-rail{display:flex;flex-direction:column;align-items:center;gap:6px;padding:10px 6px;background:color-mix(in srgb, var(--dsw-alias-bg-base,#1e1e1e) 55%, transparent);border:none;border-radius:16px;box-shadow:none;pointer-events:auto;max-height:calc(100vh - 96px);overflow-y:auto;overscroll-behavior:contain;scrollbar-width:none}
.dchj-rail::-webkit-scrollbar{display:none}
.dchj-sep{width:12px;height:1px;border:none;background:color-mix(in srgb, var(--dsw-alias-label-secondary,#9aa0a6) 28%, transparent);margin:5px 0 3px}
.dchj-more,.dchj-mode{width:20px;height:20px;border-radius:7px;border:none;background:transparent;color:var(--dsw-alias-label-tertiary,#888);font-size:14px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;transition:color .15s ease,background .15s ease,transform .15s ease}
.dchj-mode{font-size:13px}
.dchj-more:hover,.dchj-mode:hover{color:var(--dsw-alias-label-primary,#ddd);background:rgba(255,255,255,.08)}
.dchj-more:active,.dchj-mode:active{transform:scale(.88)}
.dchj-more:disabled{opacity:.35;cursor:default}
.dchj-dot{width:6px;height:6px;border-radius:999px;border:none;padding:0;cursor:pointer;position:relative;background:color-mix(in srgb, var(--dsw-alias-label-secondary,#9aa0a6) 50%, transparent);transition:width .18s cubic-bezier(.4,0,.2,1),height .18s cubic-bezier(.4,0,.2,1),background .15s ease,transform .15s ease}
.dchj-dot:hover{transform:scale(1.5);background:var(--dsw-alias-label-primary,#ddd);z-index:20}
.dchj-dot.dchj-active{width:6px;height:18px;background:var(--dsw-alias-accent,#4a9eff);box-shadow:0 0 10px color-mix(in srgb, var(--dsw-alias-accent,#4a9eff) 55%, transparent)}
.dchj-dot::after{content:attr(data-tip);position:absolute;right:calc(100% + 12px);top:50%;transform:translateY(-50%);background:#111;color:#fff;border:1px solid #444;border-radius:8px;padding:5px 9px;font-size:12px;line-height:1.45;white-space:normal;width:max-content;max-width:260px;overflow-wrap:anywhere;opacity:0;pointer-events:none;transition:opacity .12s ease;z-index:10;box-shadow:0 4px 12px rgba(0,0,0,.3);text-shadow:0 1px 2px rgba(0,0,0,.4)}
.dchj-dot:hover::after{opacity:1}
@media (max-width: 720px){.dchj-root{right:4px}.dchj-rail{padding:8px 5px}}
`

function escapeSelector(s: string): string {
  if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(s)
  return String(s).replace(/["\\]/g, '\\$&')
}

function textFromContent(content: any): string {
  if (!content) return ''
  const parts = content.map((block: any) => {
    if (typeof block?.text === 'string') return block.text
    if (block?.type === 'text' && typeof block?.text === 'string') return block.text
    return ''
  })
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}

function previewOfNode(node: any): string {
  const text = textFromContent(node?.data?.content)
  if (!text) return '（空白提问）'
  return text.length > PREVIEW_MAX ? text.slice(0, PREVIEW_MAX) + '…' : text
}

function scrollToNode(node: any): void {
  const scroller = node.closest('[data-conversation-scroll]')
  if (scroller) {
    const top = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    scroller.scrollTo({ top: scroller.scrollTop + top - 80, behavior: 'smooth' })
  } else {
    node.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
}

const MODE_KEY = 'dsh-chat-jumper:mode'
const CONV_GAP = 18

type Mode = 'page-right' | 'conv-left'

function readSavedMode(): Mode {
  try {
    return localStorage.getItem(MODE_KEY) === 'conv-left' ? 'conv-left' : 'page-right'
  } catch {
    return 'page-right'
  }
}

function saveMode(mode: Mode): void {
  try { localStorage.setItem(MODE_KEY, mode) } catch {}
}

function parsePxLen(raw: any, rootFontSize: number): number {
  if (!raw) return NaN
  const m = /^\s*(-?\d*\.?\d+)\s*(px|rem|em)?\s*$/.exec(String(raw))
  if (!m) return NaN
  const n = parseFloat(m[1])
  const unit = m[2] || 'px'
  if (unit === 'px') return n
  return n * rootFontSize
}

class ChatJumperRail extends React.Component {
  state: any
  sessions: any
  lastKey: string
  raf: number
  mounted: boolean
  observer: any
  unsubs: any[]
  sessionUnsub: any
  loadingOlder: boolean
  rootRef: any

  constructor(props: any) {
    super(props)
    this.sessions = props.sessions
    this.state = { dots: [], active: -1, hasMore: false, loadingOlder: false, mode: readSavedMode(), visible: true }
    this.lastKey = ''
    this.raf = 0
    this.mounted = false
    this.observer = null
    this.unsubs = []
    this.sessionUnsub = null
    this.loadingOlder = false
    this.rootRef = null
    this.loadedFirstPage = false
    this.schedule = this.schedule.bind(this)
    this.scan = this.scan.bind(this)
    this.updateActive = this.updateActive.bind(this)
    this.updatePosition = this.updatePosition.bind(this)
    this.toggleMode = this.toggleMode.bind(this)
    this.loadOlder = this.loadOlder.bind(this)
    this.loadAllOlder = this.loadAllOlder.bind(this)
    this.scrollToKey = this.scrollToKey.bind(this)
  }

  getSession(): any {
    try {
      const info = this.sessions?.currentProvideInfo?.getSnapshot?.()
      const id = info?.sessionId
      if (!id) return null
      return this.sessions?.binding?.(id)?.session ?? null
    } catch {
      return null
    }
  }

  getSnapshot(): any {
    return this.getSession()?.getSnapshot?.() ?? null
  }

  /** 只有聊天视图（含 data-chat-anchor-key 节点）挂载时才显示圆点列；切到轨迹/上下文等标签页时隐藏。 */
  isChatVisible() {
    try {
      return !!document.querySelector('[data-chat-anchor-key]')
    } catch {
      return false
    }
  }

  componentDidMount() {
    this.mounted = true
    this.observer = new MutationObserver(this.schedule)
    this.observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'width'],
    })
    document.addEventListener('scroll', this.schedule, true)
    window.addEventListener('resize', this.schedule)

    const info = this.sessions?.currentProvideInfo
    if (info?.subscribe) this.unsubs.push(info.subscribe(() => this.handleSessionChange()))
    this.subscribeSession()
    this.scan()
  }

  componentWillUnmount() {
    this.mounted = false
    if (this.raf) cancelAnimationFrame(this.raf)
    if (this.observer) this.observer.disconnect()
    document.removeEventListener('scroll', this.schedule, true)
    window.removeEventListener('resize', this.schedule)
    if (this.sessionUnsub) {
      try { this.sessionUnsub() } catch {}
      this.sessionUnsub = null
    }
    for (const off of this.unsubs) {
      try { off() } catch {}
    }
  }

  handleSessionChange() {
    this.loadedFirstPage = false
    this.subscribeSession()
    this.scan()
  }

  subscribeSession() {
    if (!this.mounted) return
    if (this.sessionUnsub) {
      try { this.sessionUnsub() } catch {}
      this.sessionUnsub = null
    }
    const session = this.getSession()
    if (session?.subscribe) this.sessionUnsub = session.subscribe(() => this.scan())
  }

  schedule() {
    if (this.raf) return
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      this.scan()
    })
  }

  updateActive() {
    if (!this.mounted) return
    const { dots } = this.state
    if (dots.length === 0) {
      if (this.state.active !== -1) this.setState({ active: -1 })
      return
    }
    const scroller = document.querySelector('[data-conversation-scroll]')
    if (!scroller) return
    const sTop = scroller.getBoundingClientRect().top
    const viewTop = sTop + 100
    let idx = 0
    for (let i = 0; i < dots.length; i++) {
      const el = document.querySelector(`[data-chat-anchor-key="${escapeSelector(dots[i].key)}"]`)
      if (el && el.getBoundingClientRect().top <= viewTop) idx = i
    }
    if (this.state.active !== idx) this.setState({ active: idx })
  }

  updatePosition() {
    const root = this.rootRef
    if (!root) return
    const mode: Mode = this.state.mode
    if (mode === 'page-right') {
      root.style.right = '10px'
      return
    }
    const scroller = document.querySelector('[data-conversation-scroll]')
    if (!scroller) {
      root.style.right = '10px'
      return
    }
    const rect = scroller.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) {
      root.style.right = '10px'
      return
    }
    // 计算居中文字列的左缘（.xxx_column{max-width:var(--dsh-chat-content-width);margin:0 auto}）
    let colLeft = rect.left
    try {
      const cs = getComputedStyle(scroller)
      const padL = parseFloat(cs.paddingLeft) || 0
      const padR = parseFloat(cs.paddingRight) || 0
      const contentW = rect.width - padL - padR
      const rootFont = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      const colW = parsePxLen(cs.getPropertyValue('--dsh-chat-content-width'), rootFont)
      if (isFinite(colW) && colW > 0 && colW < contentW) {
        colLeft = rect.left + padL + (contentW - colW) / 2
      }
    } catch {}
    // 圆点列右缘贴着文字列左缘，留 CONV_GAP 间隙
    let right = window.innerWidth - colLeft + CONV_GAP
    // 文字列几乎顶到屏幕左缘时退回页面右缘，避免圆点被挤出
    if (colLeft < 90) right = 10
    root.style.right = `${right}px`
  }

  toggleMode() {
    const next: Mode = this.state.mode === 'conv-left' ? 'page-right' : 'conv-left'
    saveMode(next)
    this.setState({ mode: next })
    requestAnimationFrame(() => this.updatePosition())
  }

  scan() {
    if (!this.mounted) return
    const visible = this.isChatVisible()
    if (this.state.visible !== visible) this.setState({ visible })
    const snap = this.getSnapshot()
    if (!snap) {
      if (this.state.dots.length !== 0 || this.state.hasMore) {
        this.setState({ dots: [], active: -1, hasMore: false, loadingOlder: false })
      }
      return
    }

    const chat = snap.chat
    const order = chat?.order || []
    const dots: any[] = []
    for (const key of order) {
      const node = chat?.nodes?.get?.(key)
      if (!node) continue
      if (node.kind === 'user' || node.kind === 'steering') {
        dots.push({ key, preview: previewOfNode(node) })
      }
    }

    const key = dots.map((d: any) => d.key).join('|')
    const hasMore = !!snap.hasMore
    const loadingOlder = !!snap.loadingOlder
    if (key !== this.lastKey) {
      this.lastKey = key
      this.setState({ dots, hasMore, loadingOlder })
    } else if (this.state.hasMore !== hasMore || this.state.loadingOlder !== loadingOlder) {
      this.setState({ hasMore, loadingOlder })
    }
    this.updateActive()
    this.updatePosition()
  }

  componentDidUpdate(_prevProps: any, prevState: any) {
    if (prevState?.mode !== this.state.mode) this.updatePosition()
  }

  loadOlder() {
    const session = this.getSession()
    if (!session?.loadOlder || this.loadingOlder || this.state.loadingOlder) return
    this.loadingOlder = true
    this.setState({ loadingOlder: true })
    Promise.resolve(session.loadOlder())
      .catch(() => {})
      .finally(() => {
        this.loadingOlder = false
        if (this.mounted) {
          this.scan()
          this.setState({ loadingOlder: false })
        }
      })
  }

  /** 两段式：第一次点只加载一页（≈10 条），之后每次点都加载到最早。 */
  onMoreClick() {
    if (!this.loadedFirstPage) {
      this.loadedFirstPage = true
      this.loadOlder()
    } else {
      this.loadAllOlder()
    }
  }

  async loadAllOlder() {
    if (this.loadingOlder || this.state.loadingOlder) return
    this.loadingOlder = true
    this.setState({ loadingOlder: true })
    let guard = 0
    while (this.mounted && guard < 100) {
      const session = this.getSession()
      const snap = session?.getSnapshot?.()
      if (!session?.loadOlder || !snap?.hasMore) break
      await Promise.resolve(session.loadOlder()).catch(() => {})
      guard++
    }
    this.loadingOlder = false
    if (this.mounted) {
      this.scan()
      this.setState({ loadingOlder: false })
    }
  }

  scrollToKey(key: string, attempts = 0) {
    if (!this.mounted || attempts > 30) return
    const el = document.querySelector(`[data-chat-anchor-key="${escapeSelector(key)}"]`)
    if (el) {
      scrollToNode(el)
      return
    }
    const session = this.getSession()
    const snap = session?.getSnapshot?.()
    if (session?.loadOlder && snap?.hasMore) {
      Promise.resolve(session.loadOlder())
        .catch(() => {})
        .then(() => {
          if (!this.mounted) return
          this.scan()
          setTimeout(() => this.scrollToKey(key, attempts + 1), 80)
        })
    } else if (snap?.hasMore) {
      this.loadOlder()
      setTimeout(() => this.scrollToKey(key, attempts + 1), 120)
    }
  }

  /**
   * 按圆点数量自适应尺寸：优先缩 gap，再缩点径，
   * 保证整列不超过视口；rail 自身还有 max-height + 隐藏滚动条兜底。
   */
  layout() {
    const n = Math.max(this.state.dots.length, 1)
    const overhead = 104 // 按钮 + 分割线 + rail 上下 padding 的估算
    const avail = Math.max(140, (typeof window !== 'undefined' ? window.innerHeight : 800) * 0.7) - overhead
    let dot = 6
    let gap = 6
    if (n > 1 && n * (dot + gap) > avail) {
      if (n * (dot + 4) <= avail) {
        gap = 4
      } else if (n * (dot + 2) <= avail) {
        gap = 2
      } else {
        dot = 4
        gap = 0
        if (n * dot > avail) dot = 3
      }
    }
    return { dot, gap, activeH: Math.max(dot * 2, Math.min(18, dot * 3)) }
  }

  render() {
    const { dots, active, hasMore, loadingOlder, mode, visible } = this.state
    if (!visible) return null
    if (dots.length === 0 && !hasMore) return null

    const lay = this.layout()
    const children: any[] = []
    if (hasMore) {
      const firstLoad = !this.loadedFirstPage
      children.push(React.createElement('button', {
        key: 'more',
        type: 'button',
        className: 'dchj-more',
        disabled: loadingOlder,
        title: loadingOlder ? '正在加载…' : (firstLoad ? '加载更早 10 条' : '加载全部更早消息'),
        onClick: () => this.onMoreClick(),
      }, firstLoad ? '↑' : '⇈'))
    }

    for (let i = 0; i < dots.length; i++) {
      const dot = dots[i]
      children.push(React.createElement('button', {
        key: dot.key + '-' + i,
        type: 'button',
        className: 'dchj-dot' + (i === active ? ' dchj-active' : ''),
        style: { width: lay.dot + 'px', height: (i === active ? lay.activeH : lay.dot) + 'px' },
        'data-tip': (i + 1) + '. ' + dot.preview,
        title: (i + 1) + '. ' + dot.preview,
        onClick: () => this.scrollToKey(dot.key),
        onMouseEnter: () => this.setState({ active: i }),
      }))
    }

    children.push(React.createElement('div', { key: 'sep', className: 'dchj-sep' }))

    children.push(React.createElement('button', {
      key: 'mode',
      type: 'button',
      className: 'dchj-mode',
      title: mode === 'conv-left' ? '切换到：页面最右侧' : '切换到：对话区左侧',
      onClick: () => this.toggleMode(),
    }, mode === 'conv-left' ? '⇥' : '⇤'))

    return React.createElement('div', {
      className: 'dchj-root',
      ref: (el: any) => { this.rootRef = el },
      'data-mode': mode,
    },
      React.createElement('style', null, CSS),
      React.createElement('div', { className: 'dchj-rail', style: { gap: lay.gap + 'px' } }, children),
    )
  }
}

export function apply(ctx: any): void {
  const Rail = (props: any) => React.createElement(ChatJumperRail, { ...props, sessions: ctx.sessions })
  ctx.effect(() => ctx.slots.inject('shell.overlay', () =>
    ctx.slots.register({
      name: 'shell.overlay',
      id: '@dsh-external/dsh-chat-jumper-rail',
      label: () => '@dsh-external/dsh-chat-jumper',
    }, Rail),
  ), '@dsh-external/dsh-chat-jumper: rail')
}
