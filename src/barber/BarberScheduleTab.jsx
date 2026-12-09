import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { serviceSelect } from '../lib/serviceDb'
import { notifyRescheduleAction } from '../lib/usePushNotifications'
import { useRealtime } from '../lib/useRealtime'
import { useLang } from '../context/LanguageContext'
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
  const DAYS_AR = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']
  const [days] = useState(() =>
    Array.from({ length: 7 }, (_, i) => {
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
  const [reschedActing, setReschedActing] = useState(null)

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
      `appointments?select=id,client_id,scheduled_at,rescheduled_at,reschedule_pending,rescheduled_by,status,client:client_id(id,name,phone,avatar_url),services(name)&barber_id=eq.${user.id}&status=in.(confirmed,pending)&scheduled_at=gte.${start.toISOString()}&scheduled_at=lte.${end.toISOString()}&order=scheduled_at.asc`
    )

    setAppts(data || [])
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
        <span className="bs-readonly-pill">{t('barberReadOnly')}</span>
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
              style={{ position: 'relative' }}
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
                    <span className="bs-appt-name">{a.client?.name || 'عميل'}</span>
                    <span
                      style={{
                        fontSize: '0.68rem',
                        padding: '2px 8px',
                        borderRadius: '20px',
                        background: a.status === 'confirmed' ? 'rgba(46, 204, 113, 0.15)' : 'rgba(201, 168, 76, 0.15)',
                        color: a.status === 'confirmed' ? '#2ecc71' : 'var(--gold, #c9a84c)',
                        fontWeight: 700,
                      }}
                    >
                      {a.status === 'confirmed' ? t('statusConfirmed') : t('statusPending')}
                    </span>
                    {a.reschedule_pending && (
                      <span
                        title={lang === 'ar' ? 'طلب إعادة جدولة' : 'Reschedule Request'}
                        style={{
                          fontSize: '0.72rem',
                          padding: '2px 8px',
                          borderRadius: '20px',
                          background: 'rgba(249, 115, 22, 0.18)',
                          border: '1px solid rgba(249, 115, 22, 0.45)',
                          color: '#fb923c',
                          fontWeight: 700,
                        }}
                      >
                        ⏰ {lang === 'ar' ? 'إعادة جدولة' : 'Reschedule'}
                      </span>
                    )}
                  </div>

                  {a.client?.phone && (
                    <div style={{ fontSize: '0.78rem', color: '#aaa', direction: 'ltr', textAlign: 'right' }}>
                      {a.client.phone}
                    </div>
                  )}

                  <span className="bs-appt-service">{a.services?.name || (t('service') || 'حلاقة')}</span>
                </div>
              </div>

              {/* Appointment Time */}
              <div className="bs-appt-time" style={{ paddingLeft: '0.5rem', flexShrink: 0 }}>
                {formatTime(a.scheduled_at)}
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
              <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>{selectedAppt.client?.name || (lang === 'ar' ? 'عميل' : 'Client')}</div>
              {selectedAppt.services?.name && <div style={{ color: '#aaa', fontSize: '0.8rem' }}>{selectedAppt.services.name}</div>}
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
    </div>
  )
}
