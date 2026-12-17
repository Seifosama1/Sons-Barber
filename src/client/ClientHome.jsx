import { useState, useEffect, useCallback, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { serviceSelect } from '../lib/serviceDb'
import { notifyRescheduleRequest } from '../lib/usePushNotifications'
import { useRealtime } from '../lib/useRealtime'
import { useLang } from '../context/LanguageContext'
import { isShopCurrentlyOpen } from '../lib/shopHours'
import { formatApptServices } from '../lib/bookingDisplay'
import BookingSheet from './BookingSheet'
import Toast from '../components/Toast'
import { ClientHomeSkeleton } from '../components/ClientSkeletons'
import BarberProfileViewModal from './BarberProfileViewModal'
import RatingPopupModal from './RatingPopupModal'

export default function ClientHome({ user, onNavigateTab }) {
  const { t, lang } = useLang()
  const [shopSettings, setShopSettings] = useState({ is_open: true, open_time: '09:00', close_time: '22:00' })
  const [services, setServices] = useState([])
  const [barbers, setBarbers] = useState([])
  const [recentSessions, setRecentSessions] = useState([])
  const [loading, setLoading] = useState(true)
  const [selectedBarber, setSelectedBarber] = useState(null)
  const [showBooking, setShowBooking] = useState(false)
  const [rebookData, setRebookData]   = useState(null)
  const [toast, setToast] = useState(null)
  const [showAllSessions, setShowAllSessions] = useState(false)
  const [showAllBarbers, setShowAllBarbers] = useState(false)
  const [codeCopied, setCodeCopied] = useState(false)

  // Next appointment state (copied from ClientProfile)
  const [nextAppt, setNextAppt]               = useState(null)
  const [myQueueInfo, setMyQueueInfo]         = useState(null)
  const [showReschedule, setShowReschedule]   = useState(false)
  const [showCancelConfirm, setShowCancelConfirm] = useState(false)
  const [cancellingAppt, setCancellingAppt]   = useState(false)
  const [apptCountdown, setApptCountdown]     = useState('')

  // Carousel refs for auto-moving services strip and scrollable barbers strip
  const servicesStripRef = useRef(null)
  const barbersStripRef = useRef(null)

  // Auto-scrolling services slideshow — throttled to ~20fps via setInterval
  useEffect(() => {
    const el = servicesStripRef.current
    if (!el || services.length <= 1) return

    let isPaused = false
    let pauseTimeout = null

    const handleUserInteraction = () => {
      isPaused = true
      clearTimeout(pauseTimeout)
      pauseTimeout = setTimeout(() => { isPaused = false }, 2400)
    }

    const events = ['touchstart', 'touchmove', 'pointerdown', 'wheel', 'mouseenter']
    events.forEach(evt => el.addEventListener(evt, handleUserInteraction, { passive: true }))

    const speed = 1.2 // pixels per tick (50ms = ~24px/s)
    const intervalId = setInterval(() => {
      if (document.visibilityState === 'hidden' || isPaused || !el) return
      const maxScroll = el.scrollWidth - el.clientWidth
      if (maxScroll <= 0) return
      if (lang === 'ar') {
        if (Math.abs(el.scrollLeft) >= maxScroll - 1) { el.scrollLeft = 0 }
        else { el.scrollLeft -= speed }
      } else {
        if (el.scrollLeft >= maxScroll - 1) { el.scrollLeft = 0 }
        else { el.scrollLeft += speed }
      }
    }, 50)

    return () => {
      clearInterval(intervalId)
      clearTimeout(pauseTimeout)
      events.forEach(evt => el.removeEventListener(evt, handleUserInteraction))
    }
  }, [services.length, lang])

  // Barbers scroll arrows state check
  const [canScrollBarbersLeft, setCanScrollBarbersLeft] = useState(false)
  const [canScrollBarbersRight, setCanScrollBarbersRight] = useState(false)
  const checkBarbersScroll = useCallback(() => {
    const el = barbersStripRef.current
    if (!el) return
    const maxScroll = el.scrollWidth - el.clientWidth
    if (maxScroll <= 4) {
      setCanScrollBarbersLeft(false)
      setCanScrollBarbersRight(false)
      return
    }
    const currentScroll = Math.abs(el.scrollLeft)
    setCanScrollBarbersLeft(currentScroll > 5)
    setCanScrollBarbersRight(currentScroll < maxScroll - 5)
  }, [])

  useEffect(() => {
    checkBarbersScroll()
    const el = barbersStripRef.current
    if (!el) return
    el.addEventListener('scroll', checkBarbersScroll, { passive: true })
    window.addEventListener('resize', checkBarbersScroll)
    return () => {
      el.removeEventListener('scroll', checkBarbersScroll)
      window.removeEventListener('resize', checkBarbersScroll)
    }
  }, [barbers.length, checkBarbersScroll])

  const scrollBarbers = (direction) => {
    const el = barbersStripRef.current
    if (!el) return
    const scrollAmount = 180
    // Adjust for RTL direction
    const multiplier = lang === 'ar' ? (direction === 'left' ? 1 : -1) : (direction === 'left' ? -1 : 1)
    el.scrollBy({ left: scrollAmount * multiplier, behavior: 'smooth' })
  }

  // Debounce ref — prevents multiple simultaneous refetches
  const refetchTimer = useRef(null)
  const debouncedFetch = useCallback(() => {
    clearTimeout(refetchTimer.current)
    refetchTimer.current = setTimeout(() => {
      fetchRecentSessions()
      fetchNextAppointment()
      fetchServices()
      fetchBarbers()
    }, 400)
  }, [user?.id])

  useEffect(() => {
    Promise.all([
      fetchShopSettings(),
      fetchServices(),
      fetchBarbers(),
      fetchRecentSessions(),
      fetchNextAppointment(),
    ]).finally(() => {
      setLoading(false)
    })
    return () => clearTimeout(refetchTimer.current)
  }, [user?.id])

  // Live Realtime Subscriptions
  useRealtime('shop_settings', {}, (payload) => {
    if (payload.new) setShopSettings({
      is_open: isShopCurrentlyOpen(payload.new),
      open_time: payload.new.open_time?.slice(0,5) || '09:00',
      close_time: payload.new.close_time?.slice(0,5) || '22:00',
    })
  })
  useRealtime('appointments', {}, debouncedFetch)
  useRealtime('services',     {}, debouncedFetch)
  useRealtime('transactions', {}, debouncedFetch)
  useRealtime('profiles',     {}, debouncedFetch)

  async function fetchShopSettings() {
    const { data } = await supabase.from('shop_settings').select('*').eq('id', 1).single()
    if (data) setShopSettings({
      is_open: isShopCurrentlyOpen(data),
      open_time: data.open_time?.slice(0,5) || '09:00',
      close_time: data.close_time?.slice(0,5) || '22:00',
    })
  }

  async function fetchServices() {
    const { data } = await supabase
      .from('services')
      .select('id, name, price, duration, discount_pct, is_active')
      .eq('is_active', true)
      .order('price', { ascending: true })
    if (data) setServices(data)
  }

  async function fetchBarbers() {
    const { data } = await supabase
      .from('profiles')
      .select('id, name, avatar_url, is_active, on_seat_client_id')
      .eq('role', 'barber')
      .order('name')
    if (data) setBarbers(data)
  }

  // ── Next appointment ──
  async function fetchNextAppointment() {
    if (!user?.id) return
    const { data, error } = await supabase
      .from('appointments')
      .select('id, barber_id, status, scheduled_at, reschedule_pending, rescheduled_at, selected_services, total_price, barber:barber_id(name), services(name, price)')
      .eq('client_id', user.id)
      .in('status', ['confirmed', 'pending'])
      .gte('scheduled_at', new Date().toISOString())
      .order('scheduled_at', { ascending: true })
      .limit(1)
      .maybeSingle()
    if (error) console.error('[ClientHome] nextAppt fetch error:', error)
    setNextAppt(data || null)
  }

  async function fetchMyQueueInfo() {
    if (!user?.id) return
    const { data: myRows } = await serviceSelect(
      `waitlist?select=id,barber_id,status,barber:barber_id(name)&client_id=eq.${encodeURIComponent(user.id)}&status=in.(pending,waiting,in_service)&order=joined_at.desc&limit=1`
    )
    const entry = myRows?.[0]
    if (!entry) { setMyQueueInfo(null); return }
    if (entry.status === 'waiting') {
      const { data: allWaiting } = await serviceSelect(
        `waitlist?select=id&barber_id=eq.${encodeURIComponent(entry.barber_id)}&status=eq.waiting&order=joined_at.asc`
      )
      const idx = (allWaiting || []).findIndex(r => r.id === entry.id)
      setMyQueueInfo({ status: 'waiting', position: idx >= 0 ? idx + 1 : 1, barberName: entry.barber?.name || '' })
    } else {
      setMyQueueInfo({ status: entry.status, position: null, barberName: entry.barber?.name || '' })
    }
  }

  useEffect(() => {
    fetchMyQueueInfo()
  }, [user?.id])

  useRealtime('waitlist', {}, () => fetchMyQueueInfo())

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

  useEffect(() => {
    if (!nextAppt) { setApptCountdown(''); return }
    function update() {
      const diff = new Date(nextAppt.scheduled_at) - new Date()
      if (diff <= 0) { setApptCountdown(''); return }
      const h = Math.floor(diff / 3600000)
      const m = Math.floor((diff % 3600000) / 60000)
      setApptCountdown(h > 0 ? `in ${h}h ${m}m` : `in ${m}m`)
    }
    update()
    const id = setInterval(update, 60000)
    return () => clearInterval(id)
  }, [nextAppt])

  async function fetchRecentSessions() {
    if (!user?.id) return
    // 1. Fetch appointments
    const { data: appts, error: apptsErr } = await supabase
      .from('appointments')
      .select('id, scheduled_at, created_at, status, barber:barber_id(id, name), services(name, price, discount_pct)')
      .eq('client_id', user.id)
      .order('created_at', { ascending: false })
      .limit(10)
    if (apptsErr) console.error('[ClientHome] appointments fetch error:', apptsErr)

    // 2. Fetch transactions
    const { data: txns, error: txnsErr } = await supabase
      .from('transactions')
      .select('id, barber_id, service_name, price_charged, original_price, discount_pct, created_at, barber:barber_id(name)')
      .eq('client_id', user.id)
      .order('created_at', { ascending: false })
      .limit(10)
    if (txnsErr) console.error('[ClientHome] transactions fetch error:', txnsErr)

    // 3. Match transactions to appointments
    const usedTxnIds = new Set()
    const paidApptIds = new Set()
    const apptList = appts || []

    for (const appt of apptList) {
      if (appt.status !== 'confirmed') continue
      const matchTxn = (txns || []).find(t =>
        !usedTxnIds.has(t.id) &&
        t.barber_id === appt.barber?.id &&
        new Date(t.created_at) >= new Date(appt.scheduled_at)
      )
      if (matchTxn) {
        usedTxnIds.add(matchTxn.id)
        paidApptIds.add(appt.id)
      }
    }

    const apptSessions = apptList.map(a => ({
      ...a,
      _paid: paidApptIds.has(a.id),
      _type: 'appointment',
      created_at: a.created_at
    }))

    const txnSessions = (txns || [])
      .filter(t => !usedTxnIds.has(t.id))
      .map(t => ({
        id:           t.id,
        scheduled_at: t.created_at,
        created_at:   t.created_at,
        status:       'confirmed',
        _paid:        true,
        _type:        'transaction',
        barber:       t.barber,
        services: {
          name:         t.service_name,
          price:        t.original_price,
          discount_pct: t.discount_pct || 0,
        },
      }))

    const all = [...apptSessions, ...txnSessions]
      .sort((a, b) => new Date(b.created_at || b.scheduled_at) - new Date(a.created_at || a.scheduled_at))
      .slice(0, 10)

    setRecentSessions(all)
  }

  const firstName = user?.name?.split(' ')[0] || (lang === 'ar' ? 'عزيزنا' : 'Friend')
  const loyaltyCuts   = user?.loyalty_cuts || 0
  const loyaltyTarget = 10
  const loyaltyProgress = (loyaltyCuts / loyaltyTarget) * 100

  const visibleSessions = showAllSessions ? recentSessions : recentSessions.slice(0, 1)

  const specialOffersCount = services.filter(s => s.discount_pct > 0).length
  const freeBarbersCount = barbers.filter(b => b.is_active && !b.on_seat_client_id).length

  function statusLabel(s, paid) {
    if (paid) return t('statusPaid') || (lang === 'ar' ? 'تم الدفع' : 'Paid')
    return t('status' + s.charAt(0).toUpperCase() + s.slice(1)) || s
  }

  function formatShopTime(timeStr) {
    if (!timeStr) return ''
    const [hStr, mStr = '00'] = String(timeStr).split(':')
    const h = parseInt(hStr, 10)
    if (isNaN(h)) return timeStr
    const period = h >= 12 ? (lang === 'ar' ? 'م' : 'PM') : (lang === 'ar' ? 'ص' : 'AM')
    const h12 = h % 12 === 0 ? 12 : h % 12
    return `${h12}:${mStr.slice(0, 2)} ${period}`
  }

  if (loading) return <ClientHomeSkeleton />

  return (
    <div className="ch-page">
      {/* ── 1. Top Header: Greeting + Shop Status ── */}
      <header className="ch-head">
        <div className="ch-greeting">
          <div className="ch-greeting-hi">
            {t('greeting')} <span>{firstName}</span>
          </div>
        </div>
        <div className="ch-head-status">
          <span className={`ch-status-dot-pulse ${shopSettings.is_open ? 'open' : 'closed'}`} />
          <span className="ch-head-hours">
            {shopSettings.is_open
              ? (lang === 'ar' ? `مفتوح اليوم حتى ${formatShopTime(shopSettings.close_time)}` : `Open today until ${formatShopTime(shopSettings.close_time)}`)
              : (lang === 'ar' ? `مغلق · يفتح الساعة ${formatShopTime(shopSettings.open_time)}` : `Closed · opens at ${formatShopTime(shopSettings.open_time)}`)}
          </span>
        </div>
      </header>

      {/* ── 2. Next Appointment Card ── */}
      <div className="ch-next-appt-card" style={{ direction: 'ltr' }}>
        {nextAppt ? (
          <>
            <div className="ch-next-appt-label">{lang === 'ar' ? 'الموعد القادم' : 'Next appointment'}</div>
            <div className="ch-next-appt-row">
              <div className="ch-next-appt-datetime">{formatApptTime(nextAppt.scheduled_at)}</div>
              {apptCountdown && <div className="ch-next-appt-countdown">{apptCountdown}</div>}
            </div>
            <div className="ch-next-appt-barber">
              {formatApptServices(nextAppt)} {lang === 'ar' ? 'مع' : 'with'} {nextAppt.barber?.name}
            </div>
            {nextAppt.reschedule_pending ? (
              <div style={{ marginTop: '0.65rem', display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.35rem 0.85rem', borderRadius: 999, background: 'rgba(201,168,76,0.15)', border: '1px solid rgba(201,168,76,0.45)', color: 'var(--gold, #c9a84c)', fontSize: '0.78rem', fontWeight: 700 }}>
                <span>⏳</span>
                <span>{lang === 'ar' ? 'قيد المراجعة' : 'Pending Review'}</span>
              </div>
            ) : (
              <div className="ch-next-appt-actions">
                <button
                  className="ch-next-appt-reschedule"
                  style={{ whiteSpace: 'nowrap', paddingLeft: '0.6rem', paddingRight: '0.6rem' }}
                  onClick={() => {
                    if (nextAppt.reschedule_pending) {
                      setToast({ msg: lang === 'ar' ? 'لديك طلب إعادة جدولة قيد المراجعة' : 'You already have a reschedule request under review', type: 'info' })
                      return
                    }
                    setShowReschedule(true)
                  }}
                >
                  <CalendarIcon />
                  <span>{lang === 'ar' ? 'إعادة جدولة' : 'Reschedule'}</span>
                </button>
                <button className="ch-next-appt-cancel" onClick={() => setShowCancelConfirm(true)}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                  <span>{lang === 'ar' ? 'إلغاء' : 'Cancel'}</span>
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="ch-next-appt-empty">
            <span className="ch-next-appt-empty-icon"><CalendarIcon /></span>
            <span>{lang === 'ar' ? 'لا يوجد موعد قادم' : 'No upcoming appointment'}</span>
          </div>
        )}

        {/* Big gold book button */}
        <button
          className={`ch-book-big-btn ${nextAppt ? 'is-disabled' : ''}`}
          disabled={!!nextAppt}
          onClick={() => setShowBooking(true)}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
            <line x1="16" y1="2" x2="16" y2="6" />
            <line x1="8" y1="2" x2="8" y2="6" />
            <line x1="3" y1="10" x2="21" y2="10" />
          </svg>
          <span>{t('bookNow')}</span>
        </button>

        {nextAppt && (
          <div className="ch-next-appt-hint">
            {lang === 'ar' ? 'لديك حجز بالفعل. قم بإعادة الجدولة أو الإلغاء للحجز مرة أخرى.' : 'You already have a booking. Reschedule or cancel to book again.'}
          </div>
        )}

        {/* Book same again — only if there's a previous session */}
        {recentSessions.length > 0 && (
          <>
            <div className="ch-next-appt-divider" />
            <button
              className={`ch-quick-row ch-rebook-in-card ${nextAppt ? 'is-disabled' : ''}`}
              disabled={!!nextAppt}
              onClick={() => {
                const last = recentSessions[0]
                setRebookData({
                  barber: last?.barber ? { id: last.barber_id || last.barber.id, name: last.barber.name } : null,
                  service: last?.services ? { id: last.service_id || last.services.id, ...last.services } : null,
                })
                setShowBooking(true)
              }}
            >
              <div className="ch-quick-row-left">
                <RebookIcon />
                <div className="ch-quick-row-text">
                  <span className="ch-quick-row-title">{lang === 'ar' ? 'احجز نفس الخدمة' : 'Book the same again'}</span>
                  <span className="ch-quick-row-sub">
                    {formatApptServices(recentSessions[0])}{recentSessions[0]?.barber?.name ? ` · ${recentSessions[0].barber.name}` : ''}
                  </span>
                </div>
              </div>
              <ChevronRightIcon />
            </button>
          </>
        )}
      </div>

      {/* ── 3. Live Waitlist Divider & Card ── */}
      <div className="ch-waitlist-or">
        {lang === 'ar' ? 'أو يمكنك الانضمام لقائمة الانتظار المباشرة' : 'or you can join the live waitlist'}
      </div>

      <div className="ch-quick-card">
        <button
          className="ch-quick-row"
          onClick={() => onNavigateTab ? onNavigateTab('waitlist') : null}
          style={myQueueInfo ? {
            borderColor: myQueueInfo.status === 'pending' ? 'rgba(201,168,76,0.45)' : 'rgba(34,197,94,0.45)',
            background: myQueueInfo.status === 'pending' ? 'rgba(201,168,76,0.08)' : 'rgba(34,197,94,0.08)',
          } : undefined}
        >
          <div className="ch-quick-row-left">
            <span style={{ color: myQueueInfo?.status === 'waiting' || myQueueInfo?.status === 'in_service' ? '#22c55e' : 'var(--gold)', display: 'flex' }}><QueueIconSm /></span>
            <div className="ch-quick-row-text">
              <span className="ch-quick-row-title">
                {myQueueInfo?.status === 'in_service'
                  ? (lang === 'ar' ? 'دورك على الكرسي الآن!' : 'On the chair now!')
                  : myQueueInfo?.status === 'waiting'
                    ? (lang === 'ar' ? `أنت رقم #${myQueueInfo.position} في الطابور` : `You are #${myQueueInfo.position} in queue`)
                    : myQueueInfo?.status === 'pending'
                      ? (lang === 'ar' ? 'طلب الطابور قيد المراجعة' : 'Queue request pending')
                      : (lang === 'ar' ? 'انضم لقائمة الانتظار' : 'Join the live queue')}
              </span>
              {myQueueInfo?.barberName && (
                <span className="ch-quick-row-sub">
                  {lang === 'ar' ? `مع ${myQueueInfo.barberName}` : `with ${myQueueInfo.barberName}`}
                </span>
              )}
            </div>
          </div>
          <ChevronRightIcon />
        </button>
      </div>

      {/* ── 3. Services and Offers Strip ── */}
      {services.length > 0 && (
        <section>
          <div className="ch-sec-hdr">
            <h3>{lang === 'ar' ? 'الخدمات والعروض' : 'Services and Offers'}</h3>
            <small>
              {specialOffersCount > 0
                ? (lang === 'ar' ? `خصومات (${specialOffersCount})` : `discounts (${specialOffersCount})`)
                : (lang === 'ar' ? 'الخدمات المتاحة' : 'Available services')}
            </small>
          </div>

          <div
            ref={servicesStripRef}
            className="ch-services-strip"
            role="group"
            aria-label="Services and offers"
          >
            {services.map(svc => {
              const hasDeal = svc.discount_pct > 0
              const finalPrice = hasDeal
                ? Math.round(svc.price * (1 - svc.discount_pct / 100))
                : svc.price

              return (
                <div
                  key={svc.id}
                  className={`ch-svc-card ${hasDeal ? 'has-deal' : ''}`}
                  onClick={() => setShowBooking(true)}
                  title={svc.name}
                >
                  {hasDeal && (
                    <span className="ch-svc-flag">
                      <TagIcon />
                      {svc.discount_pct}% {lang === 'ar' ? 'خصم' : 'off'}
                    </span>
                  )}
                  <div className="ch-svc-top-icon">
                    <ScissorsIconSm />
                  </div>
                  <b className="ch-svc-name">{svc.name}</b>
                  <span className="ch-svc-duration">
                    {svc.duration || 30} {lang === 'ar' ? 'دقيقة' : 'min'}
                  </span>
                  <div className="ch-svc-price-wrap">
                    {hasDeal && <s className="ch-svc-old-price">{svc.price}</s>}
                    <span>{finalPrice} {lang === 'ar' ? 'ج' : 'EGP'}</span>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* ── 4. Available Barbers ── */}
      {barbers.length > 0 && (
        <section>
          <div className="ch-sec-hdr" style={{ direction: 'ltr', textAlign: 'left' }}>
            <h3 style={{ fontFamily: "'Playfair Display', Georgia, serif", fontSize: '1rem', fontWeight: 700 }}>
              {lang === 'ar' ? 'متاحون الآن' : 'Available now'}
              {freeBarbersCount > 0 && (
                <span style={{ color: 'var(--text-muted)', fontFamily: 'Inter, sans-serif', fontSize: '0.82rem', fontWeight: 400, marginLeft: 6 }}>
                  ({freeBarbersCount})
                </span>
              )}
            </h3>
            <button className="ch-see-all-btn" onClick={() => setShowAllBarbers(true)}>
              {lang === 'ar' ? 'عرض الكل' : 'See all'}
            </button>
          </div>

          <div
            ref={barbersStripRef}
            className="ch-barbers-grid scrollable"
            role="group"
            aria-label="Available Barbers"
          >
            {barbers.map(barber => {
              const isOff = !barber.is_active
              const isBusy = barber.is_active && !!barber.on_seat_client_id
              return (
                <div
                  key={barber.id}
                  className={`ch-barber-chip ${isBusy ? 'busy' : ''} ${isOff ? 'off' : ''}`}
                  onClick={() => setSelectedBarber(barber)}
                >
                  <div className="ch-barber-av">
                    {barber.avatar_url ? (
                      <img src={barber.avatar_url} alt={barber.name} loading="lazy" decoding="async" />
                    ) : (
                      <span>{barber.name?.[0] || 'B'}</span>
                    )}
                    <span className="ch-barber-av-dot" />
                  </div>
                  <b className="ch-barber-name">{barber.name}</b>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* All Barbers Modal */}
      {showAllBarbers && (
        <div className="ch-barbers-modal-overlay" onClick={() => setShowAllBarbers(false)}>
          <div className="ch-barbers-modal" onClick={e => e.stopPropagation()}>
            <div className="ch-barbers-modal-hdr">
              <span>{lang === 'ar' ? 'جميع الحلاقين' : 'All Barbers'}</span>
              <button onClick={() => setShowAllBarbers(false)}>✕</button>
            </div>
            {barbers.map(barber => {
              const isOff = !barber.is_active
              const isBusy = barber.is_active && !!barber.on_seat_client_id
              const statusText = isOff ? 'Off today' : isBusy ? 'Busy' : 'Free now'
              const statusColor = isOff ? '#555' : isBusy ? 'var(--gold)' : '#2ecc71'
              return (
                <div
                  key={barber.id}
                  className="ch-barbers-modal-row"
                  onClick={() => { setShowAllBarbers(false); setSelectedBarber(barber) }}
                >
                  <div className="ch-barbers-modal-av">
                    {barber.avatar_url
                      ? <img src={barber.avatar_url} alt={barber.name} loading="lazy" decoding="async" />
                      : <span>{barber.name?.[0] || 'B'}</span>}
                  </div>
                  <div className="ch-barbers-modal-info">
                    <span className="ch-barbers-modal-name">{barber.name}</span>
                    <span style={{ fontSize: '0.75rem', color: statusColor }}>{statusText}</span>
                  </div>
                  <span style={{ display: 'inline-flex', transform: lang === 'ar' ? 'none' : 'scaleX(-1)' }}>
                    <ChevronLeftIcon />
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* ── 5. Loyalty Card (Redesigned) ── */}
      <div className="ch-loyalty-card">
        {/* Header row: counter left, title right */}
        <div className="ch-loyalty-hdr">
          <span className="ch-loyalty-counter">{loyaltyCuts} / {loyaltyTarget}</span>
          <span className="ch-loyalty-title">{t('loyaltyTitle')}</span>
        </div>

        {/* 10 dots row */}
        <div className="ch-loyalty-dots">
          {Array.from({ length: loyaltyTarget }, (_, i) => {
            const done = i < loyaltyCuts
            const isGift = i === loyaltyTarget - 1
            return (
              <div key={i} className={`ch-loyalty-dot ${done ? 'done' : ''} ${isGift && !done ? 'gift' : ''} ${isGift && !done && loyaltyCuts === loyaltyTarget - 1 ? 'glow' : ''}`}>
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

        {/* Subtitle */}
        <div className="ch-loyalty-sub">
          {lang === 'ar'
            ? `${loyaltyTarget - loyaltyCuts} قصات أخرى حتى خصمك`
            : `${loyaltyTarget - loyaltyCuts} more cuts until your 10% offer`}
        </div>

        {/* Divider */}
        <div className="ch-loyalty-divider" />

        {/* Code row + Copy button */}
        <div className="ch-loyalty-code-row">
          <div>
            <div className="ch-loyalty-code-label">{t('loyaltyCode')}</div>
            <div className="ch-loyalty-code">{user?.client_code || '------'}</div>
          </div>
          <button
            className={`ch-loyalty-copy-btn${codeCopied ? ' copied' : ''}`}
            onClick={() => {
              const code = user?.client_code || ''
              if (navigator.clipboard) navigator.clipboard.writeText(code)
              setCodeCopied(true)
              setTimeout(() => setCodeCopied(false), 2000)
            }}
          >
            {codeCopied ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" style={{ width: 15, height: 15 }}>
                <polyline points="20 6 9 17 4 12"/>
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: 15, height: 15 }}>
                <rect x="9" y="9" width="13" height="13" rx="2"/>
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
              </svg>
            )}
            {codeCopied ? (lang === 'ar' ? 'تم النسخ' : 'Copied!') : (lang === 'ar' ? 'نسخ' : 'Copy')}
          </button>
        </div>
      </div>

      {/* ── 6. Recent Sessions (Updated Modern Design) ── */}
      {recentSessions.length > 0 && (
        <section className="ch-recent">
          <div className="ch-recent-header">
            <h3>{t('recentSessions')}</h3>
            {recentSessions.length > 1 && (
              <button
                className="ch-recent-toggle-btn"
                onClick={() => setShowAllSessions(v => !v)}
              >
                {showAllSessions ? t('showLess') : t('showAll', { n: recentSessions.length })}
              </button>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0' }}>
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
                    <p className="ch-sess-title">{svc?.name || t('service')}</p>
                    <p className="ch-sess-meta">
                      {t('with')} {s.barber?.name || t('barber')} &middot; {formatDate(s.scheduled_at)}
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

      {/* Booking Sheet Modal */}
      {showBooking && (
        <BookingSheet
          user={user}
          initialBarber={rebookData?.barber}
          initialService={rebookData?.service}
          onClose={() => { setShowBooking(false); setRebookData(null) }}
          onBooked={() => {
            setShowBooking(false)
            setRebookData(null)
            fetchRecentSessions()
            fetchNextAppointment()
            setToast({ msg: t('bookingSuccess'), type: 'success' })
          }}
        />
      )}

      {/* Session Rating Popup Modal */}
      <RatingPopupModal
        user={user}
        barbers={barbers}
        onRated={() => {
          setToast({ msg: t('ratingDone') || (lang === 'ar' ? 'شكراً على تقييمك!' : 'Thank you for your rating!'), type: 'success' })
        }}
      />

      {/* Cancel Confirm Modal */}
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
                ? `موعدك لـ ${formatApptServices(nextAppt)} مع ${nextAppt.barber?.name}، ${formatApptTime(nextAppt.scheduled_at)}، سيتم إلغاؤه. لا يمكن التراجع عن ذلك.`
                : `Your appointment for ${formatApptServices(nextAppt)} with ${nextAppt.barber?.name}, ${formatApptTime(nextAppt.scheduled_at)}, will be cancelled. This can't be undone.`}
            </div>
            <div style={{ display: 'flex', gap: '0.75rem' }}>
              <button onClick={() => setShowCancelConfirm(false)} style={{ flex: 1, padding: '0.85rem', borderRadius: 14, background: '#1a1a1a', border: '1px solid #2a2a2a', color: '#fff', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                {lang === 'ar' ? 'احتفظ به' : 'Keep it'}
              </button>
              <button onClick={handleCancelAppt} disabled={cancellingAppt} style={{ flex: 1, padding: '0.85rem', borderRadius: 14, background: '#e74c3c', border: 'none', color: '#fff', fontWeight: 800, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'inherit' }}>
                {cancellingAppt ? <span className="btn-spinner" style={{ width: 16, height: 16, borderTopColor: '#fff' }} /> : (lang === 'ar' ? 'نعم، إلغاء' : 'Yes, cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reschedule Sheet */}
      {showReschedule && nextAppt && (
        <HomeRescheduleSheet
          appt={nextAppt}
          user={user}
          lang={lang}
          onClose={() => setShowReschedule(false)}
          onRescheduled={(newTime) => {
            setShowReschedule(false)
            setNextAppt(prev => ({ ...prev, reschedule_pending: true, rescheduled_at: newTime }))
            setToast({ msg: lang === 'ar' ? 'تم إرسال طلب إعادة الجدولة' : 'Reschedule request sent', type: 'success' })
          }}
        />
      )}

      {toast && <Toast msg={toast.msg} type={toast.type} onDone={() => setToast(null)} />}

      {selectedBarber && (
        <BarberProfileViewModal
          barber={selectedBarber}
          onClose={() => setSelectedBarber(null)}
          currentUserId={user?.id}
          user={user}
          onNavigateTab={onNavigateTab}
        />
      )}
    </div>
  )
}

function formatDate(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getDate()}/${d.getMonth()+1}/${d.getFullYear()}`
}

function formatApptTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const today = new Date()
  const tomorrow = new Date(); tomorrow.setDate(today.getDate() + 1)
  const dayLabel = d.toDateString() === today.toDateString()
    ? 'Today'
    : d.toDateString() === tomorrow.toDateString()
    ? 'Tomorrow'
    : `${d.getDate()} ${d.toLocaleString('en', { month: 'short' })}`
  const h = d.getHours(), m = String(d.getMinutes()).padStart(2,'0')
  const ampm = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 || 12
  return `${dayLabel}, ${h12}:${m} ${ampm}`
}

function TrashIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{width:22,height:22}}><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>
}

function HomeRescheduleSheet({ appt, user, lang, onClose, onRescheduled }) {
  const DAYS_SHORT = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return d })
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

  const TIME_SLOTS = []
  for (let h = 8; h <= 22; h++) for (const m of [0, 30]) { if (h === 22 && m === 30) break; TIME_SLOTS.push({ h, m }) }

  function timeLabel(h, m) {
    const ampm = h >= 12 ? 'PM' : 'AM'
    const h12 = h % 12 || 12
    return `${h12}:${String(m).padStart(2,'0')} ${ampm}`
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

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 1300, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }} onClick={onClose}>
      <div style={{ background: '#0f0f0f', borderRadius: '24px 24px 0 0', padding: '1.25rem 1.25rem 2rem', maxHeight: '88vh', overflowY: 'auto', direction: 'ltr' }} onClick={e => e.stopPropagation()}>
        <div style={{ width: 36, height: 4, background: '#2a2a2a', borderRadius: 2, margin: '0 auto 1.25rem' }} />
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem' }}>
          <button onClick={onClose} style={{ width: 32, height: 32, borderRadius: '50%', background: '#1a1a1a', border: '1px solid #2a2a2a', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
          <span style={{ fontWeight: 800, fontSize: '1.05rem' }}>Reschedule</span>
          <div style={{ width: 32 }} />
        </div>

        <div style={{ background: '#161616', border: '1px solid #2a2a2a', borderRadius: 14, padding: '0.85rem 1rem', marginBottom: '1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontWeight: 700, fontSize: '0.9rem' }}>{formatApptServices(appt)} with {appt.barber?.name}</span>
        </div>

        <div style={{ marginBottom: '1rem' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '0.5rem' }}>Pick a new day</div>
          <div style={{ display: 'flex', gap: '0.4rem', overflowX: 'auto', paddingBottom: 4 }}>
            {days.map((d, i) => {
              const isSel = d.toDateString() === new Date(selDay).toDateString()
              return (
                <button key={i} onClick={() => setSelDay(d)} style={{ flex: '0 0 52px', display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '0.6rem 0.3rem', borderRadius: 12, border: `1px solid ${isSel ? 'var(--gold)' : '#2a2a2a'}`, background: isSel ? 'var(--gold)' : '#161616', color: isSel ? '#000' : '#fff', cursor: 'pointer', gap: 2, fontFamily: 'inherit' }}>
                  <span style={{ fontSize: '0.65rem', fontWeight: 600, opacity: 0.75 }}>{DAYS_SHORT[d.getDay()]}</span>
                  <span style={{ fontSize: '1.1rem', fontWeight: 800 }}>{d.getDate()}</span>
                </button>
              )
            })}
          </div>
        </div>

        <div style={{ marginBottom: '1.25rem' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '0.5rem' }}>Pick a new time</div>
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
                    fontFamily: 'inherit',
                  }}
                >
                  {timeLabel(h, m)}
                </button>
              )
            })}
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.75rem' }}>
          <button onClick={onClose} style={{ flex: 1, padding: '0.85rem', borderRadius: 14, background: '#1a1a1a', border: '1px solid #2a2a2a', color: '#fff', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>Keep current</button>
          <button onClick={handleSave} disabled={saving} style={{ flex: 2, padding: '0.85rem', borderRadius: 14, background: 'linear-gradient(135deg, var(--gold), var(--gold-light))', border: 'none', color: '#000', fontWeight: 800, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'inherit' }}>
            {saving ? <span className="btn-spinner" style={{ width: 16, height: 16, borderTopColor: '#000' }} /> : 'Confirm new time'}
          </button>
        </div>
      </div>
    </div>
  )
}

function CalendarIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: 18, height: 18 }}>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  )
}

function QueueIconSm() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: 18, height: 18 }}>
      <line x1="8" y1="6" x2="21" y2="6" />
      <line x1="8" y1="12" x2="21" y2="12" />
      <line x1="8" y1="18" x2="21" y2="18" />
      <line x1="3" y1="6" x2="3.01" y2="6" />
      <line x1="3" y1="12" x2="3.01" y2="12" />
      <line x1="3" y1="18" x2="3.01" y2="18" />
    </svg>
  )
}

function ScissorsIconSm() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ width: 22, height: 22 }}>
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <line x1="20" y1="4" x2="8.12" y2="15.88" />
      <line x1="14.47" y1="14.48" x2="20" y2="20" />
      <line x1="8.12" y1="8.12" x2="12" y2="12" />
    </svg>
  )
}

function ChevronLeftIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ width: 14, height: 14 }}>
      <polyline points="15 18 9 12 15 6" />
    </svg>
  )
}

function ChevronRightIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ width: 14, height: 14 }}>
      <polyline points="9 18 15 12 9 6" />
    </svg>
  )
}

function RebookIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ width: 20, height: 20, flexShrink: 0, color: 'var(--gold)' }}>
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
      <polyline points="3 3 3 8 8 8"/>
    </svg>
  )
}

function TagIcon() {  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ width: 11, height: 11 }}>
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <line x1="7" y1="7" x2="7.01" y2="7" />
    </svg>
  )
}
