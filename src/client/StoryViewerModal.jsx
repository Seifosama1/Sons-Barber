import { useState, useEffect, useRef, useCallback } from 'react'
import { fetchStoryInsights } from '../lib/storiesService'

const IMAGE_DURATION_MS = 5000

export default function StoryViewerModal({
  groups,
  initialGroupIndex = 0,
  currentUserId,
  likedIds,
  uploadProgress = 0,
  onMarkSeen,
  onToggleLike,
  onDeleteStory,
  onClose,
}) {
  const [groupIdx, setGroupIdx] = useState(initialGroupIndex)
  const [storyIdx, setStoryIdx] = useState(0)
  const [progress, setProgress] = useState(0)
  const [paused, setPaused] = useState(false)
  const [muted, setMuted] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [viewersOpen, setViewersOpen] = useState(false)
  const [insights, setInsights] = useState({ viewers: [], viewsCount: 0, likesCount: 0 })

  const videoRef = useRef(null)
  const holdTimerRef = useRef(null)
  const isHoldingRef = useRef(false)
  const touchStartYRef = useRef(null)

  const currentGroup = groups[groupIdx]
  const currentStory = currentGroup?.stories?.[storyIdx]

  useEffect(() => {
    if (currentStory?.id && !currentStory.isUploading) {
      onMarkSeen(currentStory.id)
      if (currentUserId && currentGroup?.userId === currentUserId) {
        fetchStoryInsights(currentStory.id)
          .then(setInsights)
          .catch(() => {})
      }
    }
  }, [currentStory?.id, currentStory?.isUploading, currentUserId, currentGroup?.userId, onMarkSeen])

  const goNext = useCallback(() => {
    if (!currentGroup) {
      onClose()
      return
    }
    if (storyIdx < currentGroup.stories.length - 1) {
      setStoryIdx((i) => i + 1)
      setProgress(0)
    } else if (groupIdx < groups.length - 1) {
      setGroupIdx((g) => g + 1)
      setStoryIdx(0)
      setProgress(0)
    } else {
      onClose()
    }
  }, [currentGroup, storyIdx, groupIdx, groups.length, onClose])

  const goPrev = useCallback(() => {
    if (storyIdx > 0) {
      setStoryIdx((i) => i - 1)
      setProgress(0)
    } else if (groupIdx > 0) {
      const prevGroup = groups[groupIdx - 1]
      setGroupIdx((g) => g - 1)
      setStoryIdx(Math.max(0, (prevGroup?.stories?.length || 1) - 1))
      setProgress(0)
    } else {
      setProgress(0)
    }
  }, [storyIdx, groupIdx, groups])

  // Image auto-advance timer
  useEffect(() => {
    if (!currentStory || currentStory.isUploading || currentStory.media_type === 'video' || paused) return

    const intervalMs = 50
    const step = (intervalMs / IMAGE_DURATION_MS) * 100
    const id = setInterval(() => {
      setProgress((prev) => {
        if (prev + step >= 100) {
          clearInterval(id)
          goNext()
          return 100
        }
        return prev + step
      })
    }, intervalMs)

    return () => clearInterval(id)
  }, [currentStory, paused, goNext])

  // Video pause/play sync
  useEffect(() => {
    const vid = videoRef.current
    if (!vid || currentStory?.media_type !== 'video') return
    if (paused) {
      vid.pause()
    } else {
      vid.play().catch(() => {})
    }
  }, [paused, currentStory])

  if (!currentGroup || !currentStory) return null

  const isLiked = likedIds?.has(currentStory.id)
  const authorName = currentGroup.name || 'User'
  const authorAvatar = currentGroup.avatar_url

  function handlePointerDown() {
    isHoldingRef.current = false
    holdTimerRef.current = setTimeout(() => {
      isHoldingRef.current = true
      setPaused(true)
    }, 180)
  }

  function handlePointerUp(e) {
    clearTimeout(holdTimerRef.current)
    if (isHoldingRef.current) {
      setPaused(false)
      isHoldingRef.current = false
      return
    }
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    if (x < rect.width * 0.33) {
      goPrev()
    } else {
      goNext()
    }
  }

  function handleTouchStart(e) {
    touchStartYRef.current = e.touches[0]?.clientY ?? null
  }

  function handleTouchEnd(e) {
    if (touchStartYRef.current == null) return
    const endY = e.changedTouches[0]?.clientY ?? touchStartYRef.current
    if (endY - touchStartYRef.current > 80) {
      onClose()
    }
    touchStartYRef.current = null
  }

  return (
    <div
      className="story-viewer-overlay"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Top segmented progress bar */}
      <div className="story-progress-row">
        {currentGroup.stories.map((s, idx) => {
          const widthPct =
            idx < storyIdx ? 100 : idx === storyIdx ? progress : 0
          return (
            <div key={s.id} className="story-progress-track">
              <div
                className="story-progress-fill"
                style={{ width: `${widthPct}%` }}
              />
            </div>
          )
        })}
      </div>

      {/* Top bar: author left, controls right */}
      <div className="story-viewer-header">
        <div className="story-viewer-author">
          <div className="story-viewer-avatar">
            {authorAvatar ? (
              <img src={authorAvatar} alt={authorName} />
            ) : (
              <span>{authorName[0]?.toUpperCase() || 'U'}</span>
            )}
          </div>
          <span className="story-viewer-name">{authorName}</span>
        </div>

        <div className="story-viewer-actions">
          {currentStory.media_type === 'video' && (
            <button
              type="button"
              className="story-viewer-btn"
              aria-label={muted ? 'Unmute' : 'Mute'}
              onClick={(e) => {
                e.stopPropagation()
                setMuted((m) => !m)
              }}
            >
              {muted ? (
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <line x1="23" y1="9" x2="17" y2="15" />
                  <line x1="17" y1="9" x2="23" y2="15" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                </svg>
              )}
            </button>
          )}
          {currentUserId && currentGroup.userId === currentUserId && !currentStory.isUploading && (
            <button
              type="button"
              className="story-viewer-btn"
              aria-label="Delete story"
              onClick={(e) => {
                e.stopPropagation()
                setPaused(true)
                setConfirmDelete(true)
              }}
            >
              <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="story-viewer-btn"
            aria-label="Close"
            onClick={(e) => {
              e.stopPropagation()
              onClose()
            }}
          >
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </div>

      {/* Media stage with tap/hold gesture area */}
      <div
        className="story-viewer-stage"
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
      >
        {currentStory.media_type === 'video' ? (
          <video
            ref={videoRef}
            key={currentStory.id}
            src={currentStory.media_url}
            autoPlay
            playsInline
            muted={muted}
            className="story-viewer-media"
            onTimeUpdate={(e) => {
              const vid = e.currentTarget
              if (vid.duration > 0) {
                setProgress((vid.currentTime / vid.duration) * 100)
              }
            }}
            onEnded={goNext}
          />
        ) : (
          <img
            key={currentStory.id}
            src={currentStory.media_url}
            alt={authorName}
            className="story-viewer-media"
          />
        )}
        {currentStory.isUploading && (
          <div className="story-uploading-overlay">
            <div className="story-uploading-spinner" />
            <span className="story-uploading-text">Uploading {uploadProgress}%</span>
          </div>
        )}
      </div>

      {/* Bottom-left Viewers button (for story owner) */}
      {currentUserId && currentGroup.userId === currentUserId && !currentStory.isUploading && (
        <button
          type="button"
          className="story-viewers-btn"
          aria-label="Story viewers"
          onClick={(e) => {
            e.stopPropagation()
            setPaused(true)
            setViewersOpen(true)
            fetchStoryInsights(currentStory.id)
              .then(setInsights)
              .catch(() => {})
          }}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          <span>{insights.viewsCount}</span>
        </button>
      )}

      {/* Bottom-right Like button */}
      {!currentStory.isUploading && (
        <button
          type="button"
          className={`story-like-btn ${isLiked ? 'liked' : ''}`}
          aria-label="Like story"
          onClick={(e) => {
            e.stopPropagation()
            onToggleLike(currentStory)
          }}
        >
          <svg
            viewBox="0 0 24 24"
            width="26"
            height="26"
            fill={isLiked ? '#e74c3c' : 'none'}
            stroke={isLiked ? '#e74c3c' : '#ffffff'}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
          </svg>
        </button>
      )}
      {/* Viewers bottom sheet */}
      {viewersOpen && (
        <div
          className="story-viewers-backdrop"
          onClick={(e) => {
            e.stopPropagation()
            setViewersOpen(false)
            setPaused(false)
          }}
        >
          <div className="story-viewers-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="story-sheet-handle" />
            <div className="story-viewers-stats">
              <div className="story-viewers-stat">
                <span>{insights.viewsCount}</span>
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              </div>
              <div className="story-viewers-stat">
                <span>{insights.likesCount}</span>
                <svg viewBox="0 0 24 24" width="18" height="18" fill="#e74c3c" stroke="#e74c3c" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                </svg>
              </div>
            </div>

            <div className="story-viewers-list">
              {insights.viewers.length === 0 ? (
                <p className="story-viewers-empty">No viewers yet</p>
              ) : (
                insights.viewers.map((v) => (
                  <div key={v.id} className="story-viewer-row">
                    <div className="story-viewer-row-avatar">
                      {v.avatar_url ? (
                        <img src={v.avatar_url} alt={v.name} />
                      ) : (
                        <span>{v.name[0]?.toUpperCase() || 'U'}</span>
                      )}
                    </div>
                    <span className="story-viewer-row-name">{v.name}</span>
                    {v.liked && (
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="#e74c3c" stroke="#e74c3c" strokeWidth="2">
                        <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                      </svg>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Delete confirmation modal */}
      {confirmDelete && (
        <div
          className="story-confirm-backdrop"
          onClick={(e) => {
            e.stopPropagation()
            setConfirmDelete(false)
            setPaused(false)
          }}
        >
          <div className="story-confirm-card" onClick={(e) => e.stopPropagation()}>
            <h4>Delete story?</h4>
            <p>Are you sure you want to delete this story?</p>
            <div className="story-confirm-actions">
              <button
                type="button"
                className="story-confirm-cancel"
                onClick={() => {
                  setConfirmDelete(false)
                  setPaused(false)
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="story-confirm-delete"
                onClick={() => {
                  setConfirmDelete(false)
                  setPaused(false)
                  onDeleteStory?.(currentStory.id)
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
