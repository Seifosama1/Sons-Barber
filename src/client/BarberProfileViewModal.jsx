import React, { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { serviceUpdate } from '../lib/serviceDb'
import { useLang } from '../context/LanguageContext'
import BookingSheet from './BookingSheet'

// Helper to parse likes and clean display caption
export function parsePostLikes(rawCaption) {
  if (!rawCaption) return { uids: [], displayCaption: '' }
  const match = rawCaption.match(/<!--LIKES:(\[.*?\])-->/)
  let uids = []
  let displayCaption = rawCaption
  if (match) {
    try {
      uids = JSON.parse(match[1])
      if (!Array.isArray(uids)) uids = []
    } catch {
      uids = []
    }
    displayCaption = rawCaption.replace(/<!--LIKES:\[.*?\]-->/, '').trim()
  }
  return { uids, displayCaption }
}

export function formatPostWithLikes(displayCaption, uids) {
  const clean = (displayCaption || '').trim()
  return `${clean}<!--LIKES:${JSON.stringify(uids)}-->`
}

export default function BarberProfileViewModal({ barber, onClose, currentUserId, onNavigateTab, user }) {
  const { t, lang } = useLang()
  const [profile, setProfile] = useState(barber || {})
  const [posts, setPosts] = useState([])
  const [loading, setLoading] = useState(true)
  const [likedPosts, setLikedPosts] = useState({})
  const [animatingHeart, setAnimatingHeart] = useState(null)
  const [previewMedia, setPreviewMedia] = useState(null)
  const [zoomScale, setZoomScale] = useState(1)
  const imgRef = React.useRef(null)
  const pinchRef = React.useRef({ dist: 0, scale: 1 })
  const [showAvatarZoom, setShowAvatarZoom] = useState(false)
  const [showBooking, setShowBooking] = useState(false)
  const [isBooked, setIsBooked] = useState(false)
  const [queueStatus, setQueueStatus] = useState(null)

  useEffect(() => {
    if (barber?.id) {
      fetchBarberDetails()
      fetchBarberPosts()
      fetchClientBarberStatus()
    }
  }, [barber?.id, currentUserId])

  async function fetchClientBarberStatus() {
    if (!currentUserId || !barber?.id) return
    const [{ data: appts }, { data: wl }] = await Promise.all([
      supabase
        .from('appointments')
        .select('id')
        .eq('client_id', currentUserId)
        .eq('barber_id', barber.id)
        .in('status', ['pending', 'confirmed'])
        .gte('scheduled_at', new Date().toISOString())
        .limit(1),
      supabase
        .from('waitlist')
        .select('status')
        .eq('client_id', currentUserId)
        .eq('barber_id', barber.id)
        .in('status', ['pending', 'waiting', 'in_service'])
        .limit(1),
    ])
    setIsBooked((appts?.length || 0) > 0)
    setQueueStatus(wl?.[0]?.status || null)
  }

  async function fetchBarberDetails() {
    const { data } = await supabase
      .from('profiles')
      .select('id, name, phone, bio, avatar_url, instagram_url, tiktok_url, whatsapp_phone, rating_avg, rating_count')
      .eq('id', barber.id)
      .single()
    if (data) setProfile(data)
  }

  async function fetchBarberPosts() {
    setLoading(true)
    const { data } = await supabase
      .from('portfolio_photos')
      .select('*')
      .eq('barber_id', barber.id)
      .order('created_at', { ascending: false })

    const parsedPosts = (data || []).map(post => {
      const { uids, displayCaption } = parsePostLikes(post.caption)
      const count = uids.length > 0 ? uids.length : (post.likes_count || 0)
      return {
        ...post,
        caption: displayCaption,
        rawCaption: post.caption,
        liked_uids: uids,
        likes_count: count,
      }
    })

    const initialLikes = {}
    parsedPosts.forEach(post => {
      if (currentUserId && post.liked_uids.includes(currentUserId)) {
        initialLikes[post.id] = true
      }
    })

    setLikedPosts(initialLikes)
    setPosts(parsedPosts)
    setLoading(false)
  }

  async function toggleLike(post) {
    if (!currentUserId) {
      alert(lang === 'en' ? 'Please log in to like posts' : 'يرجى تسجيل الدخول لتسجيل الإعجاب')
      return
    }

    const { uids: currentUids, displayCaption } = parsePostLikes(post.rawCaption || post.caption)
    const isAlreadyLiked = currentUids.includes(currentUserId)
    
    let updatedUids
    if (isAlreadyLiked) {
      updatedUids = currentUids.filter(id => id !== currentUserId)
    } else {
      updatedUids = [...new Set([...currentUids, currentUserId])]
    }

    const newLikedState = !isAlreadyLiked
    const newCount = updatedUids.length
    const newDbCaption = formatPostWithLikes(displayCaption, updatedUids)

    // Optimistic UI updates
    setLikedPosts(prev => ({ ...prev, [post.id]: newLikedState }))

    setPosts(prev =>
      prev.map(p =>
        p.id === post.id
          ? {
              ...p,
              caption: displayCaption,
              rawCaption: newDbCaption,
              liked_uids: updatedUids,
              likes_count: newCount,
            }
          : p
      )
    )

    if (previewMedia && previewMedia.id === post.id) {
      setPreviewMedia(prev => ({
        ...prev,
        caption: displayCaption,
        likes_count: newCount,
        post: {
          ...prev.post,
          caption: displayCaption,
          rawCaption: newDbCaption,
          liked_uids: updatedUids,
          likes_count: newCount,
        }
      }))
    }

    if (newLikedState) {
      setAnimatingHeart(post.id)
      setTimeout(() => setAnimatingHeart(null), 600)
    }

    // Persist to Supabase Database
    try {
      await serviceUpdate(
        'portfolio_photos',
        {
          caption: newDbCaption,
          likes_count: newCount,
        },
        'id',
        post.id
      )
    } catch (err) {
      console.error('Failed to update like in database:', err)
    }
  }

  function formatPostDate(iso) {
    if (!iso) return ''
    const d = new Date(iso)
    const months = lang === 'en'
      ? ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
      : ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر']
    return `${d.getDate()} ${months[d.getMonth()]}`
  }

  // Format clean whatsapp number with country code (removes spaces, +, dashes)
  function getWhatsAppUrl(num) {
    if (!num) return ''
    let cleaned = String(num).replace(/[^0-9]/g, '')
    if (cleaned.startsWith('01')) {
      cleaned = '2' + cleaned // Egypt +20
    } else if (cleaned.startsWith('1') && cleaned.length === 10) {
      cleaned = '20' + cleaned
    }
    return `https://wa.me/${cleaned}`
  }

  function getDist(touches) {
    const dx = touches[0].clientX - touches[1].clientX
    const dy = touches[0].clientY - touches[1].clientY
    return Math.sqrt(dx * dx + dy * dy)
  }

  function handleImgTouchStart(e) {
    if (e.touches.length === 2) {
      pinchRef.current.dist = getDist(e.touches)
      pinchRef.current.scale = zoomScale
    }
  }

  function handleImgTouchMove(e) {
    if (e.touches.length === 2) {
      e.preventDefault()
      const newDist = getDist(e.touches)
      const ratio = newDist / pinchRef.current.dist
      const next = Math.min(4, Math.max(1, pinchRef.current.scale * ratio))
      setZoomScale(next)
    }
  }

  function handleImgTouchEnd(e) {
    if (e.touches.length < 2) {
      setZoomScale(1)
    }
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: '#000',
        zIndex: 1000,
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Header */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          background: 'rgba(0,0,0,0.9)',
          backdropFilter: 'blur(16px)',
          zIndex: 50,
          display: 'flex',
          alignItems: 'center',
          padding: '0.75rem 1rem',
          borderBottom: '1px solid #1a1a1a',
          direction: 'ltr',
        }}
      >
        <button
          onClick={onClose}
          style={{
            background: 'rgba(255,255,255,0.08)',
            border: 'none',
            color: '#fff',
            cursor: 'pointer',
            width: 34,
            height: 34,
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="19" y1="12" x2="5" y2="12" />
            <polyline points="12 19 5 12 12 5" />
          </svg>
        </button>
        <div style={{ flex: 1, textAlign: 'center', fontWeight: 800, fontSize: '1rem', color: '#fff' }}>
          {lang === 'ar' ? 'ملف الحلاق' : 'Barber profile'}
        </div>
        <div style={{ width: 34 }} />
      </header>

      {/* Body */}
      <div style={{ padding: '1.5rem 1.25rem 2rem', maxWidth: 480, margin: '0 auto', width: '100%', boxSizing: 'border-box' }}>

        {/* Avatar centered with gold ring + status dot */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: '1rem' }}>
          <div
            onClick={() => setShowAvatarZoom(true)}
            style={{
              width: 96,
              height: 96,
              borderRadius: '50%',
              background: 'linear-gradient(135deg, #c9a84c, #8b6914)',
              padding: 3,
              cursor: 'pointer',
              position: 'relative',
              marginBottom: '0.75rem',
            }}
          >
            <div style={{
              width: '100%',
              height: '100%',
              borderRadius: '50%',
              background: '#111',
              overflow: 'hidden',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#c9a84c',
              fontSize: '2.4rem',
              fontWeight: 800,
            }}>
              {profile.avatar_url ? (
                <img src={profile.avatar_url} alt={profile.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : (
                profile.name?.[0]?.toUpperCase() || 'B'
              )}
            </div>
            {/* Green online dot */}
            <span style={{
              position: 'absolute',
              bottom: 4,
              right: 4,
              width: 14,
              height: 14,
              borderRadius: '50%',
              background: '#22c55e',
              border: '2px solid #000',
            }} />
          </div>

          {/* Name */}
          <div style={{ fontWeight: 800, fontSize: '1.2rem', color: '#fff', marginBottom: 6 }}>
            {profile.name}
          </div>

          {/* Free now badge */}
          <div style={{
            border: '1.5px solid #22c55e',
            color: '#22c55e',
            borderRadius: 20,
            padding: '2px 14px',
            fontSize: '0.78rem',
            fontWeight: 600,
            marginBottom: 6,
          }}>
            {lang === 'ar' ? 'متاح الآن' : 'Free now'}
          </div>

          {/* Phone */}
          {profile.phone && (
            <div style={{ fontSize: '0.82rem', color: '#666', direction: 'ltr' }}>
              {profile.phone}
            </div>
          )}

          {/* Bio */}
          {profile.bio && (
            <div style={{ fontSize: '0.84rem', color: '#aaa', textAlign: 'center', marginTop: 8, lineHeight: 1.5 }}>
              {profile.bio}
            </div>
          )}
        </div>

        {/* Stats Row — 3 cards */}
        <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.25rem' }}>
          {[
            { value: profile.rating_count || 0, label: lang === 'ar' ? 'تقييمات' : 'Reviews' },
            { value: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <svg viewBox="0 0 24 24" style={{ width: 13, height: 13 }} fill="#c9a84c" stroke="#c9a84c" strokeWidth="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                {(profile.rating_avg || 5.0).toFixed(1)}
              </span>, label: lang === 'ar' ? 'التقييم' : 'Rating', gold: true },
            { value: posts.length, label: lang === 'ar' ? 'منشورات' : 'Posts' },
          ].map((s, i) => (
            <div key={i} style={{
              flex: 1,
              background: '#111',
              borderRadius: 14,
              padding: '0.75rem 0.5rem',
              textAlign: 'center',
              border: '1px solid #1e1e1e',
            }}>
              <div style={{ fontWeight: 800, fontSize: '1.1rem', color: s.gold ? '#c9a84c' : '#fff' }}>
                {s.value}
              </div>
              <div style={{ fontSize: '0.7rem', color: '#666', marginTop: 2 }}>{s.label}</div>
            </div>
          ))}
        </div>

        {/* Social icons */}
        {(() => {
          const socialCount = [profile.tiktok_url, profile.instagram_url, profile.whatsapp_phone].filter(Boolean).length
          if (socialCount === 0) return null
          const socialWidth = socialCount === 1 ? '90%' : socialCount === 2 ? '40%' : '30%'
          return (
            <div style={{ display: 'flex', justifyContent: 'center', gap: '0.75rem', marginBottom: '1.25rem' }}>
              {profile.tiktok_url && (
                <a href={profile.tiktok_url} target="_blank" rel="noreferrer"
                  style={{
                    width: socialWidth, height: 46, borderRadius: 14,
                    background: '#111', border: '1px solid #2a2a2a',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    color: '#fff', textDecoration: 'none',
                  }}>
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                    <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1V9.01a6.33 6.33 0 0 0-.79-.05 6.34 6.34 0 0 0-6.34 6.34 6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.33-6.34V8.69a8.18 8.18 0 0 0 4.78 1.52V6.76a4.85 4.85 0 0 1-1.01-.07z"/>
                  </svg>
                </a>
              )}
              {profile.instagram_url && (
                <a href={profile.instagram_url} target="_blank" rel="noreferrer"
                  style={{
                    width: socialWidth, height: 46, borderRadius: 14,
                    background: 'linear-gradient(45deg, #f09433, #e6683c, #dc2743, #cc2366, #bc1888)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    color: '#fff', textDecoration: 'none',
                  }}>
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="2" y="2" width="20" height="20" rx="5" ry="5"/>
                    <circle cx="12" cy="12" r="4"/>
                    <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/>
                  </svg>
                </a>
              )}
              {profile.whatsapp_phone && (
                <a href={getWhatsAppUrl(profile.whatsapp_phone)} target="_blank" rel="noreferrer"
                  style={{
                    width: socialWidth, height: 46, borderRadius: 14,
                    background: '#25D366',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    color: '#fff', textDecoration: 'none',
                  }}>
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413z"/>
                  </svg>
                </a>
              )}
            </div>
          )
        })()}

        {/* Action buttons */}
        <div style={{ display: 'flex', gap: '0.65rem', marginBottom: '1.5rem' }}>
          <button
            onClick={() => !isBooked && setShowBooking(true)}
            disabled={isBooked}
            style={{
              flex: 1,
              padding: '0.8rem 0.9rem',
              borderRadius: 16,
              background: isBooked ? '#16140c' : 'linear-gradient(135deg, #c9a84c, #e8c96d)',
              border: isBooked ? '1px solid rgba(201,168,76,0.35)' : 'none',
              color: isBooked ? '#e8c96d' : '#000',
              fontWeight: 700,
              fontSize: '0.84rem',
              cursor: isBooked ? 'default' : 'pointer',
              whiteSpace: 'nowrap',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              boxShadow: isBooked ? 'none' : '0 4px 16px rgba(201,168,76,0.25)',
            }}
          >
            {isBooked ? (
              <>
                <span style={{ width: 20, height: 20, borderRadius: '50%', background: 'rgba(201,168,76,0.2)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="#e8c96d" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                </span>
                <span>{lang === 'ar' ? 'تم الحجز' : 'Booked'}</span>
              </>
            ) : (
              <span>{lang === 'ar' ? 'احجز موعد' : 'Book an appointment'}</span>
            )}
          </button>
          <button
            onClick={() => { onClose(); if (onNavigateTab) onNavigateTab('waitlist') }}
            style={{
              flex: 1,
              padding: '0.8rem 0.9rem',
              borderRadius: 16,
              background: queueStatus === 'pending' ? '#17140b' : queueStatus ? '#0c1810' : '#141414',
              border: queueStatus === 'pending' ? '1px solid rgba(201,168,76,0.35)' : queueStatus ? '1px solid rgba(34,197,94,0.35)' : '1px solid #262626',
              color: queueStatus === 'pending' ? '#e8c96d' : queueStatus ? '#4ade80' : '#fff',
              fontWeight: 700,
              fontSize: '0.84rem',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              whiteSpace: 'nowrap',
            }}
          >
            {queueStatus === 'pending' ? (
              <>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#e8c96d', display: 'inline-block', flexShrink: 0 }} />
                <span>{lang === 'ar' ? 'قيد المراجعة' : 'Pending Review'}</span>
              </>
            ) : queueStatus ? (
              <>
                <span style={{ width: 20, height: 20, borderRadius: '50%', background: 'rgba(34,197,94,0.18)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="#4ade80" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                </span>
                <span>{lang === 'ar' ? 'مسجل' : 'Registered'}</span>
              </>
            ) : (
              <>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#22c55e', display: 'inline-block', flexShrink: 0 }} />
                <span>{lang === 'ar' ? 'انضم للطابور' : 'Join live queue'}</span>
              </>
            )}
          </button>
        </div>

        {/* Gallery section */}
        <div style={{ borderTop: '1px solid #1a1a1a', paddingTop: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem', direction: 'ltr' }}>
            <span style={{ color: '#c9a84c', fontWeight: 700, fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: 6 }}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/>
                <rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>
              </svg>
              {lang === 'ar' ? 'المعرض' : 'Gallery'}
            </span>
            <span style={{ color: '#888', fontSize: '0.8rem' }}>
              {lang === 'ar'
                ? `${posts.length} منشور`
                : posts.length === 1 ? '1 post' : `${posts.length} posts`}
            </span>
          </div>

          {loading ? (
            <div style={{ display: 'flex', justifyContent: 'center', padding: '2rem' }}>
              <div className="app-spinner" style={{ width: 28, height: 28 }} />
            </div>
          ) : posts.length === 0 ? (
            <div style={{ textAlign: 'center', color: '#444', padding: '2rem 0', fontSize: '0.9rem' }}>
              {lang === 'ar' ? 'لا توجد منشورات بعد' : 'No posts yet'}
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 3, direction: 'ltr' }}>
              {posts.map(post => {
                const isVideo = post.media_type === 'video' || post.photo_url?.match(/\.(mp4|webm|mov)$/i)
                const isLiked = !!likedPosts[post.id]
                return (
                  <div
                    key={post.id}
                    onClick={() => { setZoomScale(1); setPreviewMedia({ id: post.id, url: post.photo_url, type: isVideo ? 'video' : 'image', caption: post.caption, likes_count: post.likes_count || 0, post }) }}
                    style={{ position: 'relative', aspectRatio: '1/1', background: '#111', borderRadius: 10, cursor: 'pointer', overflow: 'hidden' }}
                  >
                    {isVideo ? (
                      <video src={post.photo_url} style={{ width: '100%', height: '100%', objectFit: 'cover' }} muted playsInline />
                    ) : post.photo_url ? (
                      <img src={post.photo_url} alt={post.caption || ''} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      /* placeholder when no image */
                      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#c9a84c', opacity: 0.4 }}>
                        <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                          <circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/>
                          <line x1="20" y1="4" x2="8.12" y2="15.88"/>
                          <line x1="14.47" y1="14.48" x2="20" y2="20"/>
                          <line x1="8.12" y1="8.12" x2="12" y2="12"/>
                        </svg>
                      </div>
                    )}
                    {isVideo && (
                      <span style={{ position: 'absolute', top: 5, left: 5, color: '#fff', fontSize: '0.7rem', background: 'rgba(0,0,0,0.5)', padding: '2px 4px', borderRadius: 4 }}>▶</span>
                    )}
                    {post.likes_count > 0 && (
                      <span style={{ position: 'absolute', bottom: 4, right: 4, color: isLiked ? '#c9a84c' : '#fff', fontSize: '0.68rem', fontWeight: 700, background: 'rgba(0,0,0,0.6)', padding: '1px 5px', borderRadius: 6, display: 'flex', alignItems: 'center', gap: 2 }}>
                        ♥ {post.likes_count}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Avatar Zoom Modal */}
      {showAvatarZoom && (
        <div onClick={() => setShowAvatarZoom(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.92)', backdropFilter: 'blur(12px)', zIndex: 1400, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
          <button onClick={() => setShowAvatarZoom(false)} style={{ position: 'absolute', top: 20, right: 20, background: '#222', color: '#fff', border: 'none', borderRadius: '50%', width: 38, height: 38, fontSize: '1.2rem', cursor: 'pointer' }}>✕</button>
          <div onClick={e => e.stopPropagation()} style={{ width: 220, height: 220, borderRadius: '50%', overflow: 'hidden', border: '3px solid #c9a84c', boxShadow: '0 10px 40px rgba(0,0,0,0.8)' }}>
            {profile.avatar_url ? (
              <img src={profile.avatar_url} alt={profile.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#222', color: '#c9a84c', fontSize: '4rem', fontWeight: 800 }}>
                {profile.name?.[0]?.toUpperCase() || 'B'}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Booking Sheet — preselects this barber */}
      {showBooking && (
        <BookingSheet
          user={user}
          initialBarber={profile}
          onClose={() => setShowBooking(false)}
          onBooked={() => setShowBooking(false)}
        />
      )}

      {/* Full Screen Media Preview */}
      {previewMedia && (        <div onClick={() => { setZoomScale(1); setPreviewMedia(null) }} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.95)', backdropFilter: 'blur(15px)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', zIndex: 1300, padding: '1rem' }}>
          <div style={{ position: 'absolute', top: 16, left: 16, zIndex: 15 }}>
            <button onClick={() => { setZoomScale(1); setPreviewMedia(null) }} style={{ background: 'rgba(255,255,255,0.12)', color: '#fff', border: 'none', borderRadius: '50%', width: 40, height: 40, fontSize: '1.2rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', backdropFilter: 'blur(8px)' }}>✕</button>
          </div>
          <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 480, maxHeight: '80vh', background: '#050505', borderRadius: 20, overflow: 'hidden', boxShadow: '0 25px 60px rgba(0,0,0,0.95)', display: 'flex', flexDirection: 'column', border: '1px solid #2a2a2a', position: 'relative' }}>
            <div style={{ width: '100%', maxHeight: '68vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#000', overflow: 'hidden' }}>
              {previewMedia.type === 'video' ? (
                <video src={previewMedia.url} controls autoPlay playsInline style={{ width: '100%', maxHeight: '68vh', objectFit: 'contain' }} />
              ) : (
                <img
                  ref={imgRef}
                  src={previewMedia.url}
                  alt="Preview"
                  onTouchStart={handleImgTouchStart}
                  onTouchMove={handleImgTouchMove}
                  onTouchEnd={handleImgTouchEnd}
                  style={{ width: '100%', maxHeight: '68vh', objectFit: 'contain', transform: `scale(${zoomScale})`, transformOrigin: 'center', transition: zoomScale === 1 ? 'transform 0.2s ease' : 'none', touchAction: 'none' }}
                />
              )}
            </div>
            <div style={{ padding: '0.85rem 1rem', background: '#111', borderTop: '1px solid #222', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, direction: lang === 'en' ? 'ltr' : 'rtl' }}>
              <div style={{ color: '#eee', fontSize: '0.88rem', flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{previewMedia.caption || t('bpvDefaultCaption')}</div>
              {previewMedia.post && (
                <button className={`bp-like-btn ${likedPosts[previewMedia.id] ? 'liked' : ''} ${animatingHeart === previewMedia.id ? 'animating' : ''}`} onClick={e => { e.stopPropagation(); toggleLike(previewMedia.post) }}>
                  <svg viewBox="0 0 24 24" width="22" height="22" fill={likedPosts[previewMedia.id] ? '#c9a84c' : 'none'} stroke={likedPosts[previewMedia.id] ? '#c9a84c' : '#888'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
                  </svg>
                  <span style={{ fontSize: '0.9rem', fontWeight: 700, color: likedPosts[previewMedia.id] ? '#c9a84c' : '#aaa' }}>{previewMedia.likes_count || 0}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
