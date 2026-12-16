import { useState, useEffect, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { serviceInsert } from '../lib/serviceDb'
import { barberQueueJoinText } from '../lib/notifText'
import { useRealtime } from '../lib/useRealtime'
import { useLang } from '../context/LanguageContext'
import { isShopCurrentlyOpen } from '../lib/shopHours'
import Toast from '../components/Toast'
import { ClientWaitlistSkeleton } from '../components/ClientSkeletons'
import { checkQueueJoinLimit } from '../lib/rateLimit'

export default function ClientWaitlist({ user }) {
  const { t } = useLang()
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
      .select('id, name, is_active, avatar_url, on_seat_client_id, hide_queue_count')
      .eq('role', 'barber')
      .order('created_at')

    if (!barberData) return
    setBarbers(barberData)

    const [{ data: allWaiting }, { data: myEntries }] = await Promise.all([
      supabase
        .from('waitlist')
        .select('id, barber_id, client_id, joined_at')
        .eq('status', 'waiting')
        .order('joined_at', { ascending: true }),
      supabase
        .from('waitlist')
        .select('id, barber_id, status, joined_at')
        .eq('client_id', user.id)
        .in('status', ['waiting', 'in_service'])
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
      }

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

    // Fetch exact count of other waiting clients for this barber
    const { count: waitingCount } = await supabase
      .from('waitlist')
      .select('id', { count: 'exact', head: true })
      .eq('barber_id', barber.id)
      .eq('status', 'waiting')
      .neq('client_id', user.id)

    // Notify the barber via the existing native notification system (non-blocking)
    barberQueueJoinText(barber.id, user.name, waitingCount ?? info.waiting)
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
    setLeaving(entryId)
    await supabase.from('waitlist').update({ status: 'left' }).eq('id', entryId)
    setLeaving(null)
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
