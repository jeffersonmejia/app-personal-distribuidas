const PILL_CLASS = 'liquid-slide-pill'
const GLIDE_MS = 380

interface TrackedContainer {
  pill: HTMLSpanElement
  lastKey: string
  glideTimer: number | null
  axis: 'x' | 'y'
}

function getRelativeBox(container: HTMLElement, target: HTMLElement) {
  const cRect = container.getBoundingClientRect()
  const tRect = target.getBoundingClientRect()
  return {
    x: tRect.left - cRect.left + container.scrollLeft,
    y: tRect.top - cRect.top + container.scrollTop,
    w: tRect.width,
    h: tRect.height,
  }
}

export function attachLiquidSliders(root: HTMLElement): () => void {
  const tracked = new Map<HTMLElement, TrackedContainer>()

  const syncContainer = (container: HTMLElement, axis: 'x' | 'y', activeSelector: string) => {
    const active = container.querySelector<HTMLElement>(activeSelector)
    let entry = tracked.get(container)

    if (!entry) {
      const existing = container.querySelector<HTMLSpanElement>(`:scope > .${PILL_CLASS}`)
      const pill = existing ?? document.createElement('span')
      if (!existing) {
        pill.className = `${PILL_CLASS} liquid-axis-${axis}`
        pill.setAttribute('aria-hidden', 'true')
        container.prepend(pill)
      }
      container.classList.add('has-liquid-pill')
      entry = { pill, lastKey: '', glideTimer: null, axis }
      tracked.set(container, entry)
    }

    if (!active) {
      entry.pill.style.opacity = '0'
      entry.lastKey = ''
      return
    }

    const box = getRelativeBox(container, active)
    if (box.w <= 0 || box.h <= 0) return

    const radius = window.getComputedStyle(active).borderRadius || '9999px'
    const nextKey = `${Math.round(box.x)}:${Math.round(box.y)}:${Math.round(box.w)}:${Math.round(box.h)}`
    const isFirstPaint = entry.lastKey === ''
    const moved = !isFirstPaint && entry.lastKey !== nextKey

    if (isFirstPaint) {
      entry.pill.classList.add('is-instant')
    } else {
      entry.pill.classList.remove('is-instant')
    }

    entry.pill.style.setProperty('--pill-x', `${box.x}px`)
    entry.pill.style.setProperty('--pill-y', `${box.y}px`)
    entry.pill.style.setProperty('--pill-w', `${box.w}px`)
    entry.pill.style.setProperty('--pill-h', `${box.h}px`)
    entry.pill.style.setProperty('--pill-radius', radius)
    entry.pill.style.opacity = '1'

    if (isFirstPaint) {
      void entry.pill.offsetWidth
      entry.pill.classList.remove('is-instant')
    } else if (moved) {
      entry.pill.classList.remove('is-gliding')
      void entry.pill.offsetWidth
      entry.pill.classList.add('is-gliding')
      if (entry.glideTimer !== null) window.clearTimeout(entry.glideTimer)
      const currentEntry = entry
      currentEntry.glideTimer = window.setTimeout(() => {
        currentEntry.pill.classList.remove('is-gliding')
        currentEntry.glideTimer = null
      }, GLIDE_MS)
    }

    entry.lastKey = nextKey
  }

  const syncAll = () => {
    // Cleanup detached containers
    for (const [el, entry] of tracked.entries()) {
      if (!el.isConnected) {
        if (entry.glideTimer !== null) window.clearTimeout(entry.glideTimer)
        tracked.delete(el)
      }
    }

    const nav = root.querySelector<HTMLElement>('.primary-nav')
    if (nav) {
      const isCompact = window.innerWidth <= 960
      syncContainer(nav, isCompact ? 'x' : 'y', '.nav-active')
    }

    const segments = root.querySelectorAll<HTMLElement>('.ios-segmented-control, .settings-segmented-nav')
    segments.forEach((seg) => {
      syncContainer(seg, 'x', '.ios-segment.is-active, .settings-segmented-item.is-active, [aria-selected="true"], [aria-pressed="true"]')
    })
  }

  let rafId = 0
  const scheduleSync = () => {
    if (rafId) window.cancelAnimationFrame(rafId)
    rafId = window.requestAnimationFrame(() => {
      rafId = 0
      syncAll()
    })
  }

  scheduleSync()

  const mutationObserver = new MutationObserver(scheduleSync)
  mutationObserver.observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class', 'aria-selected', 'aria-pressed', 'aria-current'],
  })

  const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleSync) : null
  resizeObserver?.observe(root)
  window.addEventListener('resize', scheduleSync)

  return () => {
    if (rafId) window.cancelAnimationFrame(rafId)
    mutationObserver.disconnect()
    resizeObserver?.disconnect()
    window.removeEventListener('resize', scheduleSync)
    for (const [, entry] of tracked.entries()) {
      if (entry.glideTimer !== null) window.clearTimeout(entry.glideTimer)
    }
    tracked.clear()
  }
}
