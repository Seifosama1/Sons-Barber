import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { useRealtime } from '../lib/useRealtime'
import { useConfirm } from '../context/ConfirmContext'
import { useLang } from '../context/LanguageContext'
import { notifyAdminBooking } from '../lib/usePushNotifications'
import { toWebP } from '../lib/storageUpload'
import { serviceInsert } from '../lib/serviceDb'

function getNext14Days() {
  return Array.from({ length: 14 }, (_, i) => {
    const d = new Date(); d.setDate(d.getDate() + i + 1); return d
  })
}

export default function BookingSheet({ user, onClose, onBooked, initialBarber, initialService }) {
  const { askConfirm } = useConfirm()
  const { t, lang } = useLang()
  const [step, setStep]           = useState(initialBarber ? 2 : 1)
  const [slideDir, setSlideDir]   = useState('forward')
  const [barbers, setBarbers]     = useState([])
  const [services, setServices]   = useState([])
  const [selBarber, setSelBarber] = useState(initialBarber || null)
  const [selDate, setSelDate]     = useState(null)
  const [selHour, setSelHour]     = useState(null)
  const [selServices, setSelServices] = useState(initialService ? [initialService] : [])
  const [takenHours, setTakenHours] = useState([])
  const [shopHours, setShopHours] = useState({ open: 9, close: 22 })
  const [receipt, setReceipt]     = useState(null)
  const [receiptPreview, setReceiptPreview] = useState(null)
  const [notes, setNotes]         = useState('')
  const [saving, setSaving]       = useState(false)
  const [error, setError]         = useState('')
  const [pendingAppt, setPendingAppt] = useState(null) // existing pending booking
  const [checkingPending, setCheckingPending] = useState(true)
  const [cancellingPending, setCancellingPending] = useState(false)
  const days = getNext14Days()

  const daysArr = t('days') || ['الأحد','الإثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت']
  const monthsArr = t('months') || ['يناير','فبراير','مارس','إبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر']

  function goToStep(nextStep) {
    setSlideDir(nextStep > step ? 'forward' : 'backward')
    setStep(nextStep)
  }

  useEffect(() => {
    fetchBarbers()
    fetchServices()
    fetchShopHours()
    checkPendingBooking()
  }, [])

  useRealtime('services', {}, () => fetchServices())

  useEffect(() => {
    if (selBarber && selDate) fetchTakenHours()
  }, [selBarber, selDate])

  async function fetchBarbers() {
    const { data } = await supabase
      .from('profiles')
      .select('id, name, is_active, avatar_url, days_off')
      .eq('role', 'barber')
      .eq('is_active', true)
    setBarbers(data || [])
  }

  async function fetchServices() {
    const { data } = await supabase
      .from('services')
      .select('id, name, price, deposit_amount, duration, discount_pct')
      .eq('is_active', true)
      .order('price')
    setServices(data || [])
  }

  async function fetchShopHours() {
    const { data } = await supabase.from('shop_settings').select('open_time,close_time').eq('id',1).single()
    if (data) setShopHours({
      open:  parseInt(data.open_time?.split(':')[0]  || '9'),
      close: parseInt(data.close_time?.split(':')[0] || '22'),
    })
  }

  async function checkPendingBooking() {
    setCheckingPending(true)
    const { data } = await supabase
      .from('appointments')
      .select('id, scheduled_at, barber:barber_id(name), services(name)')
      .eq('client_id', user.id)
      .eq('status', 'pending')
      .gte('scheduled_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    setPendingAppt(data || null)
    setCheckingPending(false)
  }

  async function fetchTakenHours() {
    const start = new Date(selDate); start.setHours(0,0,0,0)
    const end   = new Date(selDate); end.setHours(23,59,59,999)
    const { data } = await supabase
      .from('appointments')
      .select('scheduled_at')
      .eq('barber_id', selBarber.id)
      .in('status', ['pending','confirmed'])
      .gte('scheduled_at', start.toISOString())
      .lte('scheduled_at', end.toISOString())
    setTakenHours((data || []).map(a => new Date(a.scheduled_at).getHours()))
  }

  async function handleReceiptChange(e) {
    const file = e.target.files[0]
    if (!file) return
    const webpBlob = await toWebP(file)
    setReceipt(webpBlob)
    setReceiptPreview(URL.createObjectURL(webpBlob))
  }

  function formatHour(h) {
    const isEn = lang === 'en'
    if (h === 0) return isEn ? '12:00 AM' : '12:00 ص'
    if (h < 12) return isEn ? `${h}:00 AM` : `${h}:00 ص`
    if (h === 12) return isEn ? '12:00 PM' : '12:00 م'
    return isEn ? `${h-12}:00 PM` : `${h-12}:00 م`
  }

  function getFinalPrice(svc) {
    return svc.discount_pct > 0
      ? Math.round(svc.price * (1 - svc.discount_pct / 100))
      : svc.price
  }

  function toggleService(svc) {
    setSelServices(prev =>
      prev.some(s => s.id === svc.id)
        ? prev.filter(s => s.id !== svc.id)
        : [...prev, svc]
    )
  }

  const totalPrice = selServices.reduce((sum, s) => sum + getFinalPrice(s), 0)
  const servicesSummary = selServices.map(s => s.name).join(' + ')

  async function handleSubmit() {
    if (!selBarber || !selDate || selHour === null || selServices.length === 0 || !receipt) {
      setError(t('errCompleteSteps'))
      return
    }

    const dateStr = selDate ? `${selDate.getDate()} ${monthsArr[selDate.getMonth()]}` : ''
    const hourStr = formatHour(selHour)

    const ok = await askConfirm({
      title: t('confirmBookingTitle'),
      message: t('confirmBookingMsg', {
        barber: selBarber?.name,
        service: `${servicesSummary} (${selServices.length})`,
        dateTime: `${dateStr} ${hourStr}`,
        deposit: `${deposit} ${t('currencyEg')}`,
      }),
      confirmText: t('confirmBookingYes'),
      cancelText: t('confirmBookingReview'),
      type: 'warning',
    })

    if (!ok) return

    setSaving(true); setError('')

    const webpBlob = await toWebP(receipt)
    const path = `${user.id}/${Date.now()}.webp`
    const { error: uploadErr } = await supabase.storage
      .from('instapay-receipts')
      .upload(path, webpBlob, { upsert: true, contentType: 'image/webp' })
    if (uploadErr) { setError(t('errUploadFailed') + ': ' + uploadErr.message); setSaving(false); return }

    const scheduled = new Date(selDate)
    scheduled.setHours(selHour, 0, 0, 0)

    const { error: apptErr } = await supabase.from('appointments').insert({
      client_id:          user.id,
      barber_id:          selBarber.id,
      service_id:         selServices[0].id,
      selected_services:  selServices.map(s => ({
        id: s.id,
        name: s.name,
        price: s.price,
        final_price: getFinalPrice(s),
        duration: s.duration,
        discount_pct: s.discount_pct || 0,
      })),
      total_price:        totalPrice,
      scheduled_at:       scheduled.toISOString(),
      status:             'pending',
      instapay_image_url: path,
      deposit_amount:     deposit,
      notes:              notes.trim() || null,
    })

    if (apptErr) { setError(apptErr.message); setSaving(false); return }
    const clientName = user?.name || user?.user_metadata?.name || 'Client'
    const dayMonth = `${selDate.getDate()}/${selDate.getMonth() + 1}`
    await serviceInsert('notifications', {
      target_user_id: selBarber.id,
      title: 'New Booking Request',
      body: `${clientName} has sent you a booking request on ${dayMonth}`,
      type: 'next_in_queue',
      is_read: false,
    }).catch(() => {})
    await fetch('https://sonsbarber-app.vercel.app/api/send-fcm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUserId: selBarber.id,
        title: 'New Booking Request',
        body: `${clientName} has sent you a booking request on ${dayMonth}`,
        data: { type: 'next_in_queue' },
      }),
    }).catch(() => {})
    onBooked()
  }

  const availableHours = Array.from(
    { length: shopHours.close - shopHours.open },
    (_, i) => shopHours.open + i
  ).filter(h => !takenHours.includes(h))

  const deposit = selServices.length > 0
    ? Math.max(...selServices.map(s => s.deposit_amount || 50))
    : 50

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-sheet booking-sheet">
        <div className="sheet-handle" />

        {/* Pending booking gate */}
        {checkingPending ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '2rem' }}>
            <span className="btn-spinner" style={{ width: 24, height: 24 }} />
          </div>
        ) : pendingAppt ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', padding: '0.5rem 0 1rem', direction: lang === 'ar' ? 'rtl' : 'ltr' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'rgba(201,168,76,0.1)', border: '1px solid rgba(201,168,76,0.3)', borderRadius: 14, padding: '0.9rem 1rem' }}>
              <svg viewBox="0 0 24 24" fill="none" stroke="var(--gold)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: 22, height: 22, flexShrink: 0 }}>
                <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
              </svg>
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--gold)', marginBottom: 3 }}>
                  {lang === 'ar' ? 'لديك حجز قيد الانتظار' : 'You have a pending booking'}
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  {pendingAppt.services?.name} {lang === 'ar' ? 'مع' : 'with'} {pendingAppt.barber?.name}
                </div>
              </div>
            </div>
            <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', lineHeight: 1.6 }}>
              {lang === 'ar'
                ? 'لا يمكنك إرسال طلب حجز جديد حتى يتم قبول أو رفض طلبك الحالي.'
                : 'You cannot submit a new booking request until your current pending request is accepted or rejected.'}
            </div>
            <div style={{ display: 'flex', gap: '0.65rem' }}>
              <button
                onClick={async () => {
                  setCancellingPending(true)
                  await supabase.from('appointments').delete().eq('id', pendingAppt.id)
                  setPendingAppt(null)
                  setCancellingPending(false)
                }}
                disabled={cancellingPending}
                style={{ flex: 1, padding: '0.85rem', borderRadius: 14, background: 'rgba(239,68,68,0.14)', border: '1px solid rgba(239,68,68,0.4)', color: '#ef4444', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                {cancellingPending ? <span className="btn-spinner" style={{ width: 16, height: 16 }} /> : (lang === 'ar' ? 'إلغاء الطلب' : 'Cancel Request')}
              </button>
              <button onClick={onClose} style={{ flex: 1, padding: '0.85rem', borderRadius: 14, background: 'var(--bg-card2)', border: '1px solid var(--border)', color: 'var(--text)', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                {lang === 'ar' ? 'حسناً' : 'Got it'}
              </button>
            </div>
          </div>
        ) : (<>

        {/* Step indicator — static, zero animation cost */}
        <div style={{ marginBottom: '0.6rem', direction: 'ltr' }}>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: '4px' }}>
            Step {step} of 5
          </div>
          <div style={{ fontSize: '1.4rem', fontWeight: 800, color: 'var(--text)', fontFamily: "'Playfair Display', Georgia, serif", marginBottom: '0.75rem' }}>
            {step === 1 ? (lang === 'ar' ? 'اختر الحلاق' : 'Choose Barber') :
             step === 2 ? (lang === 'ar' ? 'اختر التاريخ' : 'Choose Date') :
             step === 3 ? (lang === 'ar' ? 'اختر الوقت' : 'Choose Time') :
             step === 4 ? (lang === 'ar' ? 'اختر الخدمة' : 'Choose Service') :
             (lang === 'ar' ? 'ادفع العربون' : 'Pay Deposit')}
          </div>
          {/* Stepper track */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 0 }}>
            {[
              { n: 1, label: lang === 'ar' ? 'الحلاق' : 'Barber' },
              { n: 2, label: lang === 'ar' ? 'التاريخ' : 'Date' },
              { n: 3, label: lang === 'ar' ? 'الوقت' : 'Time' },
              { n: 4, label: lang === 'ar' ? 'الخدمة' : 'Service' },
              { n: 5, label: lang === 'ar' ? 'تأكيد' : 'Confirm' },
            ].map(({ n, label }, idx) => (
              <div key={n} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', width: '100%' }}>
                  {/* Left line */}
                  {idx > 0 && (
                    <div style={{ flex: 1, height: 2, background: step > n - 1 ? 'var(--gold)' : '#2a2a2a' }} />
                  )}
                  {/* Dot */}
                  <div style={{
                    width: 24, height: 24, borderRadius: '50%', flexShrink: 0,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    background: step > n ? 'var(--gold)' : 'var(--bg-card2)',
                    border: `2px solid ${step >= n ? 'var(--gold)' : '#2a2a2a'}`,
                    color: step > n ? '#000' : 'transparent',
                  }}>
                    {step > n ? (
                      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="20 6 9 17 4 12"/>
                      </svg>
                    ) : step === n ? (
                      <div style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--gold)' }} />
                    ) : null}
                  </div>
                  {/* Right line */}
                  {idx < 4 && (
                    <div style={{ flex: 1, height: 2, background: step > n ? 'var(--gold)' : '#2a2a2a' }} />
                  )}
                </div>
                <div style={{
                  fontSize: '0.6rem', marginTop: 4, whiteSpace: 'nowrap',
                  color: step === n ? 'var(--gold)' : 'var(--text-muted)',
                  fontWeight: step === n ? 700 : 400,
                }}>
                  {label}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="booking-step-wrapper">
          {/* STEP 1: Select barber */}
          {step === 1 && (
            <div key="step1" className={`booking-step-content slide-${slideDir}`}>
              <div className="booking-barber-list">
                {barbers.map(b => (
                  <button
                    key={b.id}
                    className={`booking-barber-btn ${selBarber?.id === b.id ? 'selected' : ''}`}
                    onClick={() => setSelBarber(b)}
                  >
                    <div className="booking-barber-avatar" style={{ overflow: 'hidden' }}>
                      {b.avatar_url ? (
                        <img src={b.avatar_url} alt={b.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      ) : (
                        b.name[0]
                      )}
                    </div>
                    <span>{b.name}</span>
                  </button>
                ))}
              </div>
              <button className="booking-next-btn" disabled={!selBarber} onClick={() => goToStep(2)}>
                {t('nextBtn')}
              </button>
            </div>
          )}

          {/* STEP 2: Select date */}
          {step === 2 && (
            <div key="step2" className={`booking-step-content slide-${slideDir}`}>
              <div className="booking-days-grid" style={{ direction: 'ltr' }}>
                {days.map((d, i) => {
                  const isSel = selDate?.toDateString() === d.toDateString()
                  const dKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
                  const isDayOff = Array.isArray(selBarber?.days_off) && selBarber.days_off.includes(dKey)
                  return (
                    <button
                      key={i}
                      disabled={isDayOff}
                      className={`booking-day-btn ${isSel ? 'selected' : ''}`}
                      onClick={() => !isDayOff && setSelDate(d)}
                      style={isDayOff ? { opacity: 0.35, cursor: 'not-allowed', filter: 'grayscale(1)' } : undefined}
                    >
                      <span className="booking-day-name">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getDay()]}</span>
                      <span className="booking-day-num">{d.getDate()}</span>
                      <span className="booking-day-month">{['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()]}</span>
                    </button>
                  )
                })}
              </div>
              <div className="booking-nav" style={{ direction: 'ltr' }}>
                <button className="booking-back-btn" onClick={() => goToStep(1)}>← {lang === 'ar' ? 'السابق' : 'Back'}</button>
                <button className="booking-next-btn" disabled={!selDate} onClick={() => goToStep(3)}>{lang === 'ar' ? 'التالي' : 'Next'} →</button>
              </div>
            </div>
          )}

          {/* STEP 3: Select time */}
          {step === 3 && (
            <div key="step3" className={`booking-step-content slide-${slideDir}`}>
              {availableHours.length === 0 ? (
                <div className="booking-no-slots">{t('noSlots')}</div>
              ) : (
                <div className="booking-hours-grid">
                  {availableHours.map(h => (
                    <button
                      key={h}
                      className={`booking-hour-btn ${selHour === h ? 'selected' : ''}`}
                      onClick={() => setSelHour(h)}
                    >
                      {formatHour(h)}
                    </button>
                  ))}
                </div>
              )}
              <div className="booking-nav" style={{ direction: 'ltr' }}>
                <button className="booking-back-btn" onClick={() => goToStep(2)}>← {lang === 'ar' ? 'السابق' : 'Back'}</button>
                <button className="booking-next-btn" disabled={selHour === null} onClick={() => goToStep(4)}>{lang === 'ar' ? 'التالي' : 'Next'} →</button>
              </div>
            </div>
          )}

          {/* STEP 4: Select service(s) */}
          {step === 4 && (
            <div key="step4" className={`booking-step-content slide-${slideDir}`}>
              <div className="booking-services-list">
                {services.map(svc => {
                  const finalPrice = getFinalPrice(svc)
                  const isSelected = selServices.some(s => s.id === svc.id)
                  return (
                    <button
                      key={svc.id}
                      className={`booking-service-btn ${isSelected ? 'selected' : ''}`}
                      onClick={() => toggleService(svc)}
                    >
                      <div className="bsvc-info">
                        <span className="bsvc-name">{svc.name}</span>
                        <span className="bsvc-duration">{svc.duration} {t('min')}</span>
                      </div>
                      <div className="bsvc-price-block">
                        {svc.discount_pct > 0 && <span className="bsvc-old">{svc.price} {t('currencyShort')}</span>}
                        <span className="bsvc-price">{finalPrice} {t('currencyShort')}</span>
                      </div>
                    </button>
                  )
                })}
              </div>
              {selServices.length > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.5rem 0.75rem', marginTop: '0.5rem', borderRadius: 10, background: 'rgba(201,168,76,0.1)', border: '1px solid rgba(201,168,76,0.25)', fontSize: '0.82rem', fontWeight: 700, color: 'var(--gold)' }}>
                  <span>
                    {lang === 'ar'
                      ? `${selServices.length} ${selServices.length === 1 ? 'خدمة محددة' : 'خدمات محددة'}`
                      : `${selServices.length} ${selServices.length === 1 ? 'service' : 'services'} selected`}
                  </span>
                  <span>{totalPrice} {t('currencyShort')}</span>
                </div>
              )}
              <div className="booking-nav" style={{ direction: 'ltr' }}>
                <button className="booking-back-btn" onClick={() => goToStep(3)}>← {lang === 'ar' ? 'السابق' : 'Back'}</button>
                <button className="booking-next-btn" disabled={selServices.length === 0} onClick={() => goToStep(5)}>{lang === 'ar' ? 'التالي' : 'Next'} →</button>
              </div>
            </div>
          )}

          {/* STEP 5: Deposit + receipt */}
          {step === 5 && (
            <div key="step5" className={`booking-step-content slide-${slideDir}`}>
              <div className="booking-summary">
                <div className="bsum-row"><span>{t('barber')}</span><span>{selBarber?.name}</span></div>
                <div className="bsum-row">
                  <span>{lang === 'ar' ? `الخدمات (${selServices.length})` : `Services (${selServices.length})`}</span>
                  <span style={{ textAlign: lang === 'ar' ? 'left' : 'right' }}>{servicesSummary}</span>
                </div>
                <div className="bsum-row"><span>{t('appointment')}</span><span>
                  {selDate && `${selDate.getDate()} ${monthsArr[selDate.getMonth()]}`} — {formatHour(selHour)}
                </span></div>
                <div className="bsum-row">
                  <span>{lang === 'ar' ? 'إجمالي السعر' : 'Total Price'}</span>
                  <span style={{ fontWeight: 800, color: 'var(--gold)' }}>{totalPrice} {t('currencyEg')}</span>
                </div>
                <div className="bsum-row bsum-deposit">
                  <span>{t('depositRequired')}</span>
                  <span className="bsum-deposit-val">{deposit} {t('currencyEg')}</span>
                </div>
              </div>

              <div className="booking-instapay-hint" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <InstapayIcon />
                  <span style={{ fontWeight: 600 }}>{t('instapayHint')}</span>
                </div>
                <a
                  href="https://ipn.eg/S/seif.osama33/instapay/6WuhMV"
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    background: 'linear-gradient(135deg, #c9a84c, #8b6914)',
                    color: '#000',
                    fontWeight: 800,
                    fontSize: '0.86rem',
                    padding: '0.65rem 1rem',
                    borderRadius: 10,
                    textDecoration: 'none',
                    boxShadow: '0 4px 12px rgba(201, 168, 76, 0.25)',
                    transition: 'all 0.2s',
                  }}
                >
                  <span>{t('instapayDirectLink')}</span>
                </a>
              </div>

              <label className="receipt-upload-area">
                <input type="file" accept="image/*" style={{ display:'none' }} onChange={handleReceiptChange} />
                {receiptPreview ? (
                  <img src={receiptPreview} alt={t('uploadReceipt')} className="receipt-preview-img" />
                ) : (
                  <div className="receipt-upload-placeholder">
                    <UploadIcon />
                    <span>{t('uploadReceipt')}</span>
                  </div>
                )}
              </label>

              <div className="sheet-field">
                <label className="sheet-label">{t('notes')}</label>
                <textarea
                  className="sheet-input"
                  rows={2}
                  placeholder={t('notesPlaceholder')}
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  style={{ resize:'none' }}
                />
              </div>

              {error && <div className="sheet-error">{error}</div>}

              <div className="booking-nav" style={{ direction: 'ltr' }}>
                <button className="booking-back-btn" onClick={() => goToStep(4)}>← {lang === 'ar' ? 'السابق' : 'Back'}</button>
                <button
                  className="booking-submit-btn"
                  disabled={!receipt || saving}
                  onClick={handleSubmit}
                >
                  {saving ? <span className="btn-spinner" /> : t('submitBooking')}
                </button>
              </div>
            </div>
          )}
        </div>
        </>)}
      </div>
    </div>
  )
}

function InstapayIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{width:18,height:18,flexShrink:0}}><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg> }
function UploadIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{width:32,height:32,opacity:0.4}}><polyline points="16 16 12 12 8 16"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.39 18.39A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.3"/></svg> }
