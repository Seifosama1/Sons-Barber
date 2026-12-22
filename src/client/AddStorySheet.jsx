import { useRef } from 'react'

export default function AddStorySheet({ open, onClose, onFileSelected }) {
  const mediaInputRef = useRef(null)
  const videoInputRef = useRef(null)
  const photoInputRef = useRef(null)

  if (!open) return null

  function handleChange(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (file) {
      onClose()
      onFileSelected(file)
    }
  }

  return (
    <div className="story-sheet-backdrop" onClick={onClose}>
      <div className="story-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="story-sheet-handle" />
        <h3 className="story-sheet-title">Add to your story</h3>
        <p className="story-sheet-sub">Share your fresh cut with the shop</p>

        <div className="story-sheet-options">
          <button
            type="button"
            className="story-sheet-option"
            onClick={() => mediaInputRef.current?.click()}
          >
            <span className="story-sheet-icon">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <polyline points="21 15 16 10 5 21" />
              </svg>
            </span>
            <span className="story-sheet-text">
              <strong>Media</strong>
              <small>Choose video or photo from library</small>
            </span>
          </button>

          <button
            type="button"
            className="story-sheet-option"
            onClick={() => videoInputRef.current?.click()}
          >
            <span className="story-sheet-icon">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polygon points="23 7 16 12 23 17 23 7" />
                <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
              </svg>
            </span>
            <span className="story-sheet-text">
              <strong>Record a video</strong>
              <small>Open camera to record a clip</small>
            </span>
          </button>

          <button
            type="button"
            className="story-sheet-option"
            onClick={() => photoInputRef.current?.click()}
          >
            <span className="story-sheet-icon">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
            </span>
            <span className="story-sheet-text">
              <strong>Take a photo</strong>
              <small>Capture a fresh photo now</small>
            </span>
          </button>
        </div>

        <button type="button" className="story-sheet-cancel" onClick={onClose}>
          Cancel
        </button>

        <input
          ref={mediaInputRef}
          type="file"
          accept="image/*,video/*"
          style={{ display: 'none' }}
          onChange={handleChange}
        />
        <input
          ref={videoInputRef}
          type="file"
          accept="video/*"
          capture="environment"
          style={{ display: 'none' }}
          onChange={handleChange}
        />
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          style={{ display: 'none' }}
          onChange={handleChange}
        />
      </div>
    </div>
  )
}
