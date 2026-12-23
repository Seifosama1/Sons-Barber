import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { serviceSelect, serviceInsert, serviceUpdate } from '../lib/serviceDb'
import { bookingApprovedText, bookingRejectedText } from '../lib/notifText'
import { notifyRescheduleAction } from '../lib/usePushNotifications'
import { useRealtime } from '../lib/useRealtime'
import { useLang } from '../context/LanguageContext'
import { useConfirm } from '../context/ConfirmContext'
import { getClientDisplayName } from '../admin/ClientsTab'
import { formatApptServices, getApptTotalPrice } from '../lib/bookingDisplay'
import { isShopCurrentlyOpen } from '../lib/shopHours'
import { BarberScheduleSkeleton } from '../components/ClientSkeletons'

function formatApptTimeBarber(iso, lang = 'ar') {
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

export default function BarberScheduleTab({ user }) {
  const { t, lang } = useLang()
  const { askConfirm } = useConfirm()
  const isAdminBarber = Boolean(user?.is_admin_barber)
  const DAYS_AR = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']
  const [days] = useState(() =>
    Array.from({ length: 15 }, (_, i) => {
      const d = new Date()
      d.setDate(d.getDate() + i)
      return d
    })
  )
  const [selDay, setSelDay] = useState(days[0])
  const [appts, setAppts] = useState([])
  const [daysWithAppts, setDaysWithAppts] = useState(new Set())
  const [shopHours, setShopHours] = useState({ open: '09:00', close: '22:00', isOpen: true })
  const [loading, setLoading] = useState(true)
  const [selectedAppt, setSelectedAppt] = useState(null)
  const [editingAppt, setEditingAppt] = useState(null)
  const [editTime, setEditTime] = useState('')
  const [editStatus, setEditStatus] = useState('confirmed')
  const [showAddModal, setShowAddModal] = useState(false)
  const [addClientId, setAddClientId] = useState('')
  const [addServiceId, setAddServiceId] = useState('')
  const [addTime, setAddTime] = useState('12:00')
  const [clientsList, setClientsList] = useState([])
  const [servicesList, setServicesList] = useState([])
  const [saving, setSaving] = useState(false)
  const [viewingPendingAppt, setViewingPendingAppt] = useState(null)
  const [pendingReceiptUrl, setPendingReceiptUrl] = useState(null)
  const [loadingPendingReceipt, setLoadingPendingReceipt] = useState(false)
  const [pendingActing, setPendingActing] = useState(null)
  const [reschedActing, setReschedActing] = useState(null)
  const [daysOff, setDaysOff] = useState([])
  const [togglingDayOff, setTogglingDayOff] = useState(false)

  useEffect(() => {
    fetchShopSettings()
    fetchWeekApptsOverview()
  }, [user?.id])

  useEffect(() => {
    if (user?.id) fetchAppts()
  }, [user?.id, selDay])

  useRealtime('appointments', {}, () => {
    fetchWeekApptsOverview()
    fetchAppts()
  })

  useEffect(() => {
    if (!user?.id) return
    supabase.from('profiles').select('days_off').eq('id', user.id).single().then(({ data }) => {
      if (Array.isArray(data?.days_off)) setDaysOff(data.days_off)
    })
  }, [user?.id])

  async function toggleDayOff(dateKey) {
    if (!user?.id || togglingDayOff) return
    setTogglingDayOff(true)
    const next = daysOff.includes(dateKey)
      ? daysOff.filter(d => d !== dateKey)
      : [...daysOff, dateKey]
    setDaysOff(next)
    await serviceUpdate('profiles', { days_off: next }, 'id', user.id)
    setTogglingDayOff(false)
  }

  async function fetchWeekApptsOverview() {
    if (!user?.id) return
    const start = new Date(days[0])
    start.setHours(0, 0, 0, 0)
    const end = new Date(days[days.length - 1])
    end.setHours(23, 59, 59, 999)

    const { data } = await serviceSelect(
      `appointments?select=scheduled_at,status&barber_id=eq.${user.id}&status=in.(confirmed,pending)&scheduled_at=gte.${start.toISOString()}&scheduled_at=lte.${end.toISOString()}`
    )

    if (data) {
      const set = new Set()
      data.forEach(a => {
        if (a.scheduled_at) {
          const dayStr = new Date(a.scheduled_at).toDateString()
          set.add(dayStr)
        }
      })
      setDaysWithAppts(set)
    }
  }

  async function fetchShopSettings() {
    const { data } = await supabase.from('shop_settings').select('*').eq('id', 1).single()
    if (data) {
      setShopHours({
        open: data.open_time?.slice(0, 5) || '09:00',
        close: data.close_time?.slice(0, 5) || '22:00',
        isOpen: isShopCurrentlyOpen(data),
      })
    }
  }

  async function fetchAppts() {
    setLoading(true)
    const start = new Date(selDay)
    start.setHours(0, 0, 0, 0)
    const end = new Date(selDay)
    end.setHours(23, 59, 59, 999)

    const { data } = await serviceSelect(
      `appointments?select=id,client_id,scheduled_at,rescheduled_at,reschedule_pending,rescheduled_by,status,instapay_image_url,client:client_id(id,name,phone,avatar_url),services(name,price)&barber_id=eq.${user.id}&status=in.(confirmed,pending)&scheduled_at=gte.${start.toISOString()}&scheduled_at=lte.${end.toISOString()}&order=scheduled_at.asc`
    )

    const sorted = (data || []).slice().sort((a, b) => {
      const rank = (x) => (x.reschedule_pending ? 1 : x.status === 'pending' ? 2 : 0)
      const rDiff = rank(a) - rank(b)
      if (rDiff !== 0) return rDiff
      return new Date(a.scheduled_at) - new Date(b.scheduled_at)
    })
    setAppts(sorted)
    setLoading(false)
  }

  async function handleRescheduleAction(appt, approved) {
    if (!appt?.id) return
    setReschedActing(approved ? 'approve' : 'reject')

    const update = approved
      ? { scheduled_at: appt.rescheduled_at, rescheduled_at: null, reschedule_pending: false, rescheduled_by: null }
      : { rescheduled_at: null, reschedule_pending: false, rescheduled_by: null }

    await supabase.from('appointments').update(update).eq('id', appt.id)

    const targetClientId = appt.client_id || appt.client?.id
    let clientLang = 'ar'
    if (targetClientId) {
      const { data: profRows } = await serviceSelect(`profiles?select=lang&id=eq.${targetClientId}&limit=1`)
      clientLang = profRows?.[0]?.lang || 'ar'
    }

    await notifyRescheduleAction({
      approved,
      clientId:      targetClientId,
      newTime:       formatApptTimeBarber(appt.rescheduled_at, clientLang),
      originalTime:  formatApptTimeBarber(appt.scheduled_at, clientLang),
      appointmentId: appt.id,
      clientLang,
    })

    setReschedActing(null)
    setSelectedAppt(null)
    fetchWeekApptsOverview()
    fetchAppts()
  }

  function format12Hour(hhmm) {
    if (!hhmm) return ''
    const [hStr, mStr = '00'] = hhmm.split(':')
    const h24 = parseInt(hStr, 10)
    if (Number.isNaN(h24)) return hhmm
    const period = h24 >= 12 ? 'PM' : 'AM'
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12
    return `${h12}:${mStr.slice(0, 2)} ${period}`
  }

  function formatTime(iso) {
    if (!iso) return ''
    const d = new Date(iso)
    const h24 = d.getHours()
    const m = String(d.getMinutes()).padStart(2, '0')
    const period = h24 >= 12 ? 'PM' : 'AM'
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12
    return `${h12}:${m} ${period}`
  }

  if (loading) return <BarberScheduleSkeleton />

  return (
    <div className="bs-container">
      {/* Header */}
      <div className="bs-header">
        <h1 className="bs-title">{t('barberScheduleTitle')}</h1>
        {!isAdminBarber && <span className="bs-readonly-pill">{t('barberReadOnly')}</span>}
      </div>

      {/* Shop Hours Card */}
      <div className="bs-shop-card">
        <div className="bs-shop-status">
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: shopHours.isOpen ? '#2ecc71' : '#e74c3c', display: 'inline-block' }} />
          <span style={{ color: shopHours.isOpen ? '#2ecc71' : '#e74c3c' }}>{shopHours.isOpen ? t('barberShopOpenStatus') : t('shopClosed')}</span>
        </div>
        <div className="bs-shop-hours">
          {format12Hour(shopHours.open)} ~ {format12Hour(shopHours.close)}
        </div>
      </div>

      {/* Horizontal Week Strip */}
      <div className="bs-week-strip">
        {days.map((d, i) => {
          const isSel = d.toDateString() === selDay.toDateString()
          const hasAppt = daysWithAppts.has(d.toDateString())
          const DAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
          const dayName = t('lang') === 'en' || document.documentElement.lang === 'en' ? DAYS_EN[d.getDay()] : DAYS_AR[d.getDay()]
          return (
            <button
              key={i}
              className={`bs-day-pill ${isSel ? 'active' : ''}`}
              onClick={() => setSelDay(d)}
              style={{
                position: 'relative',
                ...(daysOff.includes(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)
                  ? { opacity: 0.4, background: '#161616', borderColor: '#222', color: '#777' }
                  : {}),
              }}
            >
              <span className="bs-day-name">{dayName}</span>
              <span className="bs-day-num">{d.getDate()}</span>
              {hasAppt && (
                <span
                  style={{
                    position: 'absolute',
                    top: 6,
                    left: 6,
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    background: '#ef4444',
                    boxShadow: '0 0 6px rgba(239, 68, 68, 0.8)',
                  }}
                  title="يوجد حجوزات"
                />
              )}
            </button>
          )
        })}
      </div>

      {/* Day Off toggle for selected date */}
      {(() => {
        const selKey = `${selDay.getFullYear()}-${String(selDay.getMonth() + 1).padStart(2, '0')}-${String(selDay.getDate()).padStart(2, '0')}`
        const isOff = daysOff.includes(selKey)
        return (
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '0.75rem' }}>
            <button
              type="button"
              disabled={togglingDayOff}
              onClick={() => toggleDayOff(selKey)}
              style={{
                padding: '0.45rem 0.9rem',
                borderRadius: 10,
                background: isOff ? 'rgba(239,68,68,0.14)' : '#1a1a1a',
                border: isOff ? '1px solid rgba(239,68,68,0.4)' : '1px solid #2e2e2e',
                color: isOff ? '#ef4444' : '#ccc',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: togglingDayOff ? 'not-allowed' : 'pointer',
                fontFamily: 'inherit',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              {togglingDayOff ? (
                <span className="btn-spinner" style={{ width: 14, height: 14 }} />
              ) : isOff ? (
                <span>{lang === 'ar' ? 'إلغاء الإجازة' : 'Cancel Day Off'}</span>
              ) : (
                <span>{lang === 'ar' ? 'تحديد يوم إجازة' : 'Select Day Off'}</span>
              )}
            </button>
          </div>
        )
      })()}

      {/* Bookings Section */}
      <div className="bs-section-title">{t('barberTodayAppts')}</div>

      {loading ? (
        <div className="empty-state" style={{ padding: '2rem 0' }}>
          <div className="app-spinner" style={{ width: 28, height: 28 }} />
        </div>
      ) : appts.length === 0 ? (
        <div className="empty-state" style={{ padding: '2rem 0', color: '#666', textAlign: 'center' }}>
          <p>{t('barberNoApptsDay')}</p>
        </div>
      ) : (
        <div className="bs-appts-list">
          {appts.map((a, idx) => (
            <div
              key={a.id}
              className={`bs-appt-card ${idx === 0 ? 'active-slot' : ''}`}
              onClick={() => { if (a.reschedule_pending) setSelectedAppt(a) }}
              style={{ cursor: a.reschedule_pending ? 'pointer' : 'default' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flex: 1, minWidth: 0 }}>
                {/* Client Avatar */}
                <div
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: '50%',
                    background: 'linear-gradient(135deg, var(--gold, #c9a84c), #8b6914)',
                    color: '#000',
                    fontWeight: 800,
                    fontSize: '1.05rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                    flexShrink: 0,
                    border: '1px solid rgba(201, 168, 76, 0.4)',
                  }}
                >
                  {a.client?.avatar_url ? (
                    <img
                      src={a.client.avatar_url}
                      alt={a.client.name}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    a.client?.name?.[0]?.toUpperCase() || 'ع'
                  )}
                </div>

                {/* Client Details */}
                <div className="bs-appt-info" style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span className="bs-appt-name">{getClientDisplayName(user?.id, a.client_id, a.client?.name || 'عميل')}</span>
                    <span
                      style={{
                        fontSize: '0.64rem',
                        padding: '2px 7px',
                        borderRadius: '20px',
                        background: a.status === 'confirmed' ? 'rgba(46, 204, 113, 0.15)' : 'rgba(201, 168, 76, 0.15)',
                        color: a.status === 'confirmed' ? '#2ecc71' : 'var(--gold, #c9a84c)',
                        fontWeight: 700,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {a.status === 'confirmed' ? t('statusConfirmed') : t('statusPending')}
                    </span>
                    {a.reschedule_pending && (
                      <span
                        title={lang === 'ar' ? 'طلب إعادة جدولة' : 'Reschedule Request'}
                        style={{
                          fontSize: '0.64rem',
                          padding: '2px 7px',
                          borderRadius: '20px',
                          background: 'rgba(249, 115, 22, 0.18)',
                          border: '1px solid rgba(249, 115, 22, 0.45)',
                          color: '#fb923c',
                          fontWeight: 700,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {lang === 'ar' ? 'إعادة جدولة' : 'Reschedule'}
                      </span>
                    )}
                  </div>

                  {a.client?.phone && (
                    <div style={{ fontSize: '0.74rem', color: '#aaa', direction: 'ltr', textAlign: lang === 'ar' ? 'right' : 'left', whiteSpace: 'nowrap' }}>
                      {a.client.phone}
                    </div>
                  )}

                  <span className="bs-appt-service">{formatApptServices(a) || (t('service') || 'حلاقة')}</span>
                </div>
              </div>

              {/* Appointment Time + Admin Barber Actions */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0 }}>
                <div className="bs-appt-time" style={{ paddingLeft: '0.5rem' }}>
                  {formatTime(a.scheduled_at)}
                </div>
                {isAdminBarber && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }} onClick={(e) => e.stopPropagation()}>
                    {(a.status === 'pending' || a.reschedule_pending) ? (
                      <button
                        type="button"
                        title={a.reschedule_pending ? 'View Reschedule Request' : 'View Booking Request'}
                        onClick={() => {
                          if (a.reschedule_pending) {
                            setSelectedAppt(a)
                            return
                          }
                          setViewingPendingAppt(a)
                          setPendingReceiptUrl(null)
                          if (a.instapay_image_url) {
                            if (a.instapay_image_url.startsWith('http')) {
                              setPendingReceiptUrl(a.instapay_image_url)
                            } else {
                              const cleanPath = a.instapay_image_url.replace(/^\/+/, '')
                              setLoadingPendingReceipt(true)
                              supabase.storage
                                .from('instapay-receipts')
                                .createSignedUrl(cleanPath, 600)
                                .then(({ data, error }) => {
                                  if (error) console.warn('Receipt sign error:', error.message)
                                  if (data?.signedUrl) setPendingReceiptUrl(data.signedUrl)
                                  setLoadingPendingReceipt(false)
                                })
                                .catch(() => setLoadingPendingReceipt(false))
                            }
                          }
                        }}
                        style={{
                          width: 34, height: 34, borderRadius: 10,
                          background: '#1e1e1e', border: '1px solid rgba(201,168,76,0.45)',
                          color: '#c9a84c', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer'
                        }}
                      >
                        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          title="Edit"
                          onClick={() => {
                            const d = new Date(a.scheduled_at)
                            const hh = String(d.getHours()).padStart(2, '0')
                            const mm = String(d.getMinutes()).padStart(2, '0')
                            setEditTime(`${hh}:${mm}`)
                            setEditStatus(a.status || 'confirmed')
                            setEditingAppt(a)
                          }}
                          style={{
                            width: 34, height: 34, borderRadius: 10,
                            background: '#1e1e1e', border: '1px solid #333',
                            color: '#c9a84c', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer'
                          }}
                        >
                          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M12 20h9" />
                            <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          title="Delete"
                          onClick={async () => {
                            const ok = await askConfirm({
                              title: 'Delete Booking',
                              message: `Are you sure you want to delete this booking for "${a.client?.name || 'Client'}"?`,
                              confirmText: 'Delete',
                              cancelText: 'Cancel',
                              type: 'danger',
                            })
                            if (!ok) return
                            await supabase.from('appointments').delete().eq('id', a.id)
                            fetchAppts()
                            fetchWeekApptsOverview()
                          }}
                          style={{
                            width: 34, height: 34, borderRadius: 10,
                            background: '#1e1e1e', border: '1px solid #333',
                            color: '#ef4444', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer'
                          }}
                        >
                          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="3 6 5 6 21 6" />
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                          </svg>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="bs-footer-note">
        {t('barberAdminOnlySchedule')}
      </div>

      {/* Reschedule Request Bottom Sheet */}
      {selectedAppt && selectedAppt.reschedule_pending && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.65)', zIndex: 1300, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}
          onClick={() => !reschedActing && setSelectedAppt(null)}
        >
          <div
            style={{ background: '#0f0f0f', borderRadius: '24px 24px 0 0', padding: '1.25rem 1.25rem 2rem', borderTop: '1px solid #2a2a2a' }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ width: 36, height: 4, background: '#2a2a2a', borderRadius: 2, margin: '0 auto 1.15rem' }} />
            <div style={{ fontWeight: 800, fontSize: '1.05rem', marginBottom: '0.85rem', color: '#fb923c' }}>
              ⏰ {lang === 'ar' ? 'طلب إعادة جدولة' : 'Reschedule Request'}
            </div>
            <div style={{ background: '#161616', border: '1px solid #2a2a2a', borderRadius: 14, padding: '0.9rem 1rem', marginBottom: '1rem', display: 'flex', flexDirection: 'column', gap: '0.45rem', fontSize: '0.86rem' }}>
              <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>{getClientDisplayName(user?.id, selectedAppt.client_id, selectedAppt.client?.name || (lang === 'ar' ? 'عميل' : 'Client'))}</div>
              {formatApptServices(selectedAppt) && <div style={{ color: '#aaa', fontSize: '0.8rem' }}>{formatApptServices(selectedAppt)}</div>}
              <div style={{ marginTop: 4 }}>{lang === 'ar' ? 'من:' : 'From:'} <strong dir="ltr">{formatApptTimeBarber(selectedAppt.scheduled_at, lang)}</strong></div>
              <div>{lang === 'ar' ? 'إلى:' : 'To:'} <strong dir="ltr" style={{ color: 'var(--gold, #c9a84c)' }}>{formatApptTimeBarber(selectedAppt.rescheduled_at, lang)}</strong></div>
            </div>
            <div style={{ display: 'flex', gap: '0.75rem' }}>
              <button
                disabled={!!reschedActing}
                onClick={() => handleRescheduleAction(selectedAppt, false)}
                style={{ flex: 1, padding: '0.85rem', borderRadius: 14, background: 'rgba(231,76,60,0.14)', border: '1px solid rgba(231,76,60,0.4)', color: '#e74c3c', fontWeight: 800, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                {reschedActing === 'reject'
                  ? <span className="btn-spinner" style={{ width: 16, height: 16, borderTopColor: '#e74c3c' }} />
                  : (lang === 'ar' ? 'رفض' : 'Reject')}
              </button>
              <button
                disabled={!!reschedActing}
                onClick={() => handleRescheduleAction(selectedAppt, true)}
                style={{ flex: 1, padding: '0.85rem', borderRadius: 14, background: 'linear-gradient(135deg, var(--gold, #c9a84c), #e2c775)', border: 'none', color: '#000', fontWeight: 800, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                {reschedActing === 'approve'
                  ? <span className="btn-spinner" style={{ width: 16, height: 16, borderTopColor: '#000' }} />
                  : (lang === 'ar' ? 'قبول' : 'Approve')}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Admin Barber: Floating + Button */}
      {isAdminBarber && (
        <button
          type="button"
          title="Add Booking"
          onClick={async () => {
            setShowAddModal(true)
            if (clientsList.length === 0) {
              const { data: cData } = await supabase.from('profiles').select('id, name, phone').eq('role', 'client').order('name')
              if (cData) setClientsList(cData)
            }
            if (servicesList.length === 0) {
              const { data: sData } = await supabase.from('services').select('id, name, price').eq('is_active', true).order('name')
              if (sData) setServicesList(sData)
            }
          }}
          style={{
            position: 'fixed',
            bottom: '5.5rem',
            left: '1.25rem',
            width: 54,
            height: 54,
            borderRadius: '50%',
            background: 'linear-gradient(135deg, #c9a84c, #e2c775)',
            color: '#000',
            border: 'none',
            boxShadow: '0 6px 20px rgba(201, 168, 76, 0.4)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '1.75rem',
            fontWeight: 700,
            cursor: 'pointer',
            zIndex: 50,
          }}
        >
          +
        </button>
      )}

      {/* Admin Barber: Edit Booking Modal */}
      {editingAppt && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
          onClick={() => !saving && setEditingAppt(null)}
        >
          <div
            style={{ background: '#161616', border: '1px solid #2a2a2a', borderRadius: 20, padding: '1.5rem', width: '100%', maxWidth: 360 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ margin: '0 0 1rem', color: '#fff', fontSize: '1.1rem' }}>Edit Booking — {editingAppt.client?.name || 'Client'}</h3>
            <label style={{ display: 'block', color: '#aaa', fontSize: '0.82rem', marginBottom: 4 }}>Time</label>
            <input
              type="time"
              value={editTime}
              onChange={(e) => setEditTime(e.target.value)}
              style={{ width: '100%', padding: '0.65rem', borderRadius: 10, background: '#111', border: '1px solid #333', color: '#fff', marginBottom: '0.9rem' }}
            />
            <label style={{ display: 'block', color: '#aaa', fontSize: '0.82rem', marginBottom: 4 }}>Status</label>
            <select
              value={editStatus}
              onChange={(e) => setEditStatus(e.target.value)}
              style={{ width: '100%', padding: '0.65rem', borderRadius: 10, background: '#111', border: '1px solid #333', color: '#fff', marginBottom: '1.2rem' }}
            >
              <option value="confirmed">Confirmed</option>
              <option value="pending">Pending</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <div style={{ display: 'flex', gap: '0.6rem' }}>
              <button
                type="button"
                disabled={saving}
                onClick={() => setEditingAppt(null)}
                style={{ flex: 1, padding: '0.75rem', borderRadius: 12, background: '#222', border: '1px solid #333', color: '#ccc', fontWeight: 700, cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true)
                  const base = new Date(editingAppt.scheduled_at)
                  const [hh, mm] = editTime.split(':').map(Number)
                  base.setHours(hh, mm, 0, 0)
                  await supabase.from('appointments').update({ scheduled_at: base.toISOString(), status: editStatus }).eq('id', editingAppt.id)
                  setSaving(false)
                  setEditingAppt(null)
                  fetchAppts()
                  fetchWeekApptsOverview()
                }}
                style={{ flex: 1, padding: '0.75rem', borderRadius: 12, background: '#c9a84c', border: 'none', color: '#000', fontWeight: 800, cursor: 'pointer' }}
              >
                {saving ? <span className="btn-spinner" style={{ width: 16, height: 16 }} /> : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Barber: Add Booking Modal */}
      {showAddModal && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
          onClick={() => !saving && setShowAddModal(false)}
        >
          <div
            style={{ background: '#161616', border: '1px solid #2a2a2a', borderRadius: 20, padding: '1.5rem', width: '100%', maxWidth: 360 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ margin: '0 0 1rem', color: '#fff', fontSize: '1.1rem' }}>Add Booking</h3>
            <label style={{ display: 'block', color: '#aaa', fontSize: '0.82rem', marginBottom: 4 }}>Client</label>
            <select
              value={addClientId}
              onChange={(e) => setAddClientId(e.target.value)}
              style={{ width: '100%', padding: '0.65rem', borderRadius: 10, background: '#111', border: '1px solid #333', color: '#fff', marginBottom: '0.9rem' }}
            >
              <option value="">Select client...</option>
              {clientsList.map((c) => (
                <option key={c.id} value={c.id}>{c.name} ({c.phone})</option>
              ))}
            </select>
            <label style={{ display: 'block', color: '#aaa', fontSize: '0.82rem', marginBottom: 4 }}>Service</label>
            <select
              value={addServiceId}
              onChange={(e) => setAddServiceId(e.target.value)}
              style={{ width: '100%', padding: '0.65rem', borderRadius: 10, background: '#111', border: '1px solid #333', color: '#fff', marginBottom: '0.9rem' }}
            >
              <option value="">Select service...</option>
              {servicesList.map((s) => (
                <option key={s.id} value={s.id}>{s.name} — {s.price} EGP</option>
              ))}
            </select>
            <label style={{ display: 'block', color: '#aaa', fontSize: '0.82rem', marginBottom: 4 }}>Time</label>
            <input
              type="time"
              value={addTime}
              onChange={(e) => setAddTime(e.target.value)}
              style={{ width: '100%', padding: '0.65rem', borderRadius: 10, background: '#111', border: '1px solid #333', color: '#fff', marginBottom: '1.2rem' }}
            />
            <div style={{ display: 'flex', gap: '0.6rem' }}>
              <button
                type="button"
                disabled={saving}
                onClick={() => setShowAddModal(false)}
                style={{ flex: 1, padding: '0.75rem', borderRadius: 12, background: '#222', border: '1px solid #333', color: '#ccc', fontWeight: 700, cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || !addClientId || !addServiceId}
                onClick={async () => {
                  setSaving(true)
                  const dt = new Date(selDay)
                  const [hh, mm] = addTime.split(':').map(Number)
                  dt.setHours(hh, mm, 0, 0)
                  await supabase.from('appointments').insert({
                    barber_id: user.id,
                    client_id: addClientId,
                    service_id: addServiceId,
                    scheduled_at: dt.toISOString(),
                    status: 'confirmed',
                  })
                  setSaving(false)
                  setShowAddModal(false)
                  fetchAppts()
                  fetchWeekApptsOverview()
                }}
                style={{ flex: 1, padding: '0.75rem', borderRadius: 12, background: '#c9a84c', border: 'none', color: '#000', fontWeight: 800, cursor: 'pointer' }}
              >
                {saving ? 'Adding...' : 'Add'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Admin Barber: Pending Review Booking Request Modal */}
      {viewingPendingAppt && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,0.82)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
          onClick={() => !pendingActing && setViewingPendingAppt(null)}
        >
          <div
            style={{ background: '#161616', border: '1px solid #2a2a2a', borderRadius: 20, padding: '1.4rem', width: '100%', maxWidth: 380, maxHeight: '90vh', overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ margin: 0, color: '#fff', fontSize: '1.08rem' }}>Booking Request</h3>
              <button
                type="button"
                onClick={() => !pendingActing && setViewingPendingAppt(null)}
                style={{ background: 'none', border: 'none', color: '#888', fontSize: '1.25rem', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem', background: '#111', border: '1px solid #222', borderRadius: 14, padding: '0.9rem', marginBottom: '1rem', fontSize: '0.88rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#888' }}>Client</span>
                <span style={{ color: '#fff', fontWeight: 700 }}>{getClientDisplayName(user?.id, viewingPendingAppt.client_id, viewingPendingAppt.client?.name || 'Client')}</span>
              </div>
              {viewingPendingAppt.client?.phone && (
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#888' }}>Phone</span>
                  <span style={{ color: '#ccc', direction: 'ltr' }}>{viewingPendingAppt.client.phone}</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#888' }}>Barber</span>
                <span style={{ color: '#c9a84c', fontWeight: 700 }}>{user?.name || 'Hassan'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#888' }}>Date</span>
                <span style={{ color: '#fff' }}>{new Date(viewingPendingAppt.scheduled_at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#888' }}>Time</span>
                <span style={{ color: '#c9a84c', fontWeight: 700 }}>{formatTime(viewingPendingAppt.scheduled_at)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#888' }}>Service</span>
                <span style={{ color: '#fff', fontWeight: 600 }}>
                  {formatApptServices(viewingPendingAppt) || 'Service'}
                  {getApptTotalPrice(viewingPendingAppt) != null ? ` (${getApptTotalPrice(viewingPendingAppt)} EGP)` : ''}
                </span>
              </div>
            </div>

            {/* Transaction Screenshot */}
            <div style={{ marginBottom: '1rem' }}>
              <div style={{ color: '#aaa', fontSize: '0.8rem', marginBottom: '0.45rem' }}>Transaction Screenshot</div>
              {loadingPendingReceipt ? (
                <div style={{ padding: '1.5rem', textAlign: 'center', color: '#888', background: '#111', borderRadius: 12 }}>Loading screenshot...</div>
              ) : pendingReceiptUrl ? (
                <img
                  src={pendingReceiptUrl}
                  alt="Transaction Receipt"
                  style={{ width: '100%', maxHeight: 260, objectFit: 'contain', borderRadius: 12, border: '1px solid #2a2a2a', background: '#0b0b0b' }}
                />
              ) : (
                <div style={{ padding: '1rem', textAlign: 'center', color: '#666', background: '#111', borderRadius: 12, fontSize: '0.82rem' }}>
                  No transaction screenshot attached
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: '0.6rem' }}>
              <button
                type="button"
                disabled={!!pendingActing}
                onClick={async () => {
                  setPendingActing('reject')
                  await supabase.from('appointments').update({ status: 'cancelled' }).eq('id', viewingPendingAppt.id)
                  if (viewingPendingAppt.client?.id) {
                    const { title: notifTitle, body: notifBody } = await bookingRejectedText(viewingPendingAppt.client.id, user?.phone || '')
                    await serviceInsert('notifications', {
                      target_user_id: viewingPendingAppt.client.id,
                      title: notifTitle,
                      body: notifBody,
                      type: 'booking_rejected',
                      action_url: user?.phone || null,
                      sent_by: user?.id || null,
                    })
                    fetch('https://sonsbarber-app.vercel.app/api/send-fcm', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        targetUserId: viewingPendingAppt.client.id,
                        title: notifTitle,
                        body: notifBody,
                        data: { type: 'booking_rejected', appointment_id: String(viewingPendingAppt.id) },
                      }),
                    }).catch(() => {})
                  }
                  setPendingActing(null)
                  setViewingPendingAppt(null)
                  fetchAppts()
                  fetchWeekApptsOverview()
                }}
                style={{ flex: 1, padding: '0.8rem', borderRadius: 12, background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', color: '#ef4444', fontWeight: 700, cursor: 'pointer' }}
              >
                {pendingActing === 'reject' ? <span className="btn-spinner" style={{ width: 16, height: 16 }} /> : 'Reject'}
              </button>
              <button
                type="button"
                disabled={!!pendingActing}
                onClick={async () => {
                  setPendingActing('accept')
                  await supabase.from('appointments').update({ status: 'confirmed' }).eq('id', viewingPendingAppt.id)
                  if (viewingPendingAppt.client?.id) {
                    const { title: notifTitle, body: notifBody } = await bookingApprovedText(viewingPendingAppt.client.id, user?.name || 'Hassan')
                    await serviceInsert('notifications', {
                      target_user_id: viewingPendingAppt.client.id,
                      title: notifTitle,
                      body: notifBody,
                      type: 'booking_approved',
                      action_url: null,
                      sent_by: user?.id || null,
                    })
                    fetch('https://sonsbarber-app.vercel.app/api/send-fcm', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        targetUserId: viewingPendingAppt.client.id,
                        title: notifTitle,
                        body: notifBody,
                        data: { type: 'booking_approved', appointment_id: String(viewingPendingAppt.id) },
                      }),
                    }).catch(() => {})
                  }
                  setPendingActing(null)
                  setViewingPendingAppt(null)
                  fetchAppts()
                  fetchWeekApptsOverview()
                }}
                style={{ flex: 1, padding: '0.8rem', borderRadius: 12, background: 'linear-gradient(135deg, #c9a84c, #e2c775)', border: 'none', color: '#000', fontWeight: 800, cursor: 'pointer' }}
              >
                {pendingActing === 'accept' ? <span className="btn-spinner" style={{ width: 16, height: 16 }} /> : 'Accept'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
