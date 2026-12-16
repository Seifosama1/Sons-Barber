import { useState, useEffect, useCallback, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { BarberQueueSkeleton } from '../components/ClientSkeletons'
import { useRealtime } from '../lib/useRealtime'
import { notifyClientPush, notifyRescheduleAction } from '../lib/usePushNotifications'
import { bookingApprovedText, bookingRejectedText } from '../lib/notifText'
import { serviceInsert, serviceSelect } from '../lib/serviceDb'
import { useLang } from '../context/LanguageContext'
import { formatApptServices, getApptTotalPrice } from '../lib/bookingDisplay'
import ServicesSection from './ServicesSection'

const DAYS_AR   = ['الأحد','الإثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت']
const MONTHS_AR = ['يناير','فبراير','مارس','إبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر']

function getWeekDays() {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(); d.setDate(d.getDate() + i); return d
  })
}
function formatHour(h) {
  if (h === 0)   return '12 ص'
  if (h < 12)   return `${h} ص`
  if (h === 12) return '12 م'
  return `${h - 12} م`
}

function formatApptTimeDash(iso, lang = 'ar') {
  if (!iso) return ''
  const d = new Date(iso)
  const today = new Date()
  const tomorrow = new Date(); tomorrow.setDate(today.getDate() + 1)
  const dayLabel =
    d.toDateString() === today.toDateString()
      ? (lang === 'ar' ? 'اليوم' : 'Today')
      : d.toDateString() === tomorrow.toDateString()
      ? (lang === 'ar' ? 'غداً' : 'Tomorrow')
      : `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`
  const h = d.getHours()
  const m = String(d.getMinutes()).padStart(2, '0')
  const period = h < 12 ? (lang === 'ar' ? 'ص' : 'AM') : (lang === 'ar' ? 'م' : 'PM')
  const h12 = h % 12 || 12
  return `${dayLabel}, ${h12}:${m} ${period}`
}

export default function DashTab({ user, onNavigateTab }) {
  const { lang } = useLang()
  const [showHoursEditor, setShowHoursEditor] = useState(false)
  const [showAllRequests, setShowAllRequests] = useState(false)
  const [detailReq, setDetailReq]             = useState(null)

  const [weekDays]       = useState(getWeekDays)
  const [selectedDay, setSelectedDay]     = useState(weekDays[0])
  const [barbers, setBarbers]             = useState([])
  const [selectedBarber, setSelectedBarber] = useState(null)
  const [appointments, setAppointments]   = useState([])
  const [stats, setStats]                 = useState({ today: 0, week: 0, clients: 0, pending: 0 })

  // Shop settings
  const [shopSettings, setShopSettings]   = useState({ is_open: true, open_time: '09:00', close_time: '22:00' })
  const manualOpenRef = useRef(false)
  const [savingHours, setSavingHours]     = useState(false)

  // Reservation requests
  const [requests, setRequests]           = useState([])
  const [loadingReq, setLoadingReq]       = useState(true)

  useEffect(() => {
    fetchBarbers()
    fetchStats()
    fetchShopSettings()
    fetchRequests()

    const pollId = setInterval(() => {
      if (document.visibilityState === 'hidden') return
      fetchRequests({ silent: true })
      fetchStats()
    }, 30000)
    return () => clearInterval(pollId)
  }, [])

  useEffect(() => {
    if (selectedBarber) fetchAppointments()
  }, [selectedDay, selectedBarber])

  // Auto-close shop when current time is past set working hours
  useEffect(() => {
    function isOutsideWorkingHours(openTime, closeTime) {
      if (!openTime || !closeTime || openTime === closeTime) return false
      const [openH, openM] = openTime.split(':').map(Number)
      const [closeH, closeM] = closeTime.split(':').map(Number)
      if ([openH, openM, closeH, closeM].some(Number.isNaN)) return false

      const now = new Date()
      const nowMinutes = now.getHours() * 60 + now.getMinutes()
      const openMinutes = openH * 60 + openM
      const closeMinutes = closeH * 60 + closeM

      if (openMinutes < closeMinutes) {
        return nowMinutes >= closeMinutes || nowMinutes < openMinutes
      }
      return nowMinutes >= closeMinutes && nowMinutes < openMinutes
    }

    // Admin toggle (toggleShopOpen) is the source of truth for shop_settings.is_open;
    // do not auto-overwrite is_open to false on mount/account switch.
  }, [shopSettings.is_open, shopSettings.open_time, shopSettings.close_time])

  // ── Realtime subscriptions ──
  // 1. New/updated appointment → refresh requests list + stats
  useRealtime('appointments', {}, (payload) => {
    fetchRequests()
    fetchStats()
    if (selectedBarber) fetchAppointments()
  })

  // 2. Shop settings changed from another device → sync immediately
  useRealtime('shop_settings', {}, (payload) => {
    if (payload.new) {
      setShopSettings({
        is_open:    payload.new.is_open,
        open_time:  payload.new.open_time?.slice(0,5)  || '09:00',
        close_time: payload.new.close_time?.slice(0,5) || '22:00',
      })
    }
  })

  // 3. New barber added → refresh barber list
  useRealtime('profiles', { filter: 'role=eq.barber' }, () => {
    fetchBarbers()
  })

  /* ── Fetchers ── */
  async function fetchBarbers() {
    const { data } = await supabase.from('profiles').select('id, name').eq('role', 'barber').order('created_at')
    if (data?.length) { setBarbers(data); setSelectedBarber(data[0]) }
  }

  async function fetchAppointments() {
    const start = new Date(selectedDay); start.setHours(0,0,0,0)
    const end   = new Date(selectedDay); end.setHours(23,59,59,999)
    const { data } = await supabase
      .from('appointments')
      .select('id, scheduled_at, status, deposit_amount, client:client_id(name), services(name, price, duration)')
      .eq('barber_id', selectedBarber.id)
      .in('status', ['confirmed', 'pending', 'completed'])
      .gte('scheduled_at', start.toISOString())
      .lte('scheduled_at', end.toISOString())
      .order('scheduled_at')
    setAppointments(data || [])
  }

  async function fetchStats() {
    const todayStart = new Date(); todayStart.setHours(0,0,0,0)
    const todayEnd   = new Date(); todayEnd.setHours(23,59,59,999)
    const weekStart  = new Date(); weekStart.setDate(weekStart.getDate() - weekStart.getDay())
    const [todayRes, weekRes, clientsRes, pendingRes, transactionsRes] = await Promise.all([
      supabase.from('appointments').select('id',{count:'exact',head:true}).gte('scheduled_at',todayStart.toISOString()).lte('scheduled_at',todayEnd.toISOString()),
      supabase.from('appointments').select('id',{count:'exact',head:true}).gte('scheduled_at',weekStart.toISOString()),
      supabase.from('profiles').select('id',{count:'exact',head:true}).eq('role','client'),
      supabase.from('appointments').select('id',{count:'exact',head:true}).eq('status','pending'),
      supabase.from('transactions').select('id',{count:'exact',head:true}).gte('created_at',todayStart.toISOString()).lte('created_at',todayEnd.toISOString()),
    ])
    const next = {
      today: todayRes.count || 0,
      week: weekRes.count || 0,
      todayHaircuts: transactionsRes?.count || 0,
      clients: clientsRes.count || 0,
      pending: pendingRes.count || 0,
    }
    setStats(prev => (
      prev.today === next.today &&
      prev.week === next.week &&
      prev.todayHaircuts === next.todayHaircuts &&
      prev.clients === next.clients &&
      prev.pending === next.pending
    ) ? prev : next)
  }

  async function fetchShopSettings() {
    const { data } = await supabase.from('shop_settings').select('*').eq('id', 1).single()
    if (data) setShopSettings({ is_open: data.is_open, open_time: data.open_time?.slice(0,5) || '09:00', close_time: data.close_time?.slice(0,5) || '22:00' })
  }

  async function fetchRequests({ silent = false } = {}) {
    if (!silent) setLoadingReq(true)
    const { data } = await supabase
      .from('appointments')
      .select('id, client_id, scheduled_at, rescheduled_at, reschedule_pending, rescheduled_by, status, instapay_image_url, deposit_amount, notes, client:client_id(id, name, phone), services(name), barber:barber_id(name)')
      .or('status.eq.pending,reschedule_pending.eq.true')
      .order('created_at', { ascending: false })
    const sorted = (data || []).sort((a, b) => (b.reschedule_pending ? 1 : 0) - (a.reschedule_pending ? 1 : 0))
    setRequests(prev => JSON.stringify(prev) === JSON.stringify(sorted) ? prev : sorted)
    if (!silent) setLoadingReq(false)
  }

  async function handleRescheduleAction(req, approved) {
    if (!req?.id) return
    const update = approved
      ? { scheduled_at: req.rescheduled_at, rescheduled_at: null, reschedule_pending: false, rescheduled_by: null }
      : { rescheduled_at: null, reschedule_pending: false, rescheduled_by: null }

    await supabase.from('appointments').update(update).eq('id', req.id)

    const targetClientId = req.client_id || req.client?.id
    let clientLang = 'ar'
    if (targetClientId) {
      const { data: profRows } = await serviceSelect(`profiles?select=lang&id=eq.${targetClientId}&limit=1`)
      clientLang = profRows?.[0]?.lang || 'ar'
    }

    await notifyRescheduleAction({
      approved,
      clientId:      targetClientId,
      newTime:       formatApptTimeDash(req.rescheduled_at, clientLang),
      originalTime:  formatApptTimeDash(req.scheduled_at, clientLang),
      appointmentId: req.id,
      clientLang,
    })

    setDetailReq(null)
    fetchRequests()
    fetchStats()
    if (selectedBarber) fetchAppointments()
  }

  /* ── Actions ── */
  async function toggleShopOpen() {
    const newVal = !shopSettings.is_open
    manualOpenRef.current = newVal
    setShopSettings(s => ({ ...s, is_open: newVal }))
    const { error } = await supabase
      .from('shop_settings')
      .update({ is_open: newVal, updated_at: new Date().toISOString() })
      .eq('id', 1)
    if (error) {
      manualOpenRef.current = !newVal
      setShopSettings(s => ({ ...s, is_open: !newVal }))
    }
  }

  async function saveHours() {
    setSavingHours(true)
    await supabase.from('shop_settings').update({
      open_time: shopSettings.open_time,
      close_time: shopSettings.close_time,
      updated_at: new Date().toISOString()
    }).eq('id', 1)
    setSavingHours(false)
  }

  async function reviewRequest(id, action) {
    const req = requests.find(r => r.id === id)
    const adminPhone = '01288894721'

    const { error: updateErr } = await supabase.from('appointments').update({
      status: action,
      reviewed_at: new Date().toISOString(),
    }).eq('id', id)

    if (updateErr) {
      console.error('reviewRequest update failed:', updateErr)
      // Try without reviewed_at in case column doesn't exist
      const { error: retryErr } = await supabase.from('appointments')
        .update({ status: action })
        .eq('id', id)
      if (retryErr) {
        console.error('reviewRequest retry failed:', retryErr)
        alert('فشل تحديث الحجز: ' + retryErr.message)
        return
      }
    }

    // Send notification to client in their preferred language
    if (req?.client?.id) {
      const isApproved = action === 'confirmed'
      const { title: notifTitle, body: notifBody } = isApproved
        ? await bookingApprovedText(req.client.id, req.barber?.name)
        : await bookingRejectedText(req.client.id, adminPhone)

      await serviceInsert('notifications', {
        target_user_id: req.client.id,
        title: notifTitle,
        body: notifBody,
        type: isApproved ? 'booking_approved' : 'booking_rejected',
        action_url: isApproved ? null : adminPhone,
        sent_by: (await supabase.auth.getUser()).data.user?.id,
      })
      // FCM push is now auto-triggered by serviceInsert above
    }

    setRequests(prev => prev.filter(r => r.id !== id))
    setStats(s => ({ ...s, pending: Math.max(0, s.pending - 1) }))
  }

  async function getReceiptUrl(path) {
    if (!path) return
    const { data } = await supabase.storage.from('instapay-receipts').createSignedUrl(path, 60)
    if (data?.signedUrl) setViewingReceipt(data.signedUrl)
  }

  /* ── Derived ── */
  const hours = Array.from({ length: 24 }, (_, i) => i)
  const apptByHour = {}
  appointments.forEach(a => { apptByHour[new Date(a.scheduled_at).getHours()] = a })
  const selectedDateLabel = `${DAYS_AR[selectedDay.getDay()]}، ${selectedDay.getDate()} ${MONTHS_AR[selectedDay.getMonth()]}`
  const firstName = user?.name?.split(' ')[0] || 'مدير'

  return (
    <div className="dash-page">

      {/* Greeting */}
      <div className="dash-greeting">
        <div className="greeting-hi">{getGreeting()}، <span>{firstName}</span></div>
        <div className="greeting-sub">{DAYS_AR[new Date().getDay()]} {new Date().getDate()} {MONTHS_AR[new Date().getMonth()]}</div>
      </div>

      {/* ── Shop toggle — compact single card ── */}
      <div className="dsh-shop-card">
        <button className={`dsh-toggle ${shopSettings.is_open ? 'on' : 'off'}`} onClick={toggleShopOpen}>
          <span className="dsh-toggle-knob" />
        </button>
        <div className="dsh-shop-info">
          <div className="dsh-shop-status">
            <span className={`status-dot ${shopSettings.is_open ? 'open' : 'closed'}`} />
            <span className="dsh-shop-label">{shopSettings.is_open ? 'المحل مفتوح' : 'المحل مغلق'}</span>
          </div>
          <div className="dsh-shop-sub">
            {`اليوم ${shopSettings.open_time} – ${shopSettings.close_time}`}
            <button className="dsh-edit-link" onClick={() => setShowHoursEditor(v => !v)}>
              {showHoursEditor ? ' · إخفاء' : ' · تعديل الساعات ‹'}
            </button>
          </div>
        </div>
      </div>

      {showHoursEditor && (
        <div className="working-hours-card">
          <div className="wh-row">
            <button className="wh-save-btn" onClick={saveHours} disabled={savingHours}>
              {savingHours ? <span className="app-spinner" style={{ width: 16, height: 16, borderWidth: 2 }} /> : 'حفظ'}
            </button>
            <div className="wh-field">
              <label className="wh-label">الإغلاق</label>
              <input type="time" className="wh-input" value={shopSettings.close_time}
                onChange={e => setShopSettings(s => ({ ...s, close_time: e.target.value }))} />
            </div>
            <div className="wh-divider">—</div>
            <div className="wh-field">
              <label className="wh-label">الفتح</label>
              <input type="time" className="wh-input" value={shopSettings.open_time}
                onChange={e => setShopSettings(s => ({ ...s, open_time: e.target.value }))} />
            </div>
          </div>
        </div>
      )}

      {/* Stats — pending first (highlighted gold), then today's haircuts, then today */}
      <div className="dash-stats-row">
        <div 
          className="stat-chip clickable-chip" 
          style={stats.pending > 0 ? { borderColor:'#c9a84c', background:'rgba(201,168,76,0.06)' } : {}}
          onClick={() => onNavigateTab && onNavigateTab('stats')}
        >
          <span className="stat-chip-val" style={stats.pending > 0 ? { color:'#c9a84c' } : {}}>{stats.pending}</span>
          <span className="stat-chip-label">طلبات معلقة</span>
        </div>
        <div 
          className="stat-chip clickable-chip"
          onClick={() => onNavigateTab && onNavigateTab('stats')}
          title="عرض الإحصائيات"
        >
          <span className="stat-chip-val">{stats.todayHaircuts}</span>
          <span className="stat-chip-label">قصات اليوم</span>
        </div>
        <div 
          className="stat-chip clickable-chip"
          onClick={() => onNavigateTab && onNavigateTab('stats')}
        >
          <span className="stat-chip-val">{stats.today}</span>
          <span className="stat-chip-label">حجوزات اليوم</span>
        </div>
      </div>

      {/* ── Services menu ── */}
      <ServicesSection />

      {/* ── Reservation Requests ── */}
      <div className={`requests-section ${stats.pending > 0 ? 'has-pending-requests' : ''}`}>
        <div className="section-header">
          <div className="section-title-wrap" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span className="section-title">طلبات الحجز</span>
            {stats.pending > 0 && (
              <span className="req-pulse-indicator" title={`${stats.pending} طلبات معلقة`}>
                <span className="req-pulse-ping" />
                <span className="req-pulse-dot" />
              </span>
            )}
          </div>
          <div style={{ display:'flex', gap:'0.5rem', alignItems:'center' }}>
            {stats.pending > 0 && <span className="badge-count pending-badge">{stats.pending} معلق</span>}
            <button className="dsh-view-all-btn" onClick={() => setShowAllRequests(v => !v)}>
              {showAllRequests ? 'إخفاء' : 'عرض الكل'}
            </button>
          </div>
        </div>

        {loadingReq ? (
          <BarberQueueSkeleton />
        ) : requests.length === 0 ? (
          <div className="req-empty">
            <CheckCircleIcon />
            <span>لا توجد طلبات معلقة</span>
          </div>
        ) : (
          (showAllRequests ? requests : requests.slice(0, 2)).map(req => (
            <InlineRequestCard
              key={req.id}
              req={req}
              onApprove={() => reviewRequest(req.id, 'confirmed')}
              onReject={() => reviewRequest(req.id, 'rejected')}
              onViewDetail={() => setDetailReq(req)}
            />
          ))
        )}
      </div>

      {/* ── Week schedule ── */}
      <div className="week-section">
        <div className="section-header">
          <span className="section-title">جدول الأسبوع</span>
        </div>
        <div className="week-strip">
          {weekDays.map((d, i) => {
            const isSel = d.toDateString() === selectedDay.toDateString()
            return (
              <button key={i} className={`day-pill ${isSel ? 'active' : ''}`} onClick={() => setSelectedDay(d)}>
                <span className="day-pill-name">{DAYS_AR[d.getDay()].slice(0,3)}</span>
                <span className="day-pill-num">{d.getDate()}</span>
                <span className="day-dot" />
              </button>
            )
          })}
        </div>

        {barbers.length > 0 && (
          <div className="barber-selector">
            {barbers.map(b => (
              <button key={b.id} className={`barber-chip ${selectedBarber?.id === b.id ? 'active' : ''}`} onClick={() => setSelectedBarber(b)}>
                {b.name}
              </button>
            ))}
          </div>
        )}

        <div className="schedule-card">
          <div className="schedule-card-header">
            <span className="schedule-date-label">{selectedDateLabel}</span>
            {selectedBarber && (
              <span className="schedule-barber-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <ScissorsIconSm /> {selectedBarber.name}
              </span>
            )}
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
              {appointments.length} حجوزات · {appointments.reduce((s,a) => s + (a.deposit_amount||0), 0)} ج
            </span>
          </div>
          <div className="schedule-timeline" style={{ overflowY: 'auto', maxHeight: 420 }}>
            {Array.from({length: 15}, (_,i) => i + 8).map(h => {
              const appt = apptByHour[h]
              const timeLabel = h < 12 ? `${h} ص` : h === 12 ? '12 م' : `${h-12} م`
              return (
                <div className="hour-row" key={h}>
                  <div className="hour-label" style={{ direction: 'ltr', textAlign: 'center' }}>{timeLabel}</div>
                  <div className="hour-slot">
                    {appt ? (
                      <div className="booking-block" style={{ background: 'var(--bg-card2)', border: '1px solid #2a2a2a', borderRadius: 10, padding: '0.45rem 0.65rem' }}>
                        <span className="booking-client" style={{ fontWeight: 700, fontSize: '0.85rem' }}>{appt.client?.name || 'عميل'}</span>
                        <span className="booking-service" style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 1 }}>
                          {formatApptServices(appt) || 'خدمة'}
                          {getApptTotalPrice(appt) != null ? ` · ${getApptTotalPrice(appt)} ج` : (appt.deposit_amount ? ` · ${appt.deposit_amount} ج` : '')}
                          {appt.services?.duration ? ` · ${appt.services.duration} د` : ''}
                        </span>
                      </div>
                    ) : (
                      <span className="hour-empty" style={{ color: '#2a2a2a', fontSize: '0.78rem' }}>متاح · اضغط للحجز +</span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* Detail sheet for an inline-tapped request */}
        {detailReq && (
          <RequestDetailModal
            req={detailReq}
            lang={lang}
            onClose={() => setDetailReq(null)}
            onRescheduleAction={(approved) => handleRescheduleAction(detailReq, approved)}
            onApprove={() => {
              reviewRequest(detailReq.id, 'confirmed')
              setDetailReq(null)
            }}
            onReject={() => {
              reviewRequest(detailReq.id, 'rejected')
              setDetailReq(null)
            }}
          />
        )}
      </div>

    </div>
  )
}

/* ── Request Detail Sheet & 16:9 Modal Preview ── */
function RequestDetailModal({ req, lang = 'ar', onClose, onApprove, onReject, onRescheduleAction }) {
  const [receiptUrl, setReceiptUrl] = useState(null)
  const [loadingImg, setLoadingImg] = useState(false)
  const [preview169, setPreview169] = useState(false)
  const [acting, setActing] = useState(null)

  const date = new Date(req.scheduled_at)
  const dateStr = `${DAYS_AR[date.getDay()]} ${date.getDate()} ${MONTHS_AR[date.getMonth()]} - ${date.getHours()}:${String(date.getMinutes()).padStart(2,'0')}`

  useEffect(() => {
    if (req.instapay_image_url) {
      setLoadingImg(true)
      supabase.storage
        .from('instapay-receipts')
        .createSignedUrl(req.instapay_image_url, 600)
        .then(({ data }) => {
          if (data?.signedUrl) setReceiptUrl(data.signedUrl)
          setLoadingImg(false)
        })
        .catch(() => setLoadingImg(false))
    }
  }, [req.instapay_image_url])

  async function handleAct(fn, label) {
    setActing(label)
    await fn()
    setActing(null)
  }

  return (
    <>
      <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
        <div className="modal-sheet req-sheet">
          <div className="sheet-handle" />
          <div className="sheet-title">مراجعة طلب الحجز</div>

          {/* Client info */}
          <div className="req-sheet-section">
            <div className="req-sheet-row">
              <span className="req-sheet-label">العميل</span>
              <span className="req-sheet-val">{req.client?.name || '—'}</span>
            </div>
            <div className="req-sheet-row">
              <span className="req-sheet-label">الهاتف</span>
              <span className="req-sheet-val" style={{ direction: 'ltr' }}>{req.client?.phone || '—'}</span>
            </div>
            <div className="req-sheet-row">
              <span className="req-sheet-label">الحلاق</span>
              <span className="req-sheet-val">{req.barber?.name || '—'}</span>
            </div>
            <div className="req-sheet-row">
              <span className="req-sheet-label">الخدمة</span>
              <span className="req-sheet-val">{formatApptServices(req) || '—'}</span>
            </div>
            <div className="req-sheet-row">
              <span className="req-sheet-label">الموعد</span>
              <span className="req-sheet-val">{dateStr}</span>
            </div>
            <div className="req-sheet-row">
              <span className="req-sheet-label">العربون</span>
              <span className="req-sheet-val" style={{ color: 'var(--gold)', fontWeight: 800 }}>{req.deposit_amount} ج.م</span>
            </div>
            {req.notes && (
              <div className="req-sheet-row">
                <span className="req-sheet-label">ملاحظات</span>
                <span className="req-sheet-val" style={{ fontStyle: 'italic', color: 'var(--text-soft)' }}>"{req.notes}"</span>
              </div>
            )}
          </div>

          {/* Receipt image */}
          <div className="req-receipt-block">
            <div className="req-receipt-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ImageIcon /> إيصال InstaPay</span>
              {receiptUrl && (
                <button
                  type="button"
                  onClick={() => setPreview169(true)}
                  style={{
                    background: 'var(--gold-dim)',
                    color: 'var(--gold)',
                    border: '1px solid var(--gold)',
                    borderRadius: 6,
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    padding: '2px 8px',
                    cursor: 'pointer'
                  }}
                >
                  معاينة 16:9
                </button>
              )}
            </div>
            {loadingImg ? (
              <div className="req-receipt-loading">
                <div className="app-spinner" style={{ width: 28, height: 28 }} />
              </div>
            ) : receiptUrl ? (
              <div
                style={{ position: 'relative', cursor: 'pointer' }}
                onClick={() => setPreview169(true)}
                title="اضغط للمعاينة 16:9 الشاملة"
              >
                <img src={receiptUrl} alt="إيصال" className="req-receipt-img" />
                <div
                  style={{
                    position: 'absolute',
                    bottom: 8,
                    right: 8,
                    background: 'rgba(0,0,0,0.7)',
                    padding: '4px 8px',
                    borderRadius: 6,
                    fontSize: '0.7rem',
                    color: '#fff',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4
                  }}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: 12, height: 12 }}>
                    <polyline points="15 3 21 3 21 9" />
                    <polyline points="9 21 3 21 3 15" />
                    <line x1="21" y1="3" x2="14" y2="10" />
                    <line x1="3" y1="21" x2="10" y2="14" />
                  </svg>
                  تكبير 16:9
                </div>
              </div>
            ) : (
              <div className="req-receipt-loading" style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                لا يوجد إيصال
              </div>
            )}
          </div>

          {/* Reschedule Request Banner */}
          {req.reschedule_pending && (
            <div
              className="reschedule-request-banner"
              style={{
                background: 'rgba(201,168,76,0.1)',
                border: '1px solid rgba(201,168,76,0.4)',
                borderRadius: 14,
                padding: '0.9rem 1rem',
                marginBottom: '1rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.6rem',
              }}
            >
              <span style={{ fontWeight: 800, fontSize: '0.92rem', color: 'var(--gold, #c9a84c)' }}>
                ⏰ {lang === 'ar' ? 'طلب إعادة جدولة' : 'Reschedule Request'}
              </span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.82rem', color: '#ddd' }}>
                <span>{lang === 'ar' ? 'من:' : 'From:'} <strong dir="ltr">{formatApptTimeDash(req.scheduled_at, lang)}</strong></span>
                <span>{lang === 'ar' ? 'إلى:' : 'To:'} <strong dir="ltr" style={{ color: 'var(--gold, #c9a84c)' }}>{formatApptTimeDash(req.rescheduled_at, lang)}</strong></span>
              </div>
              <div className="reschedule-actions" style={{ display: 'flex', gap: '0.6rem', marginTop: '0.25rem' }}>
                <button
                  className="req-btn reject"
                  style={{ flex: 1 }}
                  disabled={!!acting}
                  onClick={() => handleAct(() => onRescheduleAction?.(false), 'resched_reject')}
                >
                  {acting === 'resched_reject'
                    ? <span className="btn-spinner" style={{ width: 16, height: 16, borderTopColor: '#e74c3c' }} />
                    : (lang === 'ar' ? 'رفض' : 'Reject')}
                </button>
                <button
                  className="req-btn approve"
                  style={{ flex: 1 }}
                  disabled={!!acting}
                  onClick={() => handleAct(() => onRescheduleAction?.(true), 'resched_approve')}
                >
                  {acting === 'resched_approve'
                    ? <span className="btn-spinner" style={{ width: 16, height: 16, borderTopColor: '#000' }} />
                    : (lang === 'ar' ? 'قبول' : 'Approve')}
                </button>
              </div>
            </div>
          )}

          {/* Actions (only for pending new booking requests) */}
          {req.status === 'pending' && (
          <div className="req-sheet-actions">
            <button
              className="req-btn reject"
              onClick={() => handleAct(onReject, 'reject')}
              disabled={!!acting}
            >
              {acting === 'reject'
                ? <span className="btn-spinner" style={{ width: 16, height: 16, borderTopColor: '#e74c3c' }} />
                : 'رفض'}
            </button>
            <button
              className="req-btn approve"
              onClick={() => handleAct(onApprove, 'approve')}
              disabled={!!acting}
            >
              {acting === 'approve'
                ? <span className="btn-spinner" style={{ width: 16, height: 16, borderTopColor: '#000' }} />
                : 'قبول'}
            </button>
          </div>
          )}
        </div>
      </div>

      {/* 16:9 Fullscreen/Modal Preview for Screenshot */}
      {preview169 && receiptUrl && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.94)',
            zIndex: 2000,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            backdropFilter: 'blur(8px)',
          }}
          onClick={() => setPreview169(false)}
        >
          {/* Close Button */}
          <button
            onClick={(e) => {
              e.stopPropagation()
              setPreview169(false)
            }}
            style={{
              position: 'absolute',
              top: '1.2rem',
              right: '1.2rem',
              background: 'rgba(255, 255, 255, 0.15)',
              border: '1px solid rgba(255, 255, 255, 0.25)',
              color: '#fff',
              borderRadius: '50%',
              width: '38px',
              height: '38px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              fontSize: '1.2rem',
              zIndex: 2010,
            }}
          >
            ✕
          </button>

          {/* 16:9 Container Box */}
          <div
            style={{
              width: '100%',
              maxWidth: '850px',
              aspectRatio: '16 / 9',
              background: '#0a0a0a',
              borderRadius: '16px',
              overflow: 'hidden',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: '1px solid rgba(201, 168, 76, 0.35)',
              boxShadow: '0 12px 40px rgba(0,0,0,0.85)',
              position: 'relative'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={receiptUrl}
              alt="معاينة إيصال 16:9"
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                display: 'block'
              }}
            />
            <div
              style={{
                position: 'absolute',
                bottom: 10,
                left: 12,
                background: 'rgba(0,0,0,0.7)',
                padding: '4px 10px',
                borderRadius: 6,
                fontSize: '0.75rem',
                color: 'var(--gold)',
                fontWeight: 600
              }}
            >
              معاينة لقطة الشاشة (16:9) · إيصال الحجز
            </div>
          </div>
        </div>
      )}
    </>
  )
}

/* ── Inline Request Card (Design 3 — compact, direct approve/reject) ── */
function InlineRequestCard({ req, onApprove, onReject, onViewDetail }) {
  const [acting, setActing] = useState(null)
  const date = new Date(req.scheduled_at)
  const timeStr = `${date.getHours()}:${String(date.getMinutes()).padStart(2,'0')}`
  const isToday = new Date().toDateString() === date.toDateString()
  const isTomorrow = (() => { const t=new Date(); t.setDate(t.getDate()+1); return t.toDateString()===date.toDateString() })()
  const dayLabel = isToday ? 'اليوم' : isTomorrow ? 'غداً' : `${date.getDate()}/${date.getMonth()+1}`

  async function act(fn, label) {
    setActing(label); await fn(); setActing(null)
  }

  return (
    <div className="irc-card" onClick={onViewDetail} style={{ position: 'relative' }}>
      {req.reschedule_pending && (
        <span
          style={{
            position: 'absolute',
            top: 8,
            right: 8,
            width: 8,
            height: 8,
            borderRadius: '50%',
            background: '#ef4444',
            boxShadow: '0 0 6px rgba(239, 68, 68, 0.85)',
          }}
        />
      )}
      {/* Left: big time */}
      <div className="irc-time-block">
        <span className="irc-time">{timeStr}</span>
        <span className="irc-day">{dayLabel} · {req.deposit_amount} ج</span>
      </div>

      {/* Right: client + service info + actions */}
      <div className="irc-right">
        <div className="irc-info">
          <span className="irc-client">{req.client?.name || 'عميل'}</span>
          <span className="irc-detail">
            {formatApptServices(req) || ''}
            {req.barber?.name ? ` · ${req.barber.name}` : ''}
          </span>
        </div>
        <div className="irc-btns" onClick={e => e.stopPropagation()}>
          {req.status === 'pending' ? (
            <>
              <button className="irc-btn reject" disabled={!!acting}
                onClick={() => act(onReject, 'reject')}>
                {acting === 'reject' ? <span className="btn-spinner" style={{width:14,height:14,borderTopColor:'#e74c3c'}} /> : 'رفض'}
              </button>
              <button className="irc-btn approve" disabled={!!acting}
                onClick={() => act(onApprove, 'approve')}>
                {acting === 'approve' ? <span className="btn-spinner" style={{width:14,height:14,borderTopColor:'#000'}} /> : 'قبول'}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onViewDetail}
              title="عرض طلب إعادة الجدولة"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontSize: '0.74rem',
                fontWeight: 700,
                color: 'var(--gold, #c9a84c)',
                padding: '0.35rem 0.7rem',
                borderRadius: 999,
                background: 'rgba(201,168,76,0.14)',
                border: '1px solid rgba(201,168,76,0.38)',
                cursor: 'pointer',
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: 14, height: 14 }}>
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              <span>عرض</span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

/* ── Reservation card (full detail sheet — kept for tap-to-view) ── */
function ReservationCard({ req, onApprove, onReject }) {
  const [open, setOpen]           = useState(false)
  const [acting, setActing]       = useState(null)   // 'approve' | 'reject'
  const [receiptUrl, setReceiptUrl] = useState(null)
  const [loadingImg, setLoadingImg] = useState(false)
  const [copied, setCopied]       = useState(false)
  const [preview169, setPreview169] = useState(false)
  const ADMIN_PHONE = '01288894721'

  const date    = new Date(req.scheduled_at)
  const dateStr = `${DAYS_AR[date.getDay()]} ${date.getDate()} ${MONTHS_AR[date.getMonth()]} - ${date.getHours()}:${String(date.getMinutes()).padStart(2,'0')}`

  async function openSheet() {
    setOpen(true)
    if (req.instapay_image_url && !receiptUrl) {
      setLoadingImg(true)
      const { data } = await supabase.storage
        .from('instapay-receipts')
        .createSignedUrl(req.instapay_image_url, 300)
      if (data?.signedUrl) setReceiptUrl(data.signedUrl)
      setLoadingImg(false)
    }
  }

  async function act(fn, label) {
    setActing(label)
    await fn()
    setActing(null)
    setOpen(false)
  }

  function copyPhone() {
    navigator.clipboard.writeText(ADMIN_PHONE)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <>
      {/* Summary row — tap to open */}
      <div className="req-card" onClick={openSheet} style={{ cursor: 'pointer' }}>
        <div className="req-top">
          <div className="req-client-info">
            <span className="req-name">{req.client?.name || 'عميل'}</span>
            <span className="req-phone">{req.client?.phone}</span>
          </div>
          <span className="req-badge">معلق</span>
        </div>
        <div className="req-details">
          <span className="req-detail-row"><CalendarIconSm /> {dateStr}</span>
          {formatApptServices(req) && <span className="req-detail-row"><ScissorsSm /> {formatApptServices(req)}</span>}
          {req.barber?.name    && <span className="req-detail-row"><ScissorsSm /> مع {req.barber.name}</span>}
          {req.deposit_amount  && <span className="req-detail-row"><MoneyIcon /> إيداع: {req.deposit_amount} ج.م</span>}
        </div>
        <div className="req-tap-hint">اضغط للمراجعة ←</div>
      </div>

      {/* Bottom sheet — full details + receipt + actions */}
      {open && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setOpen(false)}>
          <div className="modal-sheet req-sheet">
            <div className="sheet-handle" />
            <div className="sheet-title">مراجعة طلب الحجز</div>

            {/* Client info */}
            <div className="req-sheet-section">
              <div className="req-sheet-row">
                <span className="req-sheet-label">العميل</span>
                <span className="req-sheet-val">{req.client?.name || '—'}</span>
              </div>
              <div className="req-sheet-row">
                <span className="req-sheet-label">الهاتف</span>
                <span className="req-sheet-val" style={{ direction: 'ltr' }}>{req.client?.phone || '—'}</span>
              </div>
              <div className="req-sheet-row">
                <span className="req-sheet-label">الحلاق</span>
                <span className="req-sheet-val">{req.barber?.name || '—'}</span>
              </div>
              <div className="req-sheet-row">
                <span className="req-sheet-label">الخدمة</span>
                <span className="req-sheet-val">{formatApptServices(req) || '—'}</span>
              </div>
              <div className="req-sheet-row">
                <span className="req-sheet-label">الموعد</span>
                <span className="req-sheet-val">{dateStr}</span>
              </div>
              <div className="req-sheet-row">
                <span className="req-sheet-label">العربون</span>
                <span className="req-sheet-val" style={{ color: 'var(--gold)', fontWeight: 800 }}>{req.deposit_amount} ج.م</span>
              </div>
              {req.notes && (
                <div className="req-sheet-row">
                  <span className="req-sheet-label">ملاحظات</span>
                  <span className="req-sheet-val" style={{ fontStyle: 'italic', color: 'var(--text-soft)' }}>"{req.notes}"</span>
                </div>
              )}
            </div>

            {/* Receipt image */}
            <div className="req-receipt-block">
              <div className="req-receipt-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ImageIcon /> إيصال InstaPay</span>
                {receiptUrl && (
                  <button
                    type="button"
                    onClick={() => setPreview169(true)}
                    style={{
                      background: 'var(--gold-dim)',
                      color: 'var(--gold)',
                      border: '1px solid var(--gold)',
                      borderRadius: 6,
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      padding: '2px 8px',
                      cursor: 'pointer'
                    }}
                  >
                    معاينة 16:9
                  </button>
                )}
              </div>
              {loadingImg ? (
                <div className="req-receipt-loading">
                  <div className="app-spinner" style={{ width: 28, height: 28 }} />
                </div>
              ) : receiptUrl ? (
                <div
                  style={{ position: 'relative', cursor: 'pointer' }}
                  onClick={() => setPreview169(true)}
                  title="اضغط للمعاينة 16:9 الشاملة"
                >
                  <img src={receiptUrl} alt="إيصال" className="req-receipt-img" />
                  <div
                    style={{
                      position: 'absolute',
                      bottom: 8,
                      right: 8,
                      background: 'rgba(0,0,0,0.7)',
                      padding: '4px 8px',
                      borderRadius: 6,
                      fontSize: '0.7rem',
                      color: '#fff',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4
                    }}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: 12, height: 12 }}>
                      <polyline points="15 3 21 3 21 9" />
                      <polyline points="9 21 3 21 3 15" />
                      <line x1="21" y1="3" x2="14" y2="10" />
                      <line x1="3" y1="21" x2="10" y2="14" />
                    </svg>
                    تكبير 16:9
                  </div>
                </div>
              ) : (
                <div className="req-receipt-loading" style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                  لا يوجد إيصال
                </div>
              )}
            </div>

            {/* 16:9 Fullscreen/Modal Preview for Screenshot */}
            {preview169 && receiptUrl && (
              <div
                style={{
                  position: 'fixed',
                  inset: 0,
                  backgroundColor: 'rgba(0, 0, 0, 0.94)',
                  zIndex: 2000,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '1rem',
                  backdropFilter: 'blur(8px)',
                }}
                onClick={() => setPreview169(false)}
              >
                {/* Close Button */}
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    setPreview169(false)
                  }}
                  style={{
                    position: 'absolute',
                    top: '1.2rem',
                    right: '1.2rem',
                    background: 'rgba(255, 255, 255, 0.15)',
                    border: '1px solid rgba(255, 255, 255, 0.25)',
                    color: '#fff',
                    borderRadius: '50%',
                    width: '38px',
                    height: '38px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    fontSize: '1.2rem',
                    zIndex: 2010,
                  }}
                >
                  ✕
                </button>

                {/* 16:9 Container Box */}
                <div
                  style={{
                    width: '100%',
                    maxWidth: '850px',
                    aspectRatio: '16 / 9',
                    background: '#0a0a0a',
                    borderRadius: '16px',
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: '1px solid rgba(201, 168, 76, 0.35)',
                    boxShadow: '0 12px 40px rgba(0,0,0,0.85)',
                    position: 'relative'
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <img
                    src={receiptUrl}
                    alt="معاينة إيصال 16:9"
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'contain',
                      display: 'block'
                    }}
                  />
                  <div
                    style={{
                      position: 'absolute',
                      bottom: 10,
                      left: 12,
                      background: 'rgba(0,0,0,0.7)',
                      padding: '4px 10px',
                      borderRadius: 6,
                      fontSize: '0.75rem',
                      color: 'var(--gold)',
                      fontWeight: 600
                    }}
                  >
                    معاينة لقطة الشاشة (16:9) · إيصال الحجز
                  </div>
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="req-sheet-actions">
              <button
                className="req-btn reject"
                onClick={() => act(onReject, 'reject')}
                disabled={!!acting}
              >
                {acting === 'reject'
                  ? <span className="btn-spinner" style={{ width: 16, height: 16, borderTopColor: '#e74c3c' }} />
                  : 'رفض'}
              </button>
              <button
                className="req-btn approve"
                onClick={() => act(onApprove, 'approve')}
                disabled={!!acting}
              >
                {acting === 'approve'
                  ? <span className="btn-spinner" style={{ width: 16, height: 16, borderTopColor: '#000' }} />
                  : 'قبول'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

/* ── Helpers ── */
function getGreeting() {
  const h = new Date().getHours()
  if (h < 12) return 'صباح الخير'
  if (h < 17) return 'مساء الخير'
  return 'مساء النور'
}
function greetEmoji() {
  return null
}

/* ── Icons ── */
function ScissorsIconSm() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: 14, height: 14 }}>
      <circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/>
    </svg>
  )
}
function ClockIcon()     { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{width:16,height:16}}><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> }
function CheckCircleIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{width:32,height:32,opacity:0.25}}><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg> }
function ImageIcon()     { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{width:14,height:14}}><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg> }
function CloseIcon()     { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg> }
function CalendarIconSm() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{width:13,height:13,flexShrink:0}}><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg> }
function ScissorsSm()    { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{width:13,height:13,flexShrink:0}}><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg> }
function MoneyIcon()     { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{width:13,height:13,flexShrink:0}}><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg> }
function ScissorsIconLg() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{width:48,height:48,opacity:0.2}}><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg> }
