import { useState, useEffect, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { serviceSelect, serviceUpdate, serviceInsert } from '../lib/serviceDb'
import { queueTurnText, queueUpdateText } from '../lib/notifText'
import { useRealtime } from '../lib/useRealtime'
import { useConfirm } from '../context/ConfirmContext'
import { useLang } from '../context/LanguageContext'
import { BarberQueueSkeleton } from '../components/ClientSkeletons'

export default function BarberQueueTab({ user, initialOpenAdd, onResetInitialOpenAdd }) {
  const { askConfirm } = useConfirm()
  const { t } = useLang()
  const [queue, setQueue] = useState([])
  const [chairEntry, setChairEntry] = useState(null)
  const [pendingPayment, setPendingPayment] = useState(null)
  const pendingPaymentRef = useRef(null) // Sync ref so fetchQueue always reads current value
  const [loading, setLoading] = useState(true)
  const isFinishingRef = useRef(false) // Guard against double-finish

  // Notification status
  const [notifSent, setNotifSent] = useState(null) // entryId

  // Swipe to delete & undo state
  const [swipeOffsets, setSwipeOffsets] = useState({}) // entryId -> px
  const dragStartRef = useRef(null) // { id, startX, currentX }
  const [undoItem, setUndoItem] = useState(null) // { entry, timerId, startTime }

  // Drag & drop reorder state
  const [draggedIndex, setDraggedIndex] = useState(null)
  const [dragOverIndex, setDragOverIndex] = useState(null)

  // Add client modal
  const [showAddModal, setShowAddModal] = useState(false)
  const [guestPhone, setGuestPhone] = useState('')
  const [guestName, setGuestName] = useState('')
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState('')

  useEffect(() => {
    if (initialOpenAdd) {
      setShowAddModal(true)
      if (onResetInitialOpenAdd) onResetInitialOpenAdd()
    }
  }, [initialOpenAdd])

  useEffect(() => {
    if (user?.id) fetchQueue()
  }, [user?.id])

  useRealtime('waitlist', {}, () => {
    fetchQueue()
  })

  async function fetchQueue() {
    setLoading(true)
    // Use serviceSelect (raw fetch with service key) so profiles:client_id(name, phone, avatar_url) is always returned
    const { data } = await serviceSelect(
      `waitlist?select=id,joined_at,status,client_id,walk_in_phone,walk_in_name,added_by_admin,notified_at,profiles:client_id(name,phone,avatar_url)&barber_id=eq.${user.id}&status=in.(waiting,in_service,done)&order=joined_at.asc`
    )

    const list = data || []
    const pendingId = pendingPaymentRef.current?.id
    const onChair = list.find(e => e.status === 'in_service' && e.id !== pendingId)
    const waitingList = list.filter(e => e.status === 'waiting' && e.id !== pendingId)

    // Sync Slot 3 (Pending Payment) with database
    // Marked by notified_at timestamp (e.g. 2099-01-01) or WAITING_PAYMENT
    const paymentWaiting = list.find(e => e.status === 'done' && (
      e.notified_at === '2099-01-01T00:00:00+00:00' ||
      e.notified_at === '2099-01-01T00:00:00.000Z' ||
      e.walk_in_name === 'WAITING_PAYMENT'
    ))

    if (paymentWaiting) {
      setPendingPayment(paymentWaiting)
      pendingPaymentRef.current = paymentWaiting
    } else if (!pendingPaymentRef.current) {
      setPendingPayment(null)
    }

    setChairEntry(onChair || null)
    setQueue(waitingList)
    setLoading(false)
  }

  const displayName = (entry) => {
    if (!entry) return 'عميل'
    // 1. If real name from profile exists
    if (entry?.profiles?.name) return entry.profiles.name
    // 2. If walk-in name exists (and isn't the internal marker)
    if (entry?.walk_in_name && entry.walk_in_name !== 'WAITING_PAYMENT' && entry.walk_in_name !== 'عميل بدون تطبيق') {
      return entry.walk_in_name
    }
    // 3. If phone exists
    if (entry?.walk_in_phone) return `عميل (${entry.walk_in_phone.slice(-4)})`
    // 4. Fallback based on client_id
    return entry?.client_id ? 'عميل بالتطبيق' : 'Walk-in Client'
  }

  const WalkInAvatar = () => (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden="true" style={{ display: 'block' }}>
      <circle cx="12" cy="8.5" r="4" fill="#9ca3af" />
      <path d="M4.5 20.5c0-3.6 3.35-6.5 7.5-6.5s7.5 2.9 7.5 6.5" fill="#9ca3af" />
    </svg>
  )

  const displayAvatar = (entry) =>
    entry?.profiles?.avatar_url || null

  const displayPhone = (entry) =>
    entry?.profiles?.phone || entry?.walk_in_phone || null

  const isAppClient = (entry) => !!entry?.client_id

  const formatTimer = (seconds) => {
    const m = String(Math.floor(seconds / 60)).padStart(2, '0')
    const s = String(seconds % 60).padStart(2, '0')
    return `${m}:${s}`
  }

  /* Start session */
  async function startSession(entry) {
    if (chairEntry) {
      await finishSession()
    }
    const now = Date.now()
    localStorage.setItem(`chair_start_${user.id}_${entry.id}`, String(now))
    await serviceUpdate('profiles', { on_seat_client_id: entry.client_id || entry.id }, 'id', user.id)
    await serviceUpdate('waitlist', { status: 'in_service' }, 'id', entry.id)
    fetchQueue()
  }

  /* Finish session -> Move to pendingPayment (heading to cashier) */
  async function finishSession() {
    if (isFinishingRef.current) return // Prevent double-tap race
    const current = chairEntry
    if (!current) return
    isFinishingRef.current = true

    // 1. Immediately update React state so UI reflects change
    setChairEntry(null)
    pendingPaymentRef.current = current
    setPendingPayment(current)

    // 2. Update DB status to 'done' and tag notified_at with future timestamp (2099-01-01) for live cross-portal sync
    // This valid ISO timestamp bypasses timestamptz constraint and syncs perfectly!
    const syncTimestamp = '2099-01-01T00:00:00.000Z'
    await serviceUpdate('waitlist', { status: 'done', notified_at: syncTimestamp }, 'id', current.id)

    // 3. Clear barber's on_seat marker
    await serviceUpdate('profiles', { on_seat_client_id: null }, 'id', user.id)

    // 4. Clear localStorage timer
    localStorage.removeItem(`chair_start_${user.id}_${current.id}`)

    // 5. Auto-send turn reminder FCM notifications to all waiting clients
    notifyAllWaitingClients(queue).catch(() => {})

    // 6. Refresh queue
    fetchQueue()
    isFinishingRef.current = false
  }

  /* Auto-notify all waiting clients when a session finishes */
  async function notifyAllWaitingClients(waitingList) {
    if (!waitingList?.length) return
    await Promise.all(
      waitingList.map(async (entry, queueIdx) => {
        if (!entry?.client_id) return
        const { title: notifTitle, body: notifBody } = queueIdx === 0
          ? await queueTurnText(entry.client_id, user.name)
          : await queueUpdateText(entry.client_id, user.name, queueIdx)

        await serviceInsert('notifications', {
          target_user_id: entry.client_id,
          title: notifTitle,
          body: notifBody,
          type: 'next_in_queue',
          is_read: false,
        })
      })
    )
  }

  /* Dismiss finished card after cashier receives them */
  async function dismissPendingPayment() {
    const cur = pendingPaymentRef.current
    if (cur?.id) {
      await serviceUpdate('waitlist', { notified_at: null }, 'id', cur.id)
    }
    pendingPaymentRef.current = null
    setPendingPayment(null)
    fetchQueue()
  }

  /* Send custom queue notification to client */
  async function sendQueueNotification(entry, queueIdx) {
    if (!entry?.client_id) return
    setNotifSent(entry.id)

    const aheadCount = queueIdx + (chairEntry ? 1 : 0)
    const { title: notifTitle, body: notifBody } = aheadCount === 0
      ? await queueTurnText(entry.client_id, user.name)
      : await queueUpdateText(entry.client_id, user.name, aheadCount)

    await serviceInsert('notifications', {
      target_user_id: entry.client_id,
      title: notifTitle,
      body: notifBody,
      type: 'next_in_queue',
      is_read: false,
    })

    setTimeout(() => setNotifSent(null), 3000)
  }

  /* Swipe to delete mechanism */
  async function removeFromQueue(entryId) {
    const entry = queue.find(e => e.id === entryId)
    if (!entry) return

    const clientName = entry.client?.name || entry.walk_in_name || displayName(entry) || 'العميل'
    const ok = await askConfirm({
      title: t('barberConfirmDeleteTitle'),
      message: t('barberConfirmDeleteMsg', { name: clientName }),
      confirmText: t('barberConfirmDeleteYes'),
      cancelText: t('barberCancelBtn'),
      type: 'danger',
    })
    if (!ok) {
      setSwipeOffsets(prev => ({ ...prev, [entryId]: 0 }))
      return
    }

    // Immediately remove from local list for smooth feel
    setQueue(prev => prev.filter(e => e.id !== entryId))
    setSwipeOffsets(prev => {
      const copy = { ...prev }
      delete copy[entryId]
      return copy
    })

    if (undoItem?.timerId) {
      clearTimeout(undoItem.timerId)
      supabase.from('waitlist').update({ status: 'left' }).eq('id', undoItem.entry.id)
    }

    const timerId = setTimeout(async () => {
      await supabase.from('waitlist').update({ status: 'left' }).eq('id', entryId)
      setUndoItem(null)
      fetchQueue()
    }, 4500)

    setUndoItem({ entry, timerId, startTime: Date.now() })
  }

  function handleUndoDelete() {
    if (!undoItem) return
    clearTimeout(undoItem.timerId)
    setQueue(prev => [...prev, undoItem.entry].sort((a, b) => new Date(a.joined_at) - new Date(b.joined_at)))
    setUndoItem(null)
  }

  /* Reorder queue via drag and drop */
  async function handleDropReorder(fromIdx, toIdx) {
    if (fromIdx === toIdx || fromIdx === null || toIdx === null) return
    const updated = [...queue]
    const [moved] = updated.splice(fromIdx, 1)
    updated.splice(toIdx, 0, moved)
    setQueue(updated)
    setDraggedIndex(null)
    setDragOverIndex(null)

    // Calculate monotonic timestamps spaced by 1 minute based on current time
    const baseTime = Date.now() - (updated.length * 60000)
    for (let i = 0; i < updated.length; i++) {
      const newJoinedAt = new Date(baseTime + i * 60000).toISOString()
      updated[i].joined_at = newJoinedAt
      await serviceUpdate('waitlist', { joined_at: newJoinedAt }, 'id', updated[i].id)
    }
  }

  const handlePointerDown = (id, e) => {
    if (e.button !== undefined && e.button !== 0) return
    const clientX = e.clientX ?? e.touches?.[0]?.clientX
    dragStartRef.current = { id, startX: clientX, currentX: clientX }
  }

  const handlePointerMove = (id, e) => {
    if (!dragStartRef.current || dragStartRef.current.id !== id) return
    const clientX = e.clientX ?? e.touches?.[0]?.clientX
    const rawDelta = clientX - dragStartRef.current.startX
    // Smooth resistance dragging curve
    if (rawDelta > 0) {
      let damped = rawDelta
      if (rawDelta > 80) {
        // Apply friction after 80px so it feels responsive yet controlled
        damped = 80 + (rawDelta - 80) * 0.55
      }
      setSwipeOffsets(prev => ({ ...prev, [id]: Math.min(damped, 160) }))
    }
  }

  const handlePointerUp = (id) => {
    if (!dragStartRef.current || dragStartRef.current.id !== id) return
    const offset = swipeOffsets[id] || 0
    dragStartRef.current = null

    if (offset > 85) {
      removeFromQueue(id)
    } else {
      setSwipeOffsets(prev => ({ ...prev, [id]: 0 }))
    }
  }

  /* Add client manually */
  async function handleAddClient(e) {
    e.preventDefault()
    setAddError('')
    setAdding(true)

    const payload = {
      barber_id: user.id,
      status: 'waiting',
      added_by_admin: false,
    }

    if (guestPhone.trim()) payload.walk_in_phone = guestPhone.trim()
    if (guestName.trim()) payload.walk_in_name = guestName.trim()
    else if (!guestPhone.trim()) payload.walk_in_name = 'عميل بدون تطبيق'

    const { error: insertErr } = await supabase.from('waitlist').insert(payload)
    setAdding(false)
    if (insertErr) {
      setAddError(insertErr.message)
      return
    }

    setGuestPhone('')
    setGuestName('')
    setShowAddModal(false)
    fetchQueue()
  }

  if (loading) return <BarberQueueSkeleton />

  return (
    <div className="bq-container">
      {/* Header */}
      <div className="bq-header">
        <h1 className="bq-title">{t('waitlistTitle')}</h1>
        <div className="bq-live-dot">{t('barberLiveBadge')}</div>
      </div>

      {/* Slot 1: On Chair */}
      <div className="bq-slot-card">
        <div className="bq-slot-hdr">
          <div className="bq-slot-title">
            <span>{t('barberOnChairSlot')}</span>
          </div>
          <span className="bq-slot-badge bq-slot-badge--lg">{chairEntry ? 1 : 0}</span>
        </div>

        {chairEntry ? (
          <div className="lq-cust-card chair-highlight" style={{ margin: '0.4rem 0' }}>
            <div className="lq-cust-left">
              <div className="lq-cust-avatar-sm" style={{ overflow: 'hidden', ...(!displayAvatar(chairEntry) && !isAppClient(chairEntry) ? { backgroundColor: '#3a3d42' } : {}) }}>
                {displayAvatar(chairEntry) ? (
                  <img src={displayAvatar(chairEntry)} alt={displayName(chairEntry)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                ) : isAppClient(chairEntry) ? (
                  displayName(chairEntry)[0]
                ) : (
                  <WalkInAvatar />
                )}
              </div>
              <div className="lq-cust-meta">
                <div className="lq-cust-name">{displayName(chairEntry)}</div>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <span className="lq-tag cutting">{t('barberOnChairSlot')}</span>
                </div>
                <div className="lq-cust-sub">
                  <span className="lq-sub-badge">
                    {chairEntry.added_by_admin ? t('barberAddedByAdminTag') : (isAppClient(chairEntry) ? t('barberAppClient') : t('barberWalkInClient'))}
                  </span>
                  {displayPhone(chairEntry) && (
                    <> · <span className="lq-phone-ltr" dir="ltr">{displayPhone(chairEntry)}</span></>
                  )}
                </div>
              </div>
            </div>
            <div className="lq-timer-display" dir="ltr">
              <ChairTimer chairId={chairEntry.id} userId={user.id} formatTimer={formatTimer} />
            </div>
          </div>
        ) : (
          <div className="lq-empty-box" style={{ margin: '0.4rem 0' }}>{t('barberChairEmptyPrompt')}</div>
        )}

        {chairEntry && (
          <button className="lq-btn-gold-full" onClick={finishSession} style={{ marginTop: 8 }}>
            {t('barberFinishSessionBtn')}
          </button>
        )}
      </div>

      {/* Slot 2: Waiting Queue */}
      <div className="bq-slot-card bq-slot-card--waiting">
        <div className="bq-slot-hdr">
          <div className="bq-slot-title">
            <span>{t('barberWaitingSlot')}</span>
          </div>
          <span className="bq-slot-badge bq-slot-badge--lg">{queue.length}</span>
        </div>

        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '1.2rem' }}>
            <div className="app-spinner" style={{ width: 24, height: 24 }} />
          </div>
        ) : queue.length === 0 ? (
          <div className="lq-empty-box">{t('barberNoOneInQueue')}</div>
        ) : (
          <div className="lq-cust-list">
            {queue.map((entry, idx) => {
              const isApp = isAppClient(entry)
              const phone = displayPhone(entry)
              const offset = swipeOffsets[entry.id] || 0
              const isOverThreshold = offset > 90

              return (
                <div
                  key={entry.id}
                  className={`lq-swipe-container ${dragOverIndex === idx ? 'drag-over' : ''} ${draggedIndex === idx ? 'is-dragging' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault()
                    if (dragOverIndex !== idx) setDragOverIndex(idx)
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    handleDropReorder(draggedIndex, idx)
                  }}
                >
                  {/* Swipe delete background */}
                  <div className={`lq-swipe-bg ${isOverThreshold ? 'over-threshold' : ''}`}>
                    <div className="lq-swipe-bg-content">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                      </svg>
                      <span>{isOverThreshold ? t('barberReleaseToDelete') : t('barberSwipeToDelete')}</span>
                    </div>
                  </div>

                  {/* Swipable Card */}
                  <div
                    className={`lq-cust-card lq-cust-card--waiting ${offset > 0 ? 'is-swiping' : ''} ${isOverThreshold ? 'card-delete-alert' : ''}`}
                    style={{
                      transform: `translateX(${offset}px)`,
                      transition: offset === 0 ? 'transform 0.35s cubic-bezier(0.25, 1, 0.5, 1)' : 'transform 0.05s ease-out',
                      willChange: 'transform',
                    }}
                    onPointerDown={(e) => handlePointerDown(entry.id, e)}
                    onPointerMove={(e) => handlePointerMove(entry.id, e)}
                    onPointerUp={() => handlePointerUp(entry.id)}
                    onPointerCancel={() => handlePointerUp(entry.id)}
                  >
                    {/* Row 1: Avatar + Client Name + Drag Handle */}
                    <div className="lq-card-row-1">
                      <div className="lq-cust-avatar-sm" style={!displayAvatar(entry) && !isApp ? { backgroundColor: '#3a3d42' } : undefined}>
                        {displayAvatar(entry) ? (
                          <img src={displayAvatar(entry)} alt={displayName(entry)} />
                        ) : isApp ? (
                          displayName(entry)[0] || 'ع'
                        ) : (
                          <WalkInAvatar />
                        )}
                      </div>
                      <div className="lq-cust-name">{displayName(entry)}</div>
                      <div
                        className="lq-drag-handle"
                        draggable
                        onDragStart={(e) => {
                          e.stopPropagation()
                          setDraggedIndex(idx)
                          e.dataTransfer.effectAllowed = 'move'
                          e.dataTransfer.setData('text/plain', String(idx))
                        }}
                        onDragEnd={() => {
                          setDraggedIndex(null)
                          setDragOverIndex(null)
                        }}
                        onPointerDown={(e) => e.stopPropagation()}
                        title={t('barberDragReorderHint')}
                      >
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                          <circle cx="8" cy="5" r="1.8" />
                          <circle cx="16" cy="5" r="1.8" />
                          <circle cx="8" cy="12" r="1.8" />
                          <circle cx="16" cy="12" r="1.8" />
                          <circle cx="8" cy="19" r="1.8" />
                          <circle cx="16" cy="19" r="1.8" />
                        </svg>
                      </div>
                    </div>

                    {/* Row 2: Queue # + Status Badge + Source + Phone */}
                    <div className="lq-card-row-2">
                      <span className="lq-tag waiting">#{idx + 1}</span>
                      {isApp && !entry.added_by_admin && (
                        <span className="lq-tag coming">{t('barberOnWayTag')}</span>
                      )}
                      <span className="lq-sub-badge">
                        · {entry.added_by_admin ? t('barberAddedByAdminTag') : (isApp ? t('barberAppClient') : t('barberWalkInClient'))}
                      </span>
                      {phone && (
                        <span className="lq-phone-ltr" dir="ltr">{phone}</span>
                      )}
                    </div>

                    {/* Row 3: Call + Bell + Start */}
                    {(isApp || (!chairEntry && idx === 0)) && (
                    <div className="lq-card-row-3" onPointerDown={(e) => e.stopPropagation()}>
                      {isApp && (phone ? (
                        <a className="lq-btn-call" href={`tel:${phone}`}>
                          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                          </svg>
                          <span>Call</span>
                        </a>
                      ) : (
                        <button className="lq-btn-call" type="button" disabled>
                          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                          </svg>
                          <span>Call</span>
                        </button>
                      ))}

                      {/* Bell Notification Button */}
                      {isApp && (
                        <button
                          className={`lq-btn-icon-bell lq-btn-icon-bell--44 ${notifSent === entry.id ? 'sent' : ''}`}
                          title={t('barberNotifyClientHint')}
                          onClick={() => sendQueueNotification(entry, idx)}
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" />
                          </svg>
                        </button>
                      )}

                      {!chairEntry && idx === 0 && (
                        <button className="lq-btn-gold-sm lq-btn-start-flex" onClick={() => startSession(entry)}>
                          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><line x1="20" y1="4" x2="8.12" y2="15.88" /><line x1="14.47" y1="14.48" x2="20" y2="20" /><line x1="8.12" y1="8.12" x2="12" y2="12" />
                          </svg>
                          <span>{t('barberStartBtn')}</span>
                        </button>
                      )}
                    </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <button className="bq-add-client-full" onClick={() => setShowAddModal(true)}>
          {t('barberAddClientToQueueBtn')}
        </button>
      </div>

      {/* Slot 3: Finished & Heading to Cashier */}
      <div className="bq-slot-card">
        <div className="bq-slot-hdr">
          <div className="bq-slot-title">
            <span>{t('barberPayingSlot')}</span>
          </div>
          <span className="bq-slot-badge bq-slot-badge--lg">{pendingPayment ? 1 : 0}</span>
        </div>

        {pendingPayment ? (
          <div className="lq-cust-card pay-highlight" style={{ margin: '0.4rem 0' }}>
            <div className="lq-cust-left">
              <div className="lq-cust-avatar-sm" style={{ overflow: 'hidden', ...(!displayAvatar(pendingPayment) && !isAppClient(pendingPayment) ? { backgroundColor: '#3a3d42' } : {}) }}>
                {displayAvatar(pendingPayment) ? (
                  <img src={displayAvatar(pendingPayment)} alt={displayName(pendingPayment)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                ) : isAppClient(pendingPayment) ? (
                  displayName(pendingPayment)[0]
                ) : (
                  <WalkInAvatar />
                )}
              </div>
              <div className="lq-cust-meta">
                <div className="lq-cust-name">{displayName(pendingPayment)}</div>
                <div style={{ margin: '3px 0' }}>
                  <span className="lq-tag done">{t('barberHeadingToCashier')}</span>
                </div>
                {displayPhone(pendingPayment) && (
                  <div className="lq-cust-sub">
                    <span className="lq-phone-ltr" dir="ltr">{displayPhone(pendingPayment)}</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="lq-empty-box" style={{ margin: '0.4rem 0' }}>{t('barberNoOneHeadingCashier')}</div>
        )}
      </div>

      {/* Undo Delete Toast */}
      {undoItem && (
        <div className="lq-undo-toast">
          <div className="lq-undo-left">
            <span>{t('barberDeletedToast', { name: displayName(undoItem.entry) })}</span>
            <button className="lq-undo-btn" onClick={handleUndoDelete}>
              {t('barberUndoBtn')}
            </button>
          </div>
          <div className="lq-undo-progress-bar" />
        </div>
      )}

      {/* Add Client Modal */}
      {showAddModal && (
        <div className="bp-modal-overlay" onClick={(e) => e.target === e.currentTarget && setShowAddModal(false)}>
          <div className="modal-sheet" style={{ maxWidth: 400, width: '92%', background: '#121212', borderRadius: 20, padding: '1.2rem', border: '1px solid #282828' }}>
            <div className="sheet-title" style={{ fontSize: '1.1rem', fontWeight: 800, color: '#fff', marginBottom: '1rem', textAlign: 'center' }}>
              {t('barberAddClientModalTitle')}
            </div>

            {addError && (
              <div style={{ color: '#e74c3c', fontSize: '0.8rem', marginBottom: '0.8rem', textAlign: 'center' }}>
                {addError}
              </div>
            )}

            <form onSubmit={handleAddClient} style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              <div>
                <label style={{ fontSize: '0.78rem', color: '#888', display: 'block', marginBottom: 4 }}>
                  {t('barberOptionalName')}
                </label>
                <input
                  type="text"
                  placeholder={t('barberNamePlaceholder')}
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  style={{ width: '100%', padding: '0.75rem', background: '#1a1a1a', border: '1px solid #333', borderRadius: 10, color: '#fff', fontSize: '0.88rem', boxSizing: 'border-box' }}
                />
              </div>

              <div>
                <label style={{ fontSize: '0.78rem', color: '#888', display: 'block', marginBottom: 4 }}>
                  {t('barberOptionalPhone')}
                </label>
                <input
                  type="tel"
                  placeholder="01xxxxxxxxx"
                  value={guestPhone}
                  onChange={(e) => setGuestPhone(e.target.value)}
                  dir="ltr"
                  style={{ width: '100%', padding: '0.75rem', background: '#1a1a1a', border: '1px solid #333', borderRadius: 10, color: '#fff', fontSize: '0.88rem', boxSizing: 'border-box', textAlign: 'right' }}
                />
              </div>

              <div style={{ display: 'flex', gap: '0.6rem', marginTop: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  style={{ flex: 1, padding: '0.75rem', background: '#222', color: '#aaa', border: 'none', borderRadius: 10, fontWeight: 700, cursor: 'pointer' }}
                >
                  {t('barberCancelBtn')}
                </button>
                <button
                  type="submit"
                  disabled={adding}
                  style={{ flex: 2, padding: '0.75rem', background: 'linear-gradient(135deg, #c9a84c, #8b6914)', color: '#000', border: 'none', borderRadius: 10, fontWeight: 800, cursor: 'pointer' }}
                >
                  {adding ? t('barberAddingBtn') : t('barberConfirmAddBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}


function ChairTimer({ chairId, userId, formatTimer }) {
  const [elapsedSec, setElapsedSec] = useState(0)

  useEffect(() => {
    const storageKey = `chair_start_${userId}_${chairId}`
    let startTime = parseInt(localStorage.getItem(storageKey) || '0', 10)
    if (!startTime || isNaN(startTime)) {
      startTime = Date.now()
      localStorage.setItem(storageKey, startTime.toString())
    }

    const updateTimer = () => {
      const now = Date.now()
      const diff = Math.max(0, Math.floor((now - startTime) / 1000))
      setElapsedSec(diff)
    }

    updateTimer()
    const interval = setInterval(updateTimer, 1000)
    return () => clearInterval(interval)
  }, [chairId, userId])

  return <>{formatTimer(elapsedSec)}</>
}
