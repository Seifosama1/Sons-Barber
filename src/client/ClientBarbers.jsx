import { useState, useEffect, useCallback, useMemo } from 'react'
import { supabase } from '../lib/supabase'
import { useRealtime } from '../lib/useRealtime'
import { useLang } from '../context/LanguageContext'
import { useAuth } from '../context/AuthContext'
import BarberProfileViewModal from './BarberProfileViewModal'
import { ClientBarbersSkeleton } from '../components/ClientSkeletons'
import Toast from '../components/Toast'
import AddStorySheet from './AddStorySheet'
import StoryViewerModal from './StoryViewerModal'
import {
  generateLowQualityThumbnail,
  uploadStoryMedia,
  createStory,
  fetchActiveStories,
  fetchUserStoryStates,
  markStorySeen,
  toggleStoryLike,
  deleteStory,
} from '../lib/storiesService'

export default function ClientBarbers({ user, onNavigateTab }) {
  const { t } = useLang()
  const { user: authUser } = useAuth()
  const currentUser = authUser || user

  const [barbers, setBarbers] = useState([])
  const [loading, setLoading] = useState(true)
  const [selectedBarber, setSelectedBarber] = useState(null)

  // Stories state
  const [stories, setStories] = useState([])
  const [seenIds, setSeenIds] = useState(() => new Set())
  const [likedIds, setLikedIds] = useState(() => new Set())
  const [uploadingStory, setUploadingStory] = useState(false)
  const [uploadingThumbUrl, setUploadingThumbUrl] = useState(null)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [addSheetOpen, setAddSheetOpen] = useState(false)
  const [prizeInfoOpen, setPrizeInfoOpen] = useState(false)
  const [viewerState, setViewerState] = useState(null) // { groups, initialGroupIndex }
  const [toast, setToast] = useState(null)

  const loadStories = useCallback(async (useEdgeCache = true) => {
    try {
      const [activeStories, userStates] = await Promise.all([
        fetchActiveStories({ useEdgeCache }),
        fetchUserStoryStates(currentUser?.id),
      ])
      setStories(activeStories)
      setSeenIds(userStates.seenIds)
      setLikedIds(userStates.likedIds)
    } catch (err) {
      console.warn('[Stories] Failed to load:', err)
    }
  }, [currentUser?.id])

  useEffect(() => {
    fetchBarbers()
    loadStories(true)
  }, [loadStories])

  // Realtime subscriptions for stories, views, and likes
  useRealtime('stories', {}, () => loadStories(false))
  useRealtime('story_views', {}, () => loadStories(false))
  useRealtime('story_likes', {}, () => loadStories(false))

  // No filter — row-level realtime filters require replica identity
  // Refetch on any profile change (rating trigger updates profiles.rating_avg)
  useRealtime('profiles', {}, (payload) => {
    if (payload.new?.role === 'barber' || payload.new?.rating_avg !== undefined) {
      fetchBarbers()
    }
  })

  // Also listen directly on barber_ratings for instant update
  useRealtime('barber_ratings', {}, () => fetchBarbers())

  async function fetchBarbers() {
    const { data } = await supabase
      .from('profiles')
      .select('id, name, phone, is_active, rating_avg, rating_count, avatar_url, bio, instagram_url, tiktok_url, whatsapp_phone')
      .eq('role', 'barber')
      .order('created_at')
    setBarbers(data || [])
    setLoading(false)
  }

  // Group stories by user and sort unseen first
  const { myStories, myAllSeen, otherGroups } = useMemo(() => {
    const byUser = new Map()
    for (const s of stories) {
      const uid = s.user_id
      if (!byUser.has(uid)) {
        byUser.set(uid, {
          userId: uid,
          name: s.author?.name || 'User',
          avatar_url: s.author?.avatar_url || null,
          stories: [],
        })
      }
      byUser.get(uid).stories.push(s)
    }

    const mine = currentUser?.id ? byUser.get(currentUser.id)?.stories || [] : []
    const mineSeen = mine.length > 0 && mine.every((s) => seenIds.has(s.id))

    const others = []
    for (const [uid, group] of byUser.entries()) {
      if (uid === currentUser?.id) continue
      const allSeen = group.stories.every((s) => seenIds.has(s.id))
      others.push({ ...group, allSeen })
    }

    // Unseen stories first, followed by seen stories
    others.sort((a, b) => Number(a.allSeen) - Number(b.allSeen))

    return { myStories: mine, myAllSeen: mineSeen, otherGroups: others }
  }, [stories, seenIds, currentUser?.id])

  async function handleStoryFileSelected(file) {
    if (!currentUser?.id) return
    setUploadingStory(true)
    setUploadProgress(0)
    setToast({ msg: 'Uploading...', type: 'warning', duration: 15000 })

    try {
      const { dataUrl, blob } = await generateLowQualityThumbnail(file)
      if (dataUrl) setUploadingThumbUrl(dataUrl)

      const [mediaRes, thumbRes] = await Promise.all([
        uploadStoryMedia(file, (pct) => setUploadProgress(pct)),
        blob ? uploadStoryMedia(new File([blob], 'thumb.jpg', { type: 'image/jpeg' })).catch(() => null) : Promise.resolve(null),
      ])

      const newStory = await createStory({
        userId: currentUser.id,
        mediaUrl: mediaRes.secureUrl,
        mediaType: mediaRes.mediaType,
        thumbUrl: thumbRes?.secureUrl || null,
      })
      setToast({ msg: 'Story uploaded', type: 'success', duration: 3000 })
      await loadStories(false)

      // If the user is currently viewing the uploading thumbnail, swap it with the live story so it autoplays
      setViewerState((prev) => {
        if (!prev) return prev
        const firstStory = prev.groups?.[0]?.stories?.[0]
        if (firstStory?.id !== 'uploading') return prev
        const updatedGroups = prev.groups.map((g, idx) =>
          idx === 0
            ? { ...g, stories: [newStory, ...g.stories.slice(1)] }
            : g
        )
        return { ...prev, groups: updatedGroups }
      })
    } catch (err) {
      console.error('[Stories] Upload error:', err)
      setToast({ msg: err?.message || 'Upload failed', type: 'error', duration: 4000 })
    } finally {
      setUploadingStory(false)
      setUploadingThumbUrl(null)
      setUploadProgress(0)
    }
  }

  const handleMarkSeen = useCallback(
    async (storyId) => {
      if (!currentUser?.id || seenIds.has(storyId)) return
      setSeenIds((prev) => new Set(prev).add(storyId))
      await markStorySeen(storyId, currentUser.id)
    },
    [currentUser?.id, seenIds]
  )

  const handleToggleLike = useCallback(
    async (story) => {
      if (!currentUser?.id || !story?.id) return
      const currentlyLiked = likedIds.has(story.id)
      setLikedIds((prev) => {
        const next = new Set(prev)
        if (currentlyLiked) next.delete(story.id)
        else next.add(story.id)
        return next
      })
      try {
        await toggleStoryLike({
          storyId: story.id,
          userId: currentUser.id,
          currentlyLiked,
          storyOwnerId: story.user_id,
          likerName: currentUser.name,
        })
      } catch (err) {
        console.warn('[Stories] Like toggle failed:', err)
      }
    },
    [currentUser?.id, currentUser?.name, likedIds]
  )

  const handleDeleteStory = useCallback(
    async (storyId) => {
      if (!storyId) return
      try {
        await deleteStory(storyId)
        setViewerState(null)
        setToast({ msg: 'Story deleted', type: 'success', duration: 2800 })
        await loadStories(false)
      } catch (err) {
        console.error('[Stories] Delete failed:', err)
        setToast({ msg: err?.message || 'Delete failed', type: 'error', duration: 3500 })
      }
    },
    [loadStories]
  )

  function openMyStory() {
    if (uploadingStory && uploadingThumbUrl) {
      const uploadingItem = {
        id: 'uploading',
        media_type: 'image',
        media_url: uploadingThumbUrl,
        isUploading: true,
      }
      const myGroup = {
        userId: currentUser.id,
        name: currentUser.name || 'Your story',
        avatar_url: currentUser.avatar_url || null,
        stories: [uploadingItem, ...myStories],
      }
      setViewerState({ groups: [myGroup, ...otherGroups], initialGroupIndex: 0 })
      return
    }
    if (myStories.length === 0) {
      setAddSheetOpen(true)
      return
    }
    const myGroup = {
      userId: currentUser.id,
      name: currentUser.name || 'Your story',
      avatar_url: currentUser.avatar_url || null,
      stories: myStories,
    }
    setViewerState({ groups: [myGroup, ...otherGroups], initialGroupIndex: 0 })
  }

  function openOtherStory(idx) {
    setViewerState({ groups: otherGroups, initialGroupIndex: idx })
  }

  if (loading) return <ClientBarbersSkeleton />

  const myRingClass = uploadingStory
    ? 'ring-uploading'
    : myStories.length === 0
      ? 'ring-none'
      : myAllSeen
        ? 'ring-seen'
        : 'ring-unseen'

  return (
    <div className="cb-page">
      {/* ── Explore Page Header ── */}
      <div className="explore-header">
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="var(--gold)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="11" cy="11" r="8" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
        <h1 className="explore-title">Explore</h1>
      </div>

      {/* ── Stories Bar ── */}
      <div className="stories-section">
        <div className="stories-header">
          <div>
            <span className="stories-title">Top cuts of the week</span>
            <p className="stories-sub">Share your cut to get offers</p>
          </div>
          <button
            type="button"
            className="stories-info-btn"
            aria-label="Weekly prize info"
            onClick={() => setPrizeInfoOpen(true)}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </button>
        </div>
        <div className="stories-bar">
          {/* Your Story Avatar */}
          <div className="story-item" onClick={openMyStory}>
            <div className={`story-ring ${myRingClass}`}>
              <div className="story-avatar">
                {currentUser?.avatar_url ? (
                  <img src={currentUser.avatar_url} alt="Your story" />
                ) : (
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                    <circle cx="12" cy="7" r="4" />
                  </svg>
                )}
              </div>
              <button
                type="button"
                className="story-add-badge"
                aria-label="Add story"
                onClick={(e) => {
                  e.stopPropagation()
                  setAddSheetOpen(true)
                }}
              >
                +
              </button>
            </div>
            <span className="story-label">Your story</span>
          </div>

          {/* Other Users' Stories (unseen first, then seen) */}
          {otherGroups.map((group, idx) => (
            <div
              key={group.userId}
              className="story-item"
              onClick={() => openOtherStory(idx)}
            >
              <div className={`story-ring ${group.allSeen ? 'ring-seen' : 'ring-unseen'}`}>
                <div className="story-avatar">
                  {group.avatar_url ? (
                    <img src={group.avatar_url} alt={group.name} />
                  ) : (
                    <span>{group.name?.[0]?.toUpperCase() || 'U'}</span>
                  )}
                </div>
              </div>
              <span className="story-label">{group.name}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="cb-header">
        <h2 className="cb-title">{t('barbersTitle')}</h2>
        <p className="cb-sub">{t('barbersSub')}</p>
      </div>

      {barbers.length === 0 ? (
        <div className="empty-state">
          <ScissorsIconLg />
          <p>{t('noBarbersYet')}</p>
        </div>
      ) : (
        barbers.map(b => (
          <BarberCard key={b.id} barber={b} t={t} onClick={() => setSelectedBarber(b)} />
        ))
      )}

      {selectedBarber && (
        <BarberProfileViewModal
          barber={selectedBarber}
          onClose={() => setSelectedBarber(null)}
          currentUserId={user?.id}
          user={user}
          onNavigateTab={onNavigateTab}
        />
      )}

      <AddStorySheet
        open={addSheetOpen}
        onClose={() => setAddSheetOpen(false)}
        onFileSelected={handleStoryFileSelected}
      />

      {viewerState && (
        <StoryViewerModal
          groups={viewerState.groups}
          initialGroupIndex={viewerState.initialGroupIndex}
          currentUserId={currentUser?.id}
          likedIds={likedIds}
          uploadProgress={uploadProgress}
          onMarkSeen={handleMarkSeen}
          onToggleLike={handleToggleLike}
          onDeleteStory={handleDeleteStory}
          onClose={() => setViewerState(null)}
        />
      )}

      {prizeInfoOpen && (
        <div className="story-prize-backdrop" onClick={() => setPrizeInfoOpen(false)}>
          <div className="story-prize-card" onClick={(e) => e.stopPropagation()}>
            <div className="story-prize-icon">
              <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="20 12 20 22 4 22 4 12" />
                <rect x="2" y="7" width="20" height="5" />
                <line x1="12" y1="22" x2="12" y2="7" />
                <path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z" />
                <path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z" />
              </svg>
            </div>
            <h3>Weekly prize</h3>
            <p>The story that gets the most likes every week gets a free cut.</p>
            <button
              type="button"
              className="story-prize-btn"
              onClick={() => setPrizeInfoOpen(false)}
            >
              Got it
            </button>
          </div>
        </div>
      )}

      {toast && (
        <Toast
          msg={toast.msg}
          type={toast.type}
          duration={toast.duration}
          onDone={() => setToast(null)}
        />
      )}
    </div>
  )
}

function BarberCard({ barber, t, onClick }) {
  return (
    <div
      className={`cb-barber-card ${!barber.is_active ? 'inactive' : ''}`}
      onClick={onClick}
      style={{ cursor: 'pointer' }}
    >
      <div className="cb-barber-left">
        <div className="cb-avatar">
          {barber.avatar_url ? (
            <img src={barber.avatar_url} alt={barber.name} style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }} />
          ) : (
            barber.name[0]?.toUpperCase()
          )}
          <span className={`cb-status-dot ${barber.is_active ? 'active' : 'offline'}`} />
        </div>
        <div className="cb-barber-info">
          <span className="cb-barber-name">{barber.name}</span>
          <div className="cb-rating-row">
            <StarRow avg={barber.rating_avg || 0} />
            <span className="cb-rating-val">{(barber.rating_avg || 0).toFixed(1)}</span>
            <span className="cb-rating-count">({barber.rating_count || 0})</span>
          </div>
          <span className={`cb-status-label ${barber.is_active ? 'active' : 'offline'}`}>
            {barber.is_active ? t('statusActive') : t('statusOffline')}
          </span>
        </div>
      </div>
      <div className="cb-arrow">{document.documentElement.dir === 'rtl' ? '←' : '→'}</div>
    </div>
  )
}

function StarRow({ avg }) {
  return (
    <div style={{ display:'flex', gap:1 }}>
      {[1,2,3,4,5].map(i => (
        <svg key={i} viewBox="0 0 24 24" style={{width:12,height:12}}
          fill={avg >= i ? '#c9a84c' : avg >= i-0.5 ? 'url(#half)' : 'none'}
          stroke="#c9a84c" strokeWidth="2">
          <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
        </svg>
      ))}
    </div>
  )
}

function ScissorsIconLg() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{width:48,height:48,opacity:0.2}}><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg> }
