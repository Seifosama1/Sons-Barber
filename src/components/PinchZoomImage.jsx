import { useState, useRef } from 'react'

/**
 * 16:9 image viewer with native touch pinch-to-zoom, pan, and double-tap reset.
 */
export default function PinchZoomImage({ src, alt = 'Screenshot' }) {
  const [scale, setScale] = useState(1)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const stateRef = useRef({
    initialDist: 0,
    initialScale: 1,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    lastTap: 0,
  })

  function getDist(touches) {
    const dx = touches[0].clientX - touches[1].clientX
    const dy = touches[0].clientY - touches[1].clientY
    return Math.hypot(dx, dy)
  }

  function handleTouchStart(e) {
    const s = stateRef.current
    if (e.touches.length === 2) {
      s.initialDist = getDist(e.touches)
      s.initialScale = scale
    } else if (e.touches.length === 1) {
      const now = Date.now()
      if (now - s.lastTap < 280) {
        if (scale > 1) {
          setScale(1)
          setPos({ x: 0, y: 0 })
        } else {
          setScale(2.2)
        }
        s.lastTap = 0
        return
      }
      s.lastTap = now
      s.startX = e.touches[0].clientX - pos.x
      s.startY = e.touches[0].clientY - pos.y
    }
  }

  function handleTouchMove(e) {
    const s = stateRef.current
    if (e.touches.length === 2 && s.initialDist > 0) {
      const next = Math.min(4, Math.max(1, s.initialScale * (getDist(e.touches) / s.initialDist)))
      setScale(next)
      if (next === 1) setPos({ x: 0, y: 0 })
    } else if (e.touches.length === 1 && scale > 1) {
      setPos({
        x: e.touches[0].clientX - s.startX,
        y: e.touches[0].clientY - s.startY,
      })
    }
  }

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      style={{
        width: '100%',
        aspectRatio: '16 / 9',
        background: '#0a0a0a',
        borderRadius: 12,
        overflow: 'hidden',
        border: '1px solid #2a2a2a',
        position: 'relative',
        touchAction: scale > 1 ? 'none' : 'pan-y',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {src ? (
        <img
          src={src}
          alt={alt}
          draggable={false}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            transform: `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${scale})`,
            transition: scale === 1 ? 'transform 0.2s ease' : 'none',
            userSelect: 'none',
          }}
        />
      ) : (
        <span className="btn-spinner" style={{ width: 24, height: 24 }} />
      )}
      {scale > 1 && (
        <button
          type="button"
          onClick={() => { setScale(1); setPos({ x: 0, y: 0 }) }}
          style={{
            position: 'absolute',
            bottom: 8,
            right: 8,
            background: 'rgba(0,0,0,0.75)',
            color: '#fff',
            border: '1px solid #444',
            borderRadius: 8,
            padding: '0.25rem 0.55rem',
            fontSize: '0.72rem',
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          Reset
        </button>
      )}
    </div>
  )
}
