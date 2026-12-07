import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { useLang } from '../context/LanguageContext'

const DISMISSED_KEY = 'sonsbarber_dismissed_ratings'

function getDismissedIds() {
  try {
    const raw = sessionStorage.getItem(DISMISSED_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function addDismissedId(id) {
  try {
    const ids = getDismissedIds()
    if (!ids.includes(id)) {
      sessionStorage.setItem(DISMISSED_KEY, JSON.stringify([...ids, id]))
    }
  } catch {
    // ignore storage errors
  }
}

export default function RatingPopupModal({ user, barbers = [], onRated }) {
  const { lang } = useLang()
  const [activeNotif, setActiveNotif] = useState(null)
  const [barberInfo, setBarberInfo] = useState(null)
  const [stars, setStars] = useState(0)
  const [hover, setHover] = useState(0)
  const [comment, setComment] = useState('')
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (!user?.id) return
    let cancelled = false

    async function checkPendingRating() {
      const { data: notifs } = await supabase
        .from('notifications')
        .select('id, action_url, title, body, sent_at')
        .eq('target_user_id', user.id)
        .eq('type', 'rating_request')
        .order('sent_at', { ascending: false })
        .limit(5)

      if (cancelled || !notifs?.length) return

      const notifIds = notifs.map(n => n.id)
      const { data: existingRatings } = await supabase
        .from('barber_ratings')
        .select('notification_id')
        .eq('client_id', user.id)
        .in('notification_id', notifIds)

      if (cancelled) return

      const ratedIds = new Set((existingRatings || []).map(r => r.notification_id))
      const dismissedIds = new Set(getDismissedIds())

      const pending = notifs.find(n => !ratedIds.has(n.id) && !dismissedIds.has(n.id))
      if (!pending) return

      setActiveNotif(pending)

      const barberId = pending.action_url
      if (barberId) {
        const found = barbers.find(b => b.id === barberId)
        if (found) {
          setBarberInfo(found)
        } else {
          const { data: prof } = await supabase
            .from('profiles')
            .select('id, name, avatar_url')
            .eq('id', barberId)
            .maybeSingle()
          if (!cancelled && prof) setBarberInfo(prof)
        }
      }
    }

    checkPendingRating()
    return () => { cancelled = true }
  }, [user?.id])

  if (!activeNotif) return null

  const barberName = barberInfo?.name || (lang === 'ar' ? 'الحلاق' : 'your barber')
  const activeStar = hover || stars

  const starLabelsAr = ['', 'سيء', 'مقبول', 'جيد', 'جيد جداً', 'ممتاز']
  const starLabelsEn = ['', 'Poor', 'Fair', 'Good', 'Great', 'Excellent']
  const starLabel = activeStar ? (lang === 'ar' ? starLabelsAr[activeStar] : starLabelsEn[activeStar]) : ''

  function handleDismiss() {
    addDismissedId(activeNotif.id)
    setActiveNotif(null)
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!stars || saving || done) return
    setSaving(true)

    const payload = {
      barber_id: activeNotif.action_url,
      client_id: user.id,
      rating: stars,
      notification_id: activeNotif.id,
    }
    if (comment.trim()) {
      payload.comment = comment.trim()
    }

    const { error } = await supabase.from('barber_ratings').insert(payload)
    if (error && payload.comment && error.message?.includes('comment')) {
      delete payload.comment
      const { error: retryErr } = await supabase.from('barber_ratings').insert(payload)
      setSaving(false)
      if (!retryErr) finishSuccess()
      return
    }

    setSaving(false)
    if (!error) {
      finishSuccess()
    }
  }

  function finishSuccess() {
    setDone(true)
    if (onRated) onRated()
    setTimeout(() => {
      setActiveNotif(null)
    }, 1200)
  }

  return (
    <div
      onClick={handleDismiss}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 0, 0, 0.78)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1200,
        padding: '16px',
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          position: 'relative',
          width: '100%',
          maxWidth: '370px',
          background: 'linear-gradient(165deg, #1c1c1c 0%, #101010 100%)',
          border: '1px solid rgba(201, 168, 76, 0.35)',
          borderRadius: '20px',
          padding: '26px 20px 22px',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.85)',
          textAlign: 'center',
          color: '#f5f5f5',
        }}
      >
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Close"
          style={{
            position: 'absolute',
            top: '12px',
            right: lang === 'ar' ? 'auto' : '12px',
            left: lang === 'ar' ? '12px' : 'auto',
            width: '30px',
            height: '30px',
            borderRadius: '50%',
            border: '1px solid rgba(255,255,255,0.12)',
            background: 'rgba(255,255,255,0.06)',
            color: '#aaa',
            fontSize: '0.9rem',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          ✕
        </button>

        {/* Barber Avatar */}
        <div
          style={{
            width: '64px',
            height: '64px',
            borderRadius: '50%',
            margin: '0 auto 12px',
            border: '2px solid #C9A84C',
            overflow: 'hidden',
            background: '#222',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '1.5rem',
            fontWeight: 700,
            color: '#C9A84C',
            boxShadow: '0 0 20px rgba(201, 168, 76, 0.25)',
          }}
        >
          {barberInfo?.avatar_url ? (
            <img
              src={barberInfo.avatar_url}
              alt={barberName}
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          ) : (
            barberName.trim()[0]?.toUpperCase() || 'B'
          )}
        </div>

        <h3 style={{ margin: '0 0 6px', fontSize: '1.1rem', fontWeight: 700, color: '#fff' }}>
          {lang === 'ar'
            ? `كيف كانت جلستك مع ${barberName}؟`
            : `How was your session with ${barberName}?`}
        </h3>

        <p style={{ margin: '0 0 16px', fontSize: '0.82rem', color: '#999', lineHeight: 1.4 }}>
          {lang === 'ar'
            ? 'رأيك يهمنا ويساعدنا على تقديم أفضل خدمة دائماً'
            : 'Your feedback helps us keep our service at its best'}
        </p>

        {done ? (
          <div style={{ padding: '18px 0', color: '#2ecc71', fontSize: '1rem', fontWeight: 700 }}>
            ✓ {lang === 'ar' ? 'شكراً على تقييمك!' : 'Thank you for your rating!'}
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            {/* 5-Star Rating */}
            <div style={{ display: 'flex', justifyContent: 'center', gap: '8px', marginBottom: '6px' }}>
              {[1, 2, 3, 4, 5].map(i => (
                <button
                  key={i}
                  type="button"
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(0)}
                  onClick={() => setStars(i)}
                  style={{
                    fontSize: '2rem',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: activeStar >= i ? '#C9A84C' : '#3a3a3a',
                    transition: 'transform 0.15s, color 0.15s',
                    transform: activeStar >= i ? 'scale(1.15)' : 'scale(1)',
                    padding: '2px',
                    lineHeight: 1,
                  }}
                >
                  ★
                </button>
              ))}
            </div>

            <div style={{ height: '18px', fontSize: '0.78rem', color: '#C9A84C', fontWeight: 600, marginBottom: '12px' }}>
              {starLabel}
            </div>

            {/* Optional Comment */}
            <textarea
              value={comment}
              onChange={e => setComment(e.target.value)}
              placeholder={lang === 'ar' ? 'أضف تعليقك (اختياري)...' : 'Add a comment (optional)...'}
              rows={2}
              maxLength={300}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                background: 'rgba(255, 255, 255, 0.04)',
                border: '1px solid rgba(255, 255, 255, 0.12)',
                borderRadius: '12px',
                padding: '10px 12px',
                color: '#fff',
                fontSize: '0.84rem',
                resize: 'none',
                outline: 'none',
                marginBottom: '14px',
                fontFamily: 'inherit',
              }}
            />

            <button
              type="submit"
              disabled={!stars || saving}
              style={{
                width: '100%',
                padding: '12px',
                borderRadius: '12px',
                border: 'none',
                background: stars
                  ? 'linear-gradient(135deg, #d4b45c 0%, #b68f32 100%)'
                  : 'rgba(255,255,255,0.08)',
                color: stars ? '#111' : '#666',
                fontWeight: 700,
                fontSize: '0.92rem',
                cursor: stars && !saving ? 'pointer' : 'not-allowed',
                transition: 'opacity 0.2s',
                marginBottom: '8px',
              }}
            >
              {saving
                ? (lang === 'ar' ? 'جاري الإرسال...' : 'Submitting...')
                : (lang === 'ar' ? 'إرسال التقييم' : 'Submit Rating')}
            </button>

            <button
              type="button"
              onClick={handleDismiss}
              style={{
                background: 'none',
                border: 'none',
                color: '#777',
                fontSize: '0.8rem',
                cursor: 'pointer',
                padding: '4px 10px',
              }}
            >
              {lang === 'ar' ? 'لاحقاً' : 'Maybe later'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
