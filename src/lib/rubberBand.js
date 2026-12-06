/**
 * Lightweight iOS-style rubber-band overscroll for Android WebView & mobile browsers.
 * Applies GPU-accelerated translate3d on the scroll container when pulling past
 * top or bottom edges, then springs back smoothly on release.
 */
export function initRubberBandOverscroll() {
  if (typeof window === 'undefined' || !('ontouchstart' in window)) return

  let startY = 0
  let pulling = false
  let targetEl = null
  let currentOffset = 0

  function findScrollContainer(el) {
    let node = el
    while (node && node !== document.body && node !== document.documentElement) {
      const style = window.getComputedStyle(node)
      const overflowY = style.overflowY
      if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) {
        return node
      }
      node = node.parentElement
    }
    return document.scrollingElement || document.documentElement
  }

  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return
    startY = e.touches[0].clientY
    targetEl = findScrollContainer(e.target)
    pulling = false
    currentOffset = 0
    if (targetEl) {
      targetEl.style.transition = 'none'
    }
  }, { passive: true })

  document.addEventListener('touchmove', (e) => {
    if (!targetEl || e.touches.length !== 1) return
    const dy = e.touches[0].clientY - startY
    const atTop = targetEl.scrollTop <= 0
    const atBottom = targetEl.scrollTop + targetEl.clientHeight >= targetEl.scrollHeight - 1

    if ((atTop && dy > 0) || (atBottom && dy < 0)) {
      pulling = true
      // Damped resistance curve (max ~90px)
      const sign = dy > 0 ? 1 : -1
      const absDy = Math.abs(dy)
      currentOffset = sign * Math.min(90, Math.pow(absDy, 0.72) * 1.4)
      targetEl.style.transform = `translate3d(0, ${currentOffset}px, 0)`
    } else if (pulling) {
      pulling = false
      currentOffset = 0
      targetEl.style.transform = ''
    }
  }, { passive: true })

  function release() {
    if (!targetEl || !pulling) {
      targetEl = null
      return
    }
    const el = targetEl
    targetEl = null
    pulling = false
    currentOffset = 0
    el.style.transition = 'transform 0.38s cubic-bezier(0.22, 1, 0.36, 1)'
    el.style.transform = 'translate3d(0, 0, 0)'
    setTimeout(() => {
      if (el) {
        el.style.transition = ''
        el.style.transform = ''
      }
    }, 400)
  }

  document.addEventListener('touchend', release, { passive: true })
  document.addEventListener('touchcancel', release, { passive: true })
}
