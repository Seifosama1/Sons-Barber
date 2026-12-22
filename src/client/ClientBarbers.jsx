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
  uploadStoryMedia,
  createStory,
  fetchActiveStories,
  fetchUserStoryStates,
  markStorySeen,
  toggleStoryLike,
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
  const [addSheetOpen, setAddSheetOpen] = useState(false)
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
    setToast({ msg: 'Uploading...', type: 'warning', duration: 15000 })

    try {
      const { secureUrl, mediaType } = await uploadStoryMedia(file)
      await createStory({
        userId: currentUser.id,
        mediaUrl: secureUrl,
        mediaType,
      })
      setToast({ msg: 'Story uploaded', type: 'success', duration: 3000 })
      await loadStories(false)
    } catch (err) {
      console.error('[Stories] Upload error:', err)
      setToast({ msg: err?.message || 'Upload failed', type: 'error', duration: 4000 })
    } finally {
      setUploadingStory(false)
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

  function openMyStory() {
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
      {/* ── Stories Bar ── */}
      <div className="stories-section">
        <div className="stories-header">
          <span className="stories-title">Top cuts of the week</span>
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
          likedIds={likedIds}
          onMarkSeen={handleMarkSeen}
          onToggleLike={handleToggleLike}
          onClose={() => setViewerState(null)}
        />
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
        <div className="cb-avatar" style={{ overflow: 'hidden' }}>
          {barber.avatar_url ? (
            <img src={barber.avatar_url} alt={barber.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          ) : (
            barber.name[0]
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
