import { useState, useEffect, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { serviceInsert, serviceSelect } from '../lib/serviceDb'
import { barberQueueJoinText, barberQueueRequestText } from '../lib/notifText'
import { toWebP } from '../lib/storageUpload'
import { useRealtime } from '../lib/useRealtime'
import { useLang } from '../context/LanguageContext'
import { useConfirm } from '../context/ConfirmContext'
import { isShopCurrentlyOpen } from '../lib/shopHours'
import Toast from '../components/Toast'
import { ClientWaitlistSkeleton } from '../components/ClientSkeletons'
import { checkQueueJoinLimit } from '../lib/rateLimit'

export default function ClientWaitlist({ user }) {
  const { t, lang } = useLang()
  const { askConfirm } = useConfirm()
  const prevStatusByBarberRef = useRef({})
  const [depositBarber, setDepositBarber] = useState(null)
  const [depositReceipt, setDepositReceipt] = useState(null)
  const [depositPreview, setDepositPreview] = useState(null)
  const [depositSubmitting, setDepositSubmitting] = useState(false)
  const [depositError, setDepositError] = useState('')
  const [barbers, setBarbers]         = useState([])
  const [waitlistMap, setWaitlistMap] = useState({})
  const [loading, setLoading]         = useState(true)
  const [joining, setJoining]         = useState(null)
  const [leaving, setLeaving]         = useState(null)  // entryId being left
  const [toast, setToast]             = useState(null)

  // Keep a ref to the latest map so realtime callback always reads fresh data
  const mapRef = useRef({})

  useEffect(() => { fetchAll() }, [])

  // Realtime — any waitlist or barber profile change → refetch everything
  useRealtime('waitlist',  {}, () => fetchAll())
  useRealtime('profiles',  {}, () => fetchAll())

  async function fetchAll() {
    const { data: barberData } = await supabase
      .from('profiles')
      .select('id, name, is_active, avatar_url, on_seat_client_id, hide_queue_count, no_waitlist_deposit')
      .eq('role', 'barber')
      .order('created_at')

    if (!barberData) return
    setBarbers(barberData)

    const [{ data: allWaiting }, { data: myEntries }] = await Promise.all([
      serviceSelect('waitlist?select=id,barber_id,client_id,joined_at&status=eq.waiting&order=joined_at.asc'),
      supabase
        .from('waitlist')
        .select('id, barber_id, status, joined_at')
        .eq('client_id', user.id)
        .in('status', ['pending', 'waiting', 'in_service'])
        .order('joined_at', { ascending: false }),
    ])

    const waitingByBarber = {}
    for (const entry of allWaiting || []) {
      if (!waitingByBarber[entry.barber_id]) waitingByBarber[entry.barber_id] = []
      waitingByBarber[entry.barber_id].push(entry)
    }

    const myEntryByBarber = {}
    for (const entry of myEntries || []) {
      if (!myEntryByBarber[entry.barber_id]) myEntryByBarber[entry.barber_id] = entry
    }

    const map = {}
    for (const b of barberData) {
      const waitingEntries = waitingByBarber[b.id] || []
      const myEntry = myEntryByBarber[b.id] || null
      let myQueueIndex = -1
      if (myEntry?.status === 'waiting') {
        myQueueIndex = waitingEntries.findIndex(e => e.id === myEntry.id || e.client_id === user.id)
        if (prevStatusByBarberRef.current[b.id] === 'pending') {
          const pos = myQueueIndex >= 0 ? myQueueIndex + 1 : 1
          setToast({
            msg: lang === 'en' ? `Request accepted, you are #${pos}` : `تم قبول طلبك، دورك رقم #${pos}`,
            type: 'success',
          })
        }
      }
      prevStatusByBarberRef.current[b.id] = myEntry?.status || null

      map[b.id] = {
        waiting:      waitingEntries.length,
        onSeat:       !!b.on_seat_client_id,
        myEntry,
        myQueueIndex,
        hideQueue:    b.hide_queue_count === true,
      }
    }

    mapRef.current = map
    setWaitlistMap(map)
    setLoading(false)
  }

  async function joinWaitlist(barber) {
    // Block joining if shop is currently closed
    const { data: shopData } = await supabase.from('shop_settings').select('is_open, open_time, close_time').eq('id', 1).single()
    if (!isShopCurrentlyOpen(shopData)) {
      setToast({ msg: t('shopClosed'), type: 'error' })
      return
    }

    // Check if client is already waiting or in_service in ANY barber's queue
    const currentActive = Object.values(mapRef.current).find(
      info => info.myEntry && (info.myEntry.status === 'waiting' || info.myEntry.status === 'in_service')
    )

    if (currentActive) {
      setToast({ msg: t('toastAlreadyInQueue'), type: 'error' })
      return
    }

    // Rate limit: max 2 joins per barber per 10 minutes
    const rl = checkQueueJoinLimit(user.id, barber.id)
    if (!rl.allowed) {
      setToast({
        msg: `لقد تجاوزت الحد المسموح به. حاول مرة أخرى بعد ${rl.resetIn} دقيقة`,
        type: 'error',
      })
      return
    }

    if (!barber.no_waitlist_deposit) {
      setDepositBarber(barber)
      setDepositReceipt(null)
      setDepositPreview(null)
      setDepositError('')
      return
    }

    setJoining(barber.id)

    // Read state BEFORE insert to decide the right toast
    const info = mapRef.current[barber.id] || { waiting: 0, onSeat: false }

    const { error } = await supabase.from('waitlist').insert({
      barber_id: barber.id,
      client_id: user.id,
      status:    'waiting',
    })

    setJoining(null)

    if (error) {
      setToast({ msg: t('toastError'), type: 'error' })
      return
    }

    // Fetch exact count of other waiting clients for this barber (bypass RLS via serviceSelect)
    const { data: waitingRows } = await serviceSelect(
      `waitlist?select=id,client_id&barber_id=eq.${encodeURIComponent(barber.id)}&status=eq.waiting`
    )
    const waitingCount = (waitingRows || []).filter(r => r.client_id !== user.id).length

    // Notify the barber via the existing native notification system (non-blocking)
    barberQueueJoinText(barber.id, user.name, waitingCount)
      .then(({ title, body }) =>
        serviceInsert('notifications', {
          target_user_id: barber.id,
          title,
          body,
          type: 'next_in_queue',
          is_read: false,
        })
      )
      .catch(() => {})

    // Pick the right toast based on queue state at the moment of joining
    if (!info.onSeat && info.waiting === 0) {
      setToast({ msg: t('toastRegistered'), type: 'success' })
    } else if (info.onSeat && info.waiting === 0) {
      setToast({ msg: t('toastYouNext'), type: 'info' })
    } else {
      setToast({ msg: t('toastWillNotify'), type: 'default' })
    }

    fetchAll()
  }

  async function leaveWaitlist(entryId) {
    if (leaving === entryId) return   // already in-flight
    const ok = await askConfirm({
      title: lang === 'en' ? 'Cancel Queue?' : 'إلغاء الدور؟',
      message: lang === 'en' ? 'Are you sure you want to cancel?' : 'هل أنت متأكد أنك تريد إلغاء دورك؟',
      confirmText: lang === 'en' ? 'Yes, Cancel' : 'نعم، إلغاء',
      cancelText: lang === 'en' ? 'Keep' : 'الاحتفاظ',
      type: 'danger',
    })
    if (!ok) return
    setLeaving(entryId)
    await supabase.from('waitlist').update({ status: 'left' }).eq('id', entryId)
    setLeaving(null)
    fetchAll()
  }

  async function handleDepositFileChange(e) {
    const file = e.target.files?.[0]
    if (!file) return
    const webpBlob = await toWebP(file)
    setDepositReceipt(webpBlob)
    setDepositPreview(URL.createObjectURL(webpBlob))
    setDepositError('')
  }

  async function confirmDepositJoin() {
    if (!depositBarber || !depositReceipt) {
      setDepositError(lang === 'en' ? 'Please attach the transaction screenshot first.' : 'يرجى إرفاق صورة التحويل أولاً.')
      return
    }
    setDepositSubmitting(true)
    setDepositError('')

    const path = `${user.id}/wl_${Date.now()}.webp`
    const { error: uploadErr } = await supabase.storage
      .from('instapay-receipts')
      .upload(path, depositReceipt, { upsert: true, contentType: 'image/webp' })

    if (uploadErr) {
      setDepositError(uploadErr.message)
      setDepositSubmitting(false)
      return
    }

    const { error: insertErr } = await supabase.from('waitlist').insert({
      barber_id: depositBarber.id,
      client_id: user.id,
      status: 'pending',
      deposit_image_url: path,
      deposit_amount: 30,
    })

    if (insertErr) {
      setDepositError(insertErr.message)
      setDepositSubmitting(false)
      return
    }

    const { data: waitingRows } = await serviceSelect(
      `waitlist?select=id,client_id&barber_id=eq.${encodeURIComponent(depositBarber.id)}&status=eq.waiting`
    )
    const waitingCount = (waitingRows || []).filter(r => r.client_id !== user.id).length

    barberQueueRequestText(depositBarber.id, user.name, waitingCount)
      .then(({ title, body }) =>
        serviceInsert('notifications', {
          target_user_id: depositBarber.id,
          title,
          body,
          type: 'next_in_queue',
          is_read: false,
        })
      )
      .catch(() => {})

    setDepositSubmitting(false)
    setDepositBarber(null)
    setToast({
      msg: lang === 'en' ? 'Request sent, we will notify you soon.' : 'تم إرسال الطلب، سنبلغك قريباً.',
      type: 'success',
    })
    fetchAll()
  }

  // Badge shown on the barber card
  function getBadge(info) {
    if (!info) return null
    const { waiting, onSeat, myEntry, myQueueIndex } = info

    // If THIS client is in the queue
    if (myEntry?.status === 'waiting') {
      // If barber has no one on chair and this client is #1 in line -> "دورك الآن!"
      if (!onSeat && myQueueIndex === 0) {
        return { label: t('badgeYourTurnNow'), cls: 'free' }
      }
      // If barber has 1 on chair and this client is #1 in waiting queue -> "أنت التالي في الدور"
      if (onSeat && myQueueIndex === 0) {
        return { label: t('badgeNextInTurn'), cls: 'waiting' }
      }
    }

    // If barber chose to hide queue count for privacy, do not reveal queue depth badges to general viewers
    if (info.hideQueue) return null

    // Default general badges for other viewers
    if (!onSeat && waiting === 0) return { label: t('badgeFree'),    cls: 'free' }
    if (!onSeat && waiting === 1) return { label: t('badgeOnWay'),   cls: 'waiting' }
    if (!onSeat && waiting > 1)   return null
    if (onSeat && waiting === 0)  return { label: t('badgeOnChair'), cls: 'one' }
    return null
  }

  if (loading) return <ClientWaitlistSkeleton />

  // Check if client is currently in ANY queue
  const isClientInAnyQueue = Object.values(waitlistMap).some(
    info => info?.myEntry && (info.myEntry.status === 'waiting' || info.myEntry.status === 'in_service')
  )

  return (
    <div className="cw-page">
      <div className="cw-header">
        <h2 className="cw-title">{t('waitlistTitle')}</h2>
        <p className="cw-sub">{t('waitlistSub')}</p>
      </div>

      {barbers.length === 0 ? (
        <div className="empty-state">
          <ScissorsIconLg />
          <p>{t('noBarbers')}</p>
        </div>
      ) : (
        barbers.map(b => {
          const info      = waitlistMap[b.id]
          const badge     = getBadge(info)
          const myEntry   = info?.myEntry
          const inMyQueue = myEntry?.status === 'waiting'
          const isPending = myEntry?.status === 'pending'
          const onChair   = myEntry?.status === 'in_service'
          const isActive  = b.is_active
          const hideQueue = info?.hideQueue
          const count     = info?.waiting ?? 0

          // Count box colors
          let countBoxBg = '#1a1a1a'
          let countNumColor = '#c9a84c'
          if (count === 0) { countBoxBg = '#0d2a1a'; countNumColor = '#2ecc71' }
          else if (count === 1) { countBoxBg = '#2a2010'; countNumColor = '#c9a84c' }

          return (
            <div key={b.id} className={`cw-barber-card ${!isActive ? 'inactive' : ''}`}>
              <div className="cw-card-top-row">
                {/* Left: Count indicator box */}
                {hideQueue ? (
                  <div className="cw-count-box cw-count-hidden">
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#555" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                      <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                    </svg>
                    <span className="cw-count-label">private</span>
                  </div>
                ) : (
                  <div className="cw-count-box" style={{ background: countBoxBg }}>
                    <span className="cw-count-num" style={{ color: countNumColor }}>{count}</span>
                    <span className="cw-count-label">waiting</span>
                  </div>
                )}

                {/* Center: Name + badge */}
                <div className="cw-barber-info-block">
                  <span className="cw-barber-name">{b.name}</span>
                  {badge && (
                    <span className={`cw-queue-badge ${badge.cls}`}>{badge.label}</span>
                  )}
                  {!isActive && <span className="cw-inactive-tag">{t('badgeInactive')}</span>}
                </div>

                {/* Right: Avatar */}
                <div className="cw-barber-avatar" style={{ overflow: 'hidden' }}>
                  {b.avatar_url ? (
                    <img src={b.avatar_url} alt={b.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  ) : (
                    b.name[0]
                  )}
                </div>
              </div>

              {/* Action button */}
              {isActive && (
                onChair ? (
                  <div className="cw-on-chair-banner">{t('onChairBanner')}</div>
                ) : isPending ? (
                  <button
                    className="cw-leave-btn"
                    disabled
                    style={{
                      background: 'rgba(201,168,76,0.14)',
                      border: '1px solid rgba(201,168,76,0.45)',
                      color: '#c9a84c',
                      cursor: 'default',
                    }}
                  >
                    ⏳ {lang === 'en' ? 'Pending Review' : 'قيد المراجعة'}
                  </button>
                ) : inMyQueue ? (
                  <button
                    className="cw-leave-btn"
                    disabled={leaving === info.myEntry.id}
                    onClick={() => leaveWaitlist(info.myEntry.id)}
                  >
                    {leaving === info.myEntry.id
                      ? <span className="btn-spinner" style={{ width: 18, height: 18, borderTopColor: '#e74c3c' }} />
                      : t('leaveQueue')}
                  </button>
                ) : (
                  <button
                    className="cw-join-btn"
                    disabled={joining === b.id || isClientInAnyQueue}
                    style={isClientInAnyQueue ? { opacity: 0.45, cursor: 'not-allowed', filter: 'grayscale(0.6)' } : {}}
                    onClick={() => joinWaitlist(b)}
                  >
                    {joining === b.id
                      ? <span className="btn-spinner" style={{ width: 18, height: 18 }} />
                      : t('joinQueue')}
                  </button>
                )
              )}
            </div>
          )
        })
      )}

      {depositBarber && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && !depositSubmitting && setDepositBarber(null)}>
          <div className="modal-sheet" style={{ padding: '1.25rem', maxWidth: 420 }}>
            <div className="sheet-handle" />
            <div style={{ fontWeight: 800, fontSize: '1.1rem', color: '#fff', marginBottom: '0.6rem', textAlign: 'center' }}>
              {lang === 'en' ? `Join ${depositBarber.name}'s Queue` : `الانضمام لطابور ${depositBarber.name}`}
            </div>
            <p style={{ fontSize: '0.9rem', lineHeight: 1.55, color: '#e5e5e5', textAlign: 'center', margin: '0 0 1rem' }}>
              {lang === 'en'
                ? 'To confirm joining, please transfer 30 EGP as a deposit and add the transaction screenshot.'
                : 'لتأكيد الانضمام، يرجى تحويل 30 ج.م كعربون وإرفاق صورة التحويل.'}
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', marginBottom: '1rem' }}>
              <a
                href="https://ipn.eg/S/seif.osama33/instapay/6WuhMV"
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 2,
                  background: '#4B2067',
                  color: '#fff',
                  fontWeight: 900,
                  fontSize: '1.08rem',
                  fontStyle: 'italic',
                  letterSpacing: '0.02em',
                  padding: '0.75rem 1rem',
                  borderRadius: 12,
                  textDecoration: 'none',
                  boxShadow: '0 4px 14px rgba(75,32,103,0.4)',
                }}
              >
                <span>INSTA</span>
                <svg viewBox="0 0 22 18" width="22" height="18" fill="none" aria-hidden="true" style={{ margin: '0 1px' }}>
                  <path d="M2 2L9 9L2 16H6.5L13.5 9L6.5 2H2Z" fill="#F5855B" />
                  <path d="M9.5 2L16.5 9L9.5 16H14L21 9L14 2H9.5Z" fill="#F37021" />
                </svg>
                <span>PAY</span>
              </a>

              <button
                type="button"
                onClick={() => setToast({ msg: lang === 'en' ? 'Telda link coming soon' : 'رابط Telda قريباً', type: 'info' })}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 10,
                  background: '#0d0d0d',
                  border: '1px solid #2c2c2c',
                  color: '#fff',
                  fontWeight: 800,
                  fontSize: '0.92rem',
                  padding: '0.75rem 1rem',
                  borderRadius: 12,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  boxShadow: '0 4px 14px rgba(0,0,0,0.45)',
                }}
              >
                <svg viewBox="0 0 40 20" width="24" height="12" fill="none" aria-hidden="true">
                  <path d="M3 16C4.5 7 9.5 4 14.5 4C20 4 21.5 16 27 16C32 16 35.5 12 37 4" stroke="#ffffff" strokeWidth="4.2" strokeLinecap="butt" />
                </svg>
                <span>{lang === 'en' ? 'Pay via Telda' : 'الدفع عبر Telda'}</span>
              </button>
            </div>

            <label className="receipt-upload-area" style={{ marginBottom: '0.85rem' }}>
              <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleDepositFileChange} />
              {depositPreview ? (
                <img src={depositPreview} alt="Deposit receipt" className="receipt-preview-img" />
              ) : (
                <div className="receipt-upload-placeholder">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: 28, height: 28, opacity: 0.5 }}>
                    <polyline points="16 16 12 12 8 16"/><line x1="12" y1="12" x2="12" y2="21"/>
                    <path d="M20.39 18.39A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.3"/>
                  </svg>
                  <span>{lang === 'en' ? 'Add transaction screenshot' : 'أضف صورة التحويل'}</span>
                </div>
              )}
            </label>

            {depositError && (
              <div style={{ color: '#e74c3c', fontSize: '0.8rem', textAlign: 'center', marginBottom: '0.75rem' }}>
                {depositError}
              </div>
            )}

            <div style={{ display: 'flex', gap: '0.6rem' }}>
              <button
                type="button"
                disabled={depositSubmitting}
                onClick={() => setDepositBarber(null)}
                style={{ flex: 1, padding: '0.8rem', borderRadius: 12, background: '#1a1a1a', border: '1px solid #2a2a2a', color: '#fff', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', boxShadow: '0 4px 12px rgba(0,0,0,0.35)' }}
              >
                {lang === 'en' ? 'Cancel' : 'إلغاء'}
              </button>
              <button
                type="button"
                disabled={!depositReceipt || depositSubmitting}
                onClick={confirmDepositJoin}
                style={{
                  flex: 2,
                  padding: '0.8rem',
                  borderRadius: 12,
                  background: !depositReceipt ? '#2a2a2a' : 'linear-gradient(135deg, #f3d06b, #c9a84c)',
                  border: 'none',
                  color: !depositReceipt ? '#777' : '#000',
                  opacity: !depositReceipt ? 0.5 : 1,
                  fontWeight: 800,
                  cursor: !depositReceipt || depositSubmitting ? 'not-allowed' : 'pointer',
                  fontFamily: 'inherit',
                  boxShadow: !depositReceipt ? 'none' : '0 6px 20px rgba(201,168,76,0.45)',
                  transition: 'all 0.2s',
                }}
              >
                {depositSubmitting ? <span className="btn-spinner" style={{ width: 18, height: 18 }} /> : (lang === 'en' ? 'Confirm' : 'تأكيد')}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <Toast
          msg={toast.msg}
          type={toast.type === 'info' ? 'success' : toast.type}
          duration={toast.type === 'info' ? 4000 : 3000}
          onDone={() => setToast(null)}
          gold={toast.type === 'info'}
        />
      )}
    </div>
  )
}

function ScissorsIconLg() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ width: 48, height: 48, opacity: 0.2 }}><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>
}
