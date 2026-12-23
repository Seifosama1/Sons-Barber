import { useState, useRef, useEffect, useCallback } from 'react'
import { useAuth } from '../context/AuthContext'
import { useLang } from '../context/LanguageContext'
import { supabase } from '../lib/supabase'
import { serviceUpload } from '../lib/storageUpload'
import { serviceUpdate, serviceSelect } from '../lib/serviceDb'
import { notifyRescheduleRequest } from '../lib/usePushNotifications'
import Toast from '../components/Toast'
import { ClientProfileSkeleton } from '../components/ClientSkeletons'
import StoryViewerModal from './StoryViewerModal'
import {
  fetchActiveStories,
  fetchUserStoryStates,
  markStorySeen,
  toggleStoryLike,
  deleteStory,
} from '../lib/storiesService'

export default function ClientProfile({ user, onOpenSettings }) {
  const { t, lang } = useLang()
  const [copied, setCopied]         = useState(false)
  const [toast, setToast]           = useState(null)
  const [avatarUrl, setAvatarUrl]   = useState(user?.avatar_url || user?.avatarUrl || null)
  const [showAvatarModal, setShowAvatarModal] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const avatarFileRef = useRef(null)

  // Own stories state
  const [myStories, setMyStories] = useState([])
  const [seenIds, setSeenIds] = useState(() => new Set())
  const [likedIds, setLikedIds] = useState(() => new Set())
  const [storyViewerOpen, setStoryViewerOpen] = useState(false)

  const loadMyStories = useCallback(async () => {
    if (!user?.id) return
    try {
      const [allStories, states] = await Promise.all([
        fetchActiveStories({ useEdgeCache: false }),
        fetchUserStoryStates(user.id),
      ])
      setMyStories(allStories.filter((s) => s.user_id === user.id))
      setSeenIds(states.seenIds)
      setLikedIds(states.likedIds)
    } catch {
      // ignore
    }
  }, [user?.id])

  useEffect(() => {
    loadMyStories()
  }, [loadMyStories])

  // Loyalty + sessions state
  const [recentSessions, setRecentSessions]   = useState([])
  const [showAllSessions, setShowAllSessions] = useState(false)
  const [sessionsLoading, setSessionsLoading] = useState(true)

  // Next appointment state
  const [nextAppt, setNextAppt]         = useState(null)
  const [showReschedule, setShowReschedule] = useState(false)
  const [showCancelConfirm, setShowCancelConfirm] = useState(false)
  const [cancellingAppt, setCancellingAppt] = useState(false)

  useEffect(() => {
    if (user?.avatar_url || user?.avatarUrl) {
      setAvatarUrl(user.avatar_url || user.avatarUrl)
    }
  }, [user?.avatar_url, user?.avatarUrl])

  useEffect(() => {
    if (!user?.id) return
    fetchRecentSessions()
    fetchNextAppointment()
  }, [user?.id])

  if (!user?.id) return <ClientProfileSkeleton />

  // ── Fetch next upcoming confirmed appointment ──
  async function fetchNextAppointment() {
    const { data } = await supabase
      .from('appointments')
      .select('id, barber_id, scheduled_at, reschedule_pending, rescheduled_at, barber:barber_id(name), services(name, price)')
      .eq('client_id', user.id)
      .eq('status', 'confirmed')
      .gte('scheduled_at', new Date().toISOString())
      .order('scheduled_at', { ascending: true })
      .limit(1)
      .maybeSingle()
    setNextAppt(data || null)
  }

  // ── Fetch recent sessions (same logic as ClientHome) ──
  async function fetchRecentSessions() {
    setSessionsLoading(true)
    const { data: appts } = await supabase
      .from('appointments')
      .select('id, scheduled_at, created_at, status, barber:barber_id(id, name), services(name, price, discount_pct)')
      .eq('client_id', user.id)
      .order('created_at', { ascending: false })
      .limit(10)

    const { data: txns } = await supabase
      .from('transactions')
      .select('id, barber_id, service_name, price_charged, original_price, discount_pct, created_at, barber:barber_id(name)')
      .eq('client_id', user.id)
      .order('created_at', { ascending: false })
      .limit(10)

    const usedTxnIds = new Set()
    const paidApptIds = new Set()
    const apptList = appts || []

    for (const appt of apptList) {
      if (appt.status !== 'confirmed') continue
      const matchTxn = (txns || []).find(tx =>
        !usedTxnIds.has(tx.id) &&
        tx.barber_id === appt.barber?.id &&
        new Date(tx.created_at) >= new Date(appt.scheduled_at)
      )
      if (matchTxn) {
        usedTxnIds.add(matchTxn.id)
        paidApptIds.add(appt.id)
      }
    }

    const apptSessions = apptList.map(a => ({
      ...a, _paid: paidApptIds.has(a.id), _type: 'appointment',
    }))
    const txnSessions = (txns || [])
      .filter(tx => !usedTxnIds.has(tx.id))
      .map(tx => ({
        id: tx.id, scheduled_at: tx.created_at, created_at: tx.created_at,
        status: 'confirmed', _paid: true, _type: 'transaction',
        barber: tx.barber,
        services: { name: tx.service_name, price: tx.original_price, discount_pct: tx.discount_pct || 0 },
      }))

    const all = [...apptSessions, ...txnSessions]
      .sort((a, b) => new Date(b.created_at || b.scheduled_at) - new Date(a.created_at || a.scheduled_at))
      .slice(0, 10)

    setRecentSessions(all)
    setSessionsLoading(false)
  }

  async function handleCancelAppt() {
    if (!nextAppt) return
    setCancellingAppt(true)
    await supabase.from('appointments').update({ status: 'cancelled' }).eq('id', nextAppt.id)
    setNextAppt(null)
    setShowCancelConfirm(false)
    setCancellingAppt(false)
    setToast({ msg: lang === 'ar' ? 'تم إلغاء الموعد' : 'Appointment cancelled', type: 'success' })
    fetchRecentSessions()
  }

  function copyCode() {
    navigator.clipboard.writeText(user.client_code || '').then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }

  async function handleAvatarChange(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadingAvatar(true)
    const ext = file.name.split('.').pop()
    const path = `avatars/client-${user.id}-${Date.now()}.${ext}`
    const { publicUrl, error: upErr } = await serviceUpload('barber-media', path, file)
    if (upErr) {
      setToast({ msg: 'فشل رفع الصورة: ' + upErr, type: 'error' })
      setUploadingAvatar(false)
      return
    }
    await serviceUpdate('profiles', { avatar_url: publicUrl }, 'id', user.id)
    setAvatarUrl(publicUrl)
    setUploadingAvatar(false)
    setShowAvatarModal(false)
    setToast({ msg: 'تم تحديث الصورة الشخصية بنجاح', type: 'success' })
  }

  async function handleDeleteAvatar() {
    await serviceUpdate('profiles', { avatar_url: null }, 'id', user.id)
    setAvatarUrl(null)
    setShowAvatarModal(false)
    setToast({ msg: 'تم حذف الصورة الشخصية', type: 'success' })
  }

  const initial       = user?.name?.trim()[0]?.toUpperCase() || '?'
  const loyaltyCuts   = user?.loyalty_cuts || 0
  const loyaltyTarget = 10
  const loyaltyProgress = (loyaltyCuts / loyaltyTarget) * 100
  const visibleSessions = showAllSessions ? recentSessions : recentSessions.slice(0, 3)

  function statusLabel(s, paid) {
    if (paid) return lang === 'ar' ? 'تم الدفع' : 'Paid'
    const map = {
      confirmed: lang === 'ar' ? 'مؤكد' : 'Confirmed',
      pending:   lang === 'ar' ? 'معلق' : 'Pending',
      rejected:  lang === 'ar' ? 'مرفوض' : 'Rejected',
      cancelled: lang === 'ar' ? 'ملغي' : 'Cancelled',
      completed: lang === 'ar' ? 'مكتمل' : 'Completed',
    }
    return map[s] || s
  }

  function formatDate(iso) {
    if (!iso) return ''
    const d = new Date(iso)
    return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`
  }

  function formatApptTime(iso) {
    if (!iso) return ''
    const d = new Date(iso)
    const today = new Date()
    const tomorrow = new Date(); tomorrow.setDate(today.getDate() + 1)
    const dayLabel =
      d.toDateString() === today.toDateString()
        ? (lang === 'ar' ? 'اليوم' : 'Today')
        : d.toDateString() === tomorrow.toDateString()
        ? (lang === 'ar' ? 'غداً' : 'Tomorrow')
        : formatDate(iso)
    const h = d.getHours()
    const m = String(d.getMinutes()).padStart(2, '0')
    const period = h < 12 ? (lang === 'ar' ? 'ص' : 'AM') : (lang === 'ar' ? 'م' : 'PM')
    const h12 = h % 12 || 12
    const time = `${h12}:${m} ${period}`
    return `${dayLabel}, ${time}`
  }

  function timeUntil(iso) {
    const diff = new Date(iso) - new Date()
    if (diff <= 0) return null
    const mins = Math.floor(diff / 60000)
    if (mins < 60) return lang === 'ar' ? `خلال ${mins} د` : `in ${mins}m`
    const hrs = Math.floor(mins / 60)
    const rem = mins % 60
    return lang === 'ar' ? `خلال ${hrs}س ${rem}د` : `in ${hrs}h ${rem}m`
  }

  return (
    <div className="cp-page">
      <div className="cp-header">
        <h1 className="cp-title">{t('profileTitle')}</h1>
      </div>

      {/* ── Hero ── */}
      <div className="cp-hero">
        <div className="bp-avatar-wrap">
          <div
            className={`story-ring ${
              myStories.length === 0
                ? 'ring-none'
                : myStories.every((s) => seenIds.has(s.id))
                  ? 'ring-seen'
                  : 'ring-unseen'
            }`}
            style={{ width: 88, height: 88, cursor: 'pointer' }}
            onClick={() => {
              if (myStories.length > 0) setStoryViewerOpen(true)
              else setShowAvatarModal(true)
            }}
          >
            <div className="cp-avatar" style={{ width: '100%', height: '100%', overflow: 'hidden' }}>
              {avatarUrl ? (
                <img src={avatarUrl} alt={user?.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : initial}
            </div>
          </div>
          <button className="bp-avatar-add-btn" onClick={() => setShowAvatarModal(true)} title="تغيير أو حذف الصورة">+</button>
          <input type="file" ref={avatarFileRef} style={{ display: 'none' }} accept="image/*" onChange={handleAvatarChange} />
        </div>
        <div className="cp-name">{user?.name}</div>
        <div className="cp-phone">{user?.phone}</div>
      </div>

      {/* ── Next Appointment card (only when exists) ── */}
      {nextAppt && (
        <div className="cp-next-appt" style={{ margin: '0 1rem' }}>
          <div className="cp-next-appt-label">{lang === 'ar' ? 'الموعد القادم' : 'Next appointment'}</div>
          <div className="cp-next-appt-row">
            <div className="cp-next-appt-time">{formatApptTime(nextAppt.scheduled_at)}</div>
            {timeUntil(nextAppt.scheduled_at) && (
              <span className="cp-next-appt-countdown">{timeUntil(nextAppt.scheduled_at)}</span>
            )}
          </div>
          <div className="cp-next-appt-detail">
            {nextAppt.services?.name} {lang === 'ar' ? 'مع' : 'with'} {nextAppt.barber?.name}
          </div>
          {nextAppt.reschedule_pending ? (
            <div style={{ marginTop: '0.65rem', display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.35rem 0.85rem', borderRadius: 999, background: 'rgba(201,168,76,0.15)', border: '1px solid rgba(201,168,76,0.45)', color: 'var(--gold, #c9a84c)', fontSize: '0.78rem', fontWeight: 700 }}>
              <span>⏳</span>
              <span>{lang === 'ar' ? 'قيد المراجعة' : 'Pending Review'}</span>
            </div>
          ) : (
            <div className="cp-next-appt-actions">
              <button
                className="cp-next-reschedule-btn"
                onClick={() => {
                  if (nextAppt.reschedule_pending) {
                    setToast({ msg: lang === 'ar' ? 'لديك طلب إعادة جدولة قيد المراجعة' : 'You already have a reschedule request under review', type: 'info' })
                    return
                  }
                  setShowReschedule(true)
                }}
              >
                {lang === 'ar' ? 'إعادة الجدولة' : 'Reschedule'}
              </button>
              <button className="cp-next-cancel-btn" onClick={() => setShowCancelConfirm(true)}>
                {lang === 'ar' ? 'إلغاء' : 'Cancel'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── Loyalty Card (new design) ── */}
      <div className="ch-loyalty-card" style={{ margin: '0 1rem' }}>
        <div className="ch-loyalty-hdr">
          <span className="ch-loyalty-title">{t('loyaltyTitle')}</span>
          <span className="ch-loyalty-counter">{loyaltyCuts} / {loyaltyTarget}</span>
        </div>

        <div className="ch-loyalty-dots">
          {Array.from({ length: loyaltyTarget }, (_, i) => {
            const done = i < loyaltyCuts
            const isGift = i === loyaltyTarget - 1
            return (
              <div key={i} className={`ch-loyalty-dot ${done ? 'done' : ''} ${isGift && !done ? 'gift' : ''}`}>
                {done ? (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12"/>
                  </svg>
                ) : isGift ? (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 12 20 22 4 22 4 12"/><rect x="2" y="7" width="20" height="5"/>
                    <line x1="12" y1="22" x2="12" y2="7"/>
                    <path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/>
                    <path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/>
                  </svg>
                ) : null}
              </div>
            )
          })}
        </div>

        <div className="ch-loyalty-sub">
          {lang === 'ar'
            ? `${loyaltyTarget - loyaltyCuts} قصات أخرى حتى خصمك`
            : `${loyaltyTarget - loyaltyCuts} more cuts until your 10% offer`}
        </div>

        <div className="ch-loyalty-divider" />

        <div className="ch-loyalty-code-row">
          <div>
            <div className="ch-loyalty-code-label">{t('loyaltyCode')}</div>
            <div className="ch-loyalty-code">{user?.client_code || '------'}</div>
          </div>
          <button className={`ch-loyalty-copy-btn${copied ? ' copied' : ''}`} onClick={copyCode}>
            {copied ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" style={{ width: 15, height: 15 }}>
                <polyline points="20 6 9 17 4 12"/>
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: 15, height: 15 }}>
                <rect x="9" y="9" width="13" height="13" rx="2"/>
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
              </svg>
            )}
            {copied ? (lang === 'ar' ? 'تم النسخ' : 'Copied!') : (lang === 'ar' ? 'نسخ' : 'Copy')}
          </button>
        </div>
      </div>

      {/* ── Session History (copied from home) ── */}
      {!sessionsLoading && recentSessions.length > 0 && (
        <section style={{ padding: '0 1rem' }}>
          <div className="ch-recent-header">
            <h3>{lang === 'ar' ? 'السجل' : 'History'}</h3>
            {recentSessions.length > 3 && (
              <button className="ch-recent-toggle-btn" onClick={() => setShowAllSessions(v => !v)}>
                {showAllSessions
                  ? (lang === 'ar' ? 'عرض أقل' : 'Show less')
                  : (lang === 'ar' ? `عرض الكل (${recentSessions.length})` : `Show all (${recentSessions.length})`)}
              </button>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {visibleSessions.map(s => {
              const svc = s.services
              const hasDiscount = svc?.discount_pct > 0
              const finalPrice = hasDiscount
                ? Math.round(svc.price * (1 - svc.discount_pct / 100))
                : svc?.price
              const displayStatus = s._paid ? 'paid' : s.status
              const label = statusLabel(s.status, s._paid)

              return (
                <div key={s.id} className="ch-sess-card">
                  <div className="ch-sess-left">
                    <p className="ch-sess-title">{svc?.name || (lang === 'ar' ? 'خدمة' : 'Service')}</p>
                    <p className="ch-sess-meta">
                      {lang === 'ar' ? 'مع' : 'with'} {s.barber?.name || (lang === 'ar' ? 'الحلاق' : 'Barber')}
                      {' · '}{formatDate(s.scheduled_at)}
                    </p>
                    <span className={`ch-sess-tag ${displayStatus}`}>{label}</span>
                  </div>
                  <div className="ch-sess-right">
                    {svc?.price && (
                      <p className="ch-sess-price">
                        {finalPrice} {lang === 'ar' ? 'ج' : 'EGP'}
                        {hasDiscount && <s>{svc.price}</s>}
                      </p>
                    )}
                    {hasDiscount && (
                      <span className="ch-sess-disc-badge">
                        {svc.discount_pct}% {lang === 'ar' ? 'خصم' : 'off'}
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {storyViewerOpen && myStories.length > 0 && (
        <StoryViewerModal
          groups={[
            {
              userId: user.id,
              name: user.name || 'Your story',
              avatar_url: avatarUrl || null,
              stories: myStories,
            },
          ]}
          initialGroupIndex={0}
          currentUserId={user?.id}
          likedIds={likedIds}
          onMarkSeen={async (storyId) => {
            if (!user?.id || seenIds.has(storyId)) return
            setSeenIds((prev) => new Set(prev).add(storyId))
            await markStorySeen(storyId, user.id)
          }}
          onToggleLike={async (story) => {
            if (!user?.id || !story?.id) return
            const currentlyLiked = likedIds.has(story.id)
            setLikedIds((prev) => {
              const next = new Set(prev)
              if (currentlyLiked) next.delete(story.id)
              else next.add(story.id)
              return next
            })
            await toggleStoryLike({
              storyId: story.id,
              userId: user.id,
              currentlyLiked,
              storyOwnerId: story.user_id,
              likerName: user.name,
            })
          }}
          onDeleteStory={async (storyId) => {
            await deleteStory(storyId)
            setStoryViewerOpen(false)
            setToast({ msg: 'Story deleted', type: 'success' })
            loadMyStories()
          }}
          onClose={() => setStoryViewerOpen(false)}
        />
      )}

      {/* ── Avatar Modal ── */}
      {showAvatarModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.92)', zIndex: 1200, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '1rem' }} onClick={() => setShowAvatarModal(false)}>
          <button onClick={() => setShowAvatarModal(false)} style={{ position: 'absolute', top: '1.2rem', right: '1.2rem', background: '#222', border: 'none', color: '#fff', width: 36, height: 36, borderRadius: '50%', fontSize: '1.2rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
          <div style={{ width: 150, height: 150, borderRadius: '50%', overflow: 'hidden', border: '3px solid var(--gold, #c9a84c)', background: 'linear-gradient(135deg, #c9a84c, #8b6914)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#000', fontSize: '3.5rem', fontWeight: 800, marginBottom: '1.5rem' }}>
            {avatarUrl ? <img src={avatarUrl} alt={user?.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span>{initial}</span>}
          </div>
          <div style={{ display: 'flex', gap: '0.75rem' }} onClick={e => e.stopPropagation()}>
            <button
              className="bp-modal-btn edit"
              onClick={() => { setShowAvatarModal(false); avatarFileRef.current?.click() }}
              aria-label="Edit profile picture"
              title="Edit profile picture"
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 44, height: 44, padding: 0, borderRadius: '50%' }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
              </svg>
            </button>
            {avatarUrl && (
              <button
                className="bp-modal-btn delete"
                onClick={handleDeleteAvatar}
                aria-label="Delete profile picture"
                title="Delete profile picture"
                style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 44, height: 44, padding: 0, borderRadius: '50%' }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                  <line x1="10" y1="11" x2="10" y2="17" />
                  <line x1="14" y1="11" x2="14" y2="17" />
                </svg>
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── Cancel Confirm Modal ── */}
      {showCancelConfirm && nextAppt && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.85)', zIndex: 1300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.5rem' }} onClick={() => setShowCancelConfirm(false)}>
          <div style={{ background: '#111', border: '1px solid #2a2a2a', borderRadius: 20, padding: '1.75rem', width: '100%', maxWidth: 360, textAlign: 'center' }} onClick={e => e.stopPropagation()}>
            <div style={{ width: 52, height: 52, borderRadius: '50%', background: 'rgba(231,76,60,0.12)', border: '1px solid rgba(231,76,60,0.3)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1rem', color: '#e74c3c' }}>
              <TrashIcon />
            </div>
            <div style={{ fontWeight: 800, fontSize: '1.1rem', marginBottom: '0.65rem' }}>
              {lang === 'ar' ? 'إلغاء الموعد؟' : 'Cancel this appointment?'}
            </div>
            <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', lineHeight: 1.65, marginBottom: '1.5rem' }}>
              {lang === 'ar'
                ? `موعدك لـ ${nextAppt.services?.name} مع ${nextAppt.barber?.name}، ${formatApptTime(nextAppt.scheduled_at)}، سيتم إلغاؤه. لا يمكن التراجع عن ذلك.`
                : `Your appointment for ${nextAppt.services?.name} with ${nextAppt.barber?.name}, ${formatApptTime(nextAppt.scheduled_at)}, will be cancelled. This can't be undone.`}
            </div>
            <div style={{ display: 'flex', gap: '0.75rem' }}>
              <button onClick={() => setShowCancelConfirm(false)} style={{ flex: 1, padding: '0.85rem', borderRadius: 14, background: '#1a1a1a', border: '1px solid #2a2a2a', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>
                {lang === 'ar' ? 'احتفظ به' : 'Keep it'}
              </button>
              <button onClick={handleCancelAppt} disabled={cancellingAppt} style={{ flex: 1, padding: '0.85rem', borderRadius: 14, background: '#e74c3c', border: 'none', color: '#fff', fontWeight: 800, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {cancellingAppt
                  ? <span className="btn-spinner" style={{ width: 16, height: 16, borderTopColor: '#fff' }} />
                  : (lang === 'ar' ? 'نعم، إلغاء' : 'Yes, cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Reschedule Sheet ── */}
      {showReschedule && nextAppt && (
        <RescheduleSheet
          appt={nextAppt}
          user={user}
          lang={lang}
          formatApptTime={formatApptTime}
          onClose={() => setShowReschedule(false)}
          onRescheduled={(newTime) => {
            setShowReschedule(false)
            setNextAppt(prev => ({ ...prev, reschedule_pending: true, rescheduled_at: newTime }))
            setToast({ msg: lang === 'ar' ? 'تم إرسال طلب إعادة الجدولة' : 'Reschedule request sent', type: 'success' })
          }}
        />
      )}

      {toast && <Toast msg={toast.msg} type={toast.type} onDone={() => setToast(null)} />}
    </div>
  )
}

/* ── Reschedule Sheet ── */
function RescheduleSheet({ appt, user, lang, formatApptTime, onClose, onRescheduled }) {
  const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const DAYS_SHORT_AR = ['أحد', 'اثن', 'ثلا', 'أرب', 'خمس', 'جمع', 'سبت']
  const MONTHS_AR = ['يناير','فبراير','مارس','إبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر']

  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(); d.setDate(d.getDate() + i); return d
  })

  const [selDay, setSelDay]   = useState(new Date(appt.scheduled_at))
  const [selHour, setSelHour] = useState(new Date(appt.scheduled_at).getHours())
  const [selMin, setSelMin]   = useState(new Date(appt.scheduled_at).getMinutes())
  const [saving, setSaving]   = useState(false)
  const [bookedSlots, setBookedSlots] = useState(new Set())

  useEffect(() => {
    let active = true
    async function loadBooked() {
      if (!appt?.barber_id) return
      const start = new Date(selDay); start.setHours(0, 0, 0, 0)
      const end   = new Date(selDay); end.setHours(23, 59, 59, 999)
      const { data } = await serviceSelect(
        `appointments?select=id,scheduled_at&barber_id=eq.${appt.barber_id}&status=in.(pending,confirmed)&id=neq.${appt.id}&scheduled_at=gte.${start.toISOString()}&scheduled_at=lte.${end.toISOString()}`
      )
      if (!active) return
      const taken = new Set()
      ;(data || []).forEach(r => {
        const d = new Date(r.scheduled_at)
        taken.add(`${d.getHours()}:${d.getMinutes()}`)
      })
      setBookedSlots(taken)
    }
    loadBooked()
    return () => { active = false }
  }, [selDay, appt?.barber_id, appt?.id])

  // Time slots every 30 min 8am-10pm
  const TIME_SLOTS = []
  for (let h = 8; h <= 22; h++) {
    for (const m of [0, 30]) {
      if (h === 22 && m === 30) break
      TIME_SLOTS.push({ h, m })
    }
  }

  function timeLabel(h, m) {
    const period = h < 12 ? (lang === 'ar' ? 'ص' : 'AM') : (lang === 'ar' ? 'م' : 'PM')
    const h12 = h % 12 || 12
    return `${h12}:${String(m).padStart(2, '0')} ${period}`
  }

  function newDateLabel() {
    const d = new Date(selDay)
    if (lang === 'ar') {
      const DAYS_AR = ['الأحد','الإثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت']
      return `${DAYS_AR[d.getDay()]} ${d.getDate()} ${MONTHS_AR[d.getMonth()]} - ${timeLabel(selHour, selMin)}`
    }
    return `${DAYS_SHORT[d.getDay()]} ${d.getDate()} ${d.toLocaleString('en', { month: 'short' })} - ${timeLabel(selHour, selMin)}`
  }

  async function handleSave() {
    setSaving(true)
    const newDate = new Date(selDay)
    newDate.setHours(selHour, selMin, 0, 0)
    const newIso = newDate.toISOString()

    // Step A: update appointment with pending reschedule
    const { error: updErr } = await supabase
      .from('appointments')
      .update({
        rescheduled_at:     newIso,
        reschedule_pending: true,
        rescheduled_by:     'client',
      })
      .eq('id', appt.id)
      .eq('reschedule_pending', false)

    if (updErr) {
      setSaving(false)
      return
    }

    // Step B: fetch admin user id & language
    const { data: adminRows } = await serviceSelect('profiles?select=id,lang&role=eq.admin&limit=1')
    const adminProfile = adminRows?.[0] || null

    // Step C: fetch barber language
    const { data: barberRows } = appt.barber_id
      ? await serviceSelect(`profiles?select=id,lang&id=eq.${appt.barber_id}&limit=1`)
      : { data: [] }
    const barberProfile = barberRows?.[0] || null

    // Step D: notify admin & barber
    await notifyRescheduleRequest({
      clientName:    user?.name || (lang === 'ar' ? 'عميل' : 'Client'),
      oldTime:       formatApptTime(appt.scheduled_at),
      newTime:       formatApptTime(newIso),
      adminUserId:   adminProfile?.id,
      barberId:      appt.barber_id,
      appointmentId: appt.id,
      adminLang:     adminProfile?.lang || 'ar',
      barberLang:    'en',
    })

    setSaving(false)
    onRescheduled(newIso)
  }

  const origLabel = (() => {
    const d = new Date(appt.scheduled_at)
    const today = new Date()
    const tomorrow = new Date(); tomorrow.setDate(today.getDate() + 1)
    const day = d.toDateString() === today.toDateString()
      ? (lang === 'ar' ? 'اليوم' : 'Today')
      : d.toDateString() === tomorrow.toDateString()
      ? (lang === 'ar' ? 'غداً' : 'Tomorrow')
      : `${d.getDate()}/${d.getMonth() + 1}`
    const h = d.getHours()
    const m = String(d.getMinutes()).padStart(2, '0')
    const period = h < 12 ? (lang === 'ar' ? 'ص' : 'AM') : (lang === 'ar' ? 'م' : 'PM')
    const h12 = h % 12 || 12
    return `${day} - ${h12}:${m} ${period}`
  })()

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 1300, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }} onClick={onClose}>
      <div style={{ background: '#0f0f0f', borderRadius: '24px 24px 0 0', padding: '1.25rem 1.25rem 2rem', maxHeight: '88vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>

        {/* Handle */}
        <div style={{ width: 36, height: 4, background: '#2a2a2a', borderRadius: 2, margin: '0 auto 1.25rem' }} />

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem' }}>
          <button onClick={onClose} style={{ width: 32, height: 32, borderRadius: '50%', background: '#1a1a1a', border: '1px solid #2a2a2a', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
          <span style={{ fontWeight: 800, fontSize: '1.05rem' }}>{lang === 'ar' ? 'إعادة الجدولة' : 'Reschedule'}</span>
          <div style={{ width: 32 }} />
        </div>

        {/* Current appointment info */}
        <div style={{ background: '#161616', border: '1px solid #2a2a2a', borderRadius: 14, padding: '0.85rem 1rem', marginBottom: '1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontWeight: 700, fontSize: '0.9rem' }}>{appt.services?.name} {lang === 'ar' ? 'مع' : 'with'} {appt.barber?.name}</span>
          <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', direction: 'ltr' }}>{origLabel}</span>
        </div>

        {/* Day picker */}
        <div style={{ marginBottom: '1rem' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '0.5rem', textAlign: lang === 'ar' ? 'right' : 'left' }}>
            {lang === 'ar' ? 'اختر يوماً جديداً' : 'Pick a new day'}
          </div>
          <div style={{ display: 'flex', gap: '0.4rem', overflowX: 'auto', paddingBottom: 4 }}>
            {days.map((d, i) => {
              const isSel = d.toDateString() === new Date(selDay).toDateString()
              return (
                <button
                  key={i}
                  onClick={() => setSelDay(d)}
                  style={{ flex: '0 0 52px', display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '0.6rem 0.3rem', borderRadius: 12, border: `1px solid ${isSel ? 'var(--gold)' : '#2a2a2a'}`, background: isSel ? 'var(--gold)' : '#161616', color: isSel ? '#000' : '#fff', cursor: 'pointer', gap: 2 }}
                >
                  <span style={{ fontSize: '0.65rem', fontWeight: 600, opacity: 0.75 }}>
                    {lang === 'ar' ? DAYS_SHORT_AR[d.getDay()] : DAYS_SHORT[d.getDay()]}
                  </span>
                  <span style={{ fontSize: '1.1rem', fontWeight: 800 }}>{d.getDate()}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Time picker */}
        <div style={{ marginBottom: '1.25rem' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '0.5rem', textAlign: lang === 'ar' ? 'right' : 'left' }}>
            {lang === 'ar' ? 'اختر وقتاً جديداً' : 'Pick a new time'}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.4rem' }}>
            {TIME_SLOTS.map(({ h, m }) => {
              const isSel = h === selHour && m === selMin
              const isBooked = bookedSlots.has(`${h}:${m}`)
              return (
                <button
                  key={`${h}:${m}`}
                  disabled={isBooked}
                  onClick={() => { if (!isBooked) { setSelHour(h); setSelMin(m) } }}
                  style={{
                    padding: '0.6rem 0',
                    borderRadius: 10,
                    border: `1px solid ${isSel ? 'var(--gold)' : '#2a2a2a'}`,
                    background: isBooked ? '#121212' : isSel ? 'var(--gold)' : '#161616',
                    color: isBooked ? '#555' : isSel ? '#000' : '#fff',
                    fontWeight: isSel ? 700 : 400,
                    fontSize: '0.82rem',
                    cursor: isBooked ? 'not-allowed' : 'pointer',
                    opacity: isBooked ? 0.45 : 1,
                    textDecoration: isBooked ? 'line-through' : 'none',
                    direction: 'ltr',
                  }}
                >
                  {timeLabel(h, m)}
                </button>
              )
            })}
          </div>
        </div>

        {/* Summary */}
        <div style={{ background: '#161616', border: '1px solid #2a2a2a', borderRadius: 14, padding: '0.85rem 1rem', marginBottom: '1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{lang === 'ar' ? 'الموعد الجديد' : 'New time'}</span>
          <span style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--gold)', direction: 'ltr' }}>{newDateLabel()}</span>
        </div>

        {/* Actions */}
        <div style={{ display: 'flex', gap: '0.75rem' }}>
          <button onClick={onClose} style={{ flex: 1, padding: '0.85rem', borderRadius: 14, background: '#1a1a1a', border: '1px solid #2a2a2a', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>
            {lang === 'ar' ? 'الإبقاء على الموعد' : 'Keep current'}
          </button>
          <button onClick={handleSave} disabled={saving} style={{ flex: 2, padding: '0.85rem', borderRadius: 14, background: 'linear-gradient(135deg, var(--gold), var(--gold-light))', border: 'none', color: '#000', fontWeight: 800, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {saving
              ? <span className="btn-spinner" style={{ width: 16, height: 16, borderTopColor: '#000' }} />
              : (lang === 'ar' ? 'تأكيد الموعد الجديد' : 'Confirm new time')}
          </button>
        </div>

      </div>
    </div>
  )
}

function CopyIcon()  { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{width:18,height:18}}><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> }
function CheckIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="#2ecc71" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{width:18,height:18}}><polyline points="20 6 9 17 4 12"/></svg> }
function TrashIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{width:22,height:22}}><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg> }
