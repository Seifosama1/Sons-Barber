import { useState, useEffect } from 'react'
import { supabase, supabaseAdmin } from '../lib/supabase'
import { serviceSelect } from '../lib/serviceDb'
import { useRealtime } from '../lib/useRealtime'
import ServicesSection from '../admin/ServicesSection'
import { useLang } from '../context/LanguageContext'
import { BarberHomeSkeleton } from '../components/ClientSkeletons'
import { getClientDisplayName } from '../admin/ClientsTab'

export default function BarberHomeTab({ user, onNavigateTab }) {
  const { t, lang } = useLang()
  const isAdminBarber = Boolean(user?.is_admin_barber)
  const [shopOpen, setShopOpen] = useState(true)
  const [openTime, setOpenTime] = useState('09:00')
  const [closeTime, setCloseTime] = useState('22:00')
  const [savingHours, setSavingHours] = useState(false)
  const [hoursSaved, setHoursSaved] = useState(false)

  useEffect(() => {
    if (!isAdminBarber) return
    supabase.from('shop_settings').select('is_open, open_time, close_time').eq('id', 1).single().then(({ data }) => {
      if (data) {
        setShopOpen(Boolean(data.is_open))
        if (data.open_time) setOpenTime(data.open_time.slice(0, 5))
        if (data.close_time) setCloseTime(data.close_time.slice(0, 5))
      }
    })
  }, [isAdminBarber])
  const [isActive, setIsActive] = useState(user?.is_active ?? true)
  const [chairClient, setChairClient] = useState(null)
  const [nextClient, setNextClient] = useState(null)
  const [todayCuts, setTodayCuts] = useState(0)
  const [ratingVal, setRatingVal] = useState(5.0)
  const [ratingsList, setRatingsList] = useState([])
  const [showAllRatings, setShowAllRatings] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!user?.id) return
    fetchHomeData()
  }, [user?.id])

  useRealtime('waitlist', {}, () => {
    fetchHomeData()
  })

  useRealtime('barber_ratings', {}, () => {
    fetchHomeData()
  })

  useRealtime('transactions', {}, () => {
    fetchHomeData()
  })

  async function fetchHomeData() {
    setLoading(true)

    // 1. Fetch barber profile info (is_active, rating)
    const { data: prof } = await supabase
      .from('profiles')
      .select('is_active, rating_avg, rating_count, on_seat_client_id')
      .eq('id', user.id)
      .single()
    if (prof) {
      setIsActive(prof.is_active ?? true)
      setRatingVal(prof.rating_avg ? Number(prof.rating_avg.toFixed(1)) : 5.0)
    }

    // 2. Fetch today's cuts count from transactions
    const startOfToday = new Date()
    startOfToday.setHours(0, 0, 0, 0)
    const { count } = await supabase
      .from('transactions')
      .select('id', { count: 'exact', head: true })
      .eq('barber_id', user.id)
      .gte('created_at', startOfToday.toISOString())
    setTodayCuts(count || 0)

    // 3. Fetch chair and next client from waitlist using serviceSelect to bypass RLS on profiles join
    const { data: queueData } = await serviceSelect(
      `waitlist?select=id,client_id,walk_in_phone,walk_in_name,added_by_admin,status,joined_at,profiles:client_id(name,phone)&barber_id=eq.${user.id}&status=in.(in_service,waiting)&order=joined_at.asc`
    )

    const list = queueData || []
    const onChair = list.find(q => q.status === 'in_service')
    const waitingFirst = list.find(q => q.status === 'waiting')

    const parseEntry = (q) => {
      if (!q) return null
      const isApp = !!q.client_id
      const name = q.profiles?.name || (q.walk_in_name && q.walk_in_name !== 'WAITING_PAYMENT' && q.walk_in_name !== 'عميل بدون تطبيق' && q.walk_in_name !== 'Walk-in Client' ? q.walk_in_name : null) || (q.walk_in_phone ? (lang === 'ar' ? `عميل (${q.walk_in_phone.slice(-4)})` : `Client (${q.walk_in_phone.slice(-4)})`) : (isApp ? (lang === 'ar' ? 'عميل بالتطبيق' : 'App Client') : (lang === 'ar' ? 'عميل بدون تطبيق' : 'Walk-in Client')))
      return { id: q.id, name, isApp, added_by_admin: q.added_by_admin, entry: q }
    }

    setChairClient(parseEntry(onChair))
    setNextClient(parseEntry(waitingFirst))

    // 4. Fetch real ratings from barber_ratings (bypass RLS using serviceSelect so client profile name & avatar are fetched)
    try {
      const { data: ratingsData } = await serviceSelect(
        `barber_ratings?select=id,rating,created_at,client:client_id(name,avatar_url)&barber_id=eq.${user.id}&order=created_at.desc&limit=20`
      )
      setRatingsList(ratingsData || [])
    } catch (e) {
      console.warn('Ratings query error:', e)
    }

    setLoading(false)
  }

  async function toggleActive() {
    const nextVal = !isActive
    setIsActive(nextVal)
    await (supabaseAdmin || supabase).from('profiles').update({ is_active: nextVal }).eq('id', user.id)
  }

  function handleChairAction() {
    onNavigateTab('queue')
  }

  const firstName = user?.name?.split(' ')[0] || 'كابتن'
  const latestRating = ratingsList[0] || null

  function formatDate(iso) {
    if (!iso) return ''
    const d = new Date(iso)
    return `${d.getDate()}/${d.getMonth() + 1}`
  }

  if (loading) return <BarberHomeSkeleton />

  async function toggleShopOpen() {
    const newVal = !shopOpen
    setShopOpen(newVal)
    const { error } = await (supabaseAdmin || supabase)
      .from('shop_settings')
      .update({ is_open: newVal, updated_at: new Date().toISOString() })
      .eq('id', 1)
    if (error) {
      console.error('toggleShopOpen error:', error)
      setShopOpen(!newVal)
    }
  }

  async function saveShopHours() {
    setSavingHours(true)
    const { error } = await (supabaseAdmin || supabase).from('shop_settings').update({
      open_time: openTime,
      close_time: closeTime,
      updated_at: new Date().toISOString(),
    }).eq('id', 1)
    if (error) console.error('saveShopHours error:', error)
    setSavingHours(false)
    setHoursSaved(true)
  }

  return (
    <div className="bh-container">
      {/* Greeting */}
      <div className="bh-greeting">
        <h1 className="bh-greeting-title">
          {t('barberGoodEvening')} <span>{firstName}</span>
        </h1>
        <div className="bh-greeting-sub">{t('barberGreetingSub')}</div>
      </div>

      {/* Admin Barber: Shop Open/Close + Working Hours Card */}
      {isAdminBarber && (
        <div
          className="bh-avail-card"
          style={{
            marginBottom: '0.85rem',
            flexDirection: 'column',
            alignItems: 'stretch',
            gap: '0.85rem',
            borderColor: 'rgba(201,168,76,0.25)',
            background: 'linear-gradient(180deg, rgba(201,168,76,0.06) 0%, rgba(20,20,20,0.95) 100%)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' }}>
            <div className="bh-avail-info">
              <div className="bh-avail-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className={`bh-avail-dot ${shopOpen ? 'on' : 'off'}`} />
                <span>{shopOpen ? (lang === 'ar' ? 'المحل مفتوح' : 'Shop is Open') : (lang === 'ar' ? 'المحل مغلق' : 'Shop is Closed')}</span>
                <span style={{ fontSize: '0.62rem', fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#c9a84c', background: 'rgba(201,168,76,0.14)', border: '1px solid rgba(201,168,76,0.3)', padding: '2px 6px', borderRadius: 6 }}>
                  {lang === 'ar' ? 'المحل' : 'SHOP'}
                </span>
              </div>
              <div className="bh-avail-sub">
                {shopOpen
                  ? (lang === 'ar' ? 'العملاء يمكنهم الحجز الآن' : 'Clients can book appointments')
                  : (lang === 'ar' ? 'الحجز متوقف مؤقتاً' : 'Bookings are paused')}
              </div>
            </div>
            <label className="bh-switch">
              <input type="checkbox" checked={shopOpen} onChange={toggleShopOpen} />
              <span className="bh-slider" />
            </label>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', paddingTop: '0.7rem', borderTop: '1px solid rgba(255,255,255,0.07)' }}>
            <div style={{ display: 'flex', gap: '0.6rem' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#999', marginBottom: 4 }}>
                  {lang === 'ar' ? 'وقت الفتح' : 'Open Time'}
                </label>
                <input
                  type="time"
                  value={openTime}
                  onChange={e => { setOpenTime(e.target.value); setHoursSaved(false) }}
                  style={{ width: '100%', minWidth: 0, boxSizing: 'border-box', padding: '0.55rem 0.65rem', borderRadius: 10, background: '#111', border: '1px solid #2a2a2a', color: '#fff', fontSize: '0.84rem', colorScheme: 'dark' }}
                />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#999', marginBottom: 4 }}>
                  {lang === 'ar' ? 'وقت الإغلاق' : 'Close Time'}
                </label>
                <input
                  type="time"
                  value={closeTime}
                  onChange={e => { setCloseTime(e.target.value); setHoursSaved(false) }}
                  style={{ width: '100%', minWidth: 0, boxSizing: 'border-box', padding: '0.55rem 0.65rem', borderRadius: 10, background: '#111', border: '1px solid #2a2a2a', color: '#fff', fontSize: '0.84rem', colorScheme: 'dark' }}
                />
              </div>
            </div>
            <button
              type="button"
              disabled={savingHours || hoursSaved}
              onClick={saveShopHours}
              style={{
                width: '100%',
                padding: '0.5rem 0.85rem',
                borderRadius: 8,
                background: hoursSaved ? '#2a2a2a' : '#c9a84c',
                border: 'none',
                color: hoursSaved ? '#888' : '#000',
                fontFamily: 'inherit',
                fontWeight: 700,
                fontSize: '0.88rem',
                cursor: savingHours || hoursSaved ? 'default' : 'pointer',
                opacity: hoursSaved ? 0.65 : 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {savingHours ? <span className="btn-spinner" style={{ width: 16, height: 16 }} /> : hoursSaved ? (lang === 'ar' ? 'تم الحفظ' : 'Saved') : (lang === 'ar' ? 'حفظ' : 'Save Hours')}
            </button>
          </div>
        </div>
      )}

      {/* Available Toggle Card */}
      <div className="bh-avail-card">
        <div className="bh-avail-info">
          <div className="bh-avail-title">
            <span className={`bh-avail-dot ${isActive ? 'on' : 'off'}`} />
            {isActive ? t('barberAvailableClients') : t('barberOnBreak')}
          </div>
          <div className="bh-avail-sub">
            {isActive ? t('barberCanJoinQueue') : t('barberStopReceiving')}
          </div>
        </div>
        <label className="bh-switch">
          <input type="checkbox" checked={isActive} onChange={toggleActive} />
          <span className="bh-slider" />
        </label>
      </div>

      {/* Next Client / Active Chair Card */}
      <div className={`bh-next-card ${chairClient ? 'chair-active' : ''}`}>
        <div className="bh-next-label">
          {chairClient ? t('barberOnChairNow') : t('barberNextInQueue')}
        </div>
        <div className="bh-next-row">
          <span className="bh-next-name">
            {chairClient
              ? chairClient.name
              : (nextClient ? nextClient.name : t('barberNoOneWaiting'))}
          </span>
          {chairClient ? (
            <span className="bh-next-badge on-chair">
              {chairClient.isApp ? t('barberAppClient') : t('barberWalkInClient')}
            </span>
          ) : (
            nextClient && (
              <span className="bh-next-badge">
                {nextClient.isApp ? t('barberAppClient') : t('barberWalkInClient')}
              </span>
            )
          )}
        </div>
        <button
          className={`bh-next-btn ${chairClient ? 'bh-btn-chair-active' : ''}`}
          onClick={handleChairAction}
          disabled={!chairClient && !nextClient}
          style={{ opacity: (chairClient || nextClient) ? 1 : 0.6 }}
        >
          {chairClient ? t('barberContinueQueue') : t('barberStartCutting')}
        </button>
      </div>

      {/* 3 Stats Chips */}
      <div className="bh-stats-row">
        <div className="bh-stat-card">
          <span className="bh-stat-val">{todayCuts}</span>
          <span className="bh-stat-label">{t('barberTodayCuts')}</span>
        </div>
        <div className="bh-stat-card">
          <span className="bh-stat-val">28{t('barberMinutesShort')}</span>
          <span className="bh-stat-label">{t('barberAvgTime')}</span>
        </div>
        <div className="bh-stat-card">
          <span className="bh-stat-val">{ratingVal.toFixed(1)}</span>
          <span className="bh-stat-label">{t('barberAvgRating')}</span>
        </div>
      </div>

      {/* 2 Action Buttons */}
      <div className="bh-actions-row">
        <button className="bh-action-btn" onClick={() => onNavigateTab('queue', { openAdd: true })}>
          {t('barberAddClientAction')}
        </button>
        <button className="bh-action-btn" onClick={() => onNavigateTab('profile', { openAddPost: true })}>
          {t('barberNewPostAction')}
        </button>
      </div>

      {/* Admin Barber: Services Menu */}
      {isAdminBarber && (
        <div style={{ marginTop: '1rem', marginBottom: '1rem' }}>
          <ServicesSection />
        </div>
      )}

      {/* Real Ratings Rectangular Section */}
      <div className="bh-ratings-section">
        <div className="bh-ratings-hdr">
          <div className="bh-ratings-title-row">
            <span className="bh-ratings-title">{t('barberClientReviews')}</span>
            <span className="bh-ratings-count">({ratingsList.length})</span>
          </div>
          {ratingsList.length > 1 && (
            <button
              className="bh-view-more-btn"
              onClick={() => setShowAllRatings(!showAllRatings)}
            >
              {showAllRatings ? t('barberViewLess') : t('barberViewAll')}
            </button>
          )}
        </div>

        {ratingsList.length === 0 ? (
          <div className="bh-rating-empty">
            {t('barberNoRatingsYet')}
          </div>
        ) : (
          <div className="bh-ratings-list">
            {(showAllRatings ? ratingsList : [latestRating]).map((r) => (
              <div key={r.id} className="bh-rating-item">
                <div className="bh-rating-item-top">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: '50%',
                        background: 'linear-gradient(135deg, var(--gold), #8b6914)',
                        color: '#000',
                        fontWeight: 800,
                        fontSize: '0.8rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        overflow: 'hidden',
                        flexShrink: 0
                      }}
                    >
                      {r.client?.avatar_url ? (
                        <img src={r.client.avatar_url} alt={r.client.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      ) : (
                        r.client?.name?.[0] || 'ع'
                      )}
                    </div>
                    <span className="bh-rating-client-name">
                      {getClientDisplayName(user?.id, r.client_id, r.client?.name || 'عميل')}
                    </span>
                  </div>
                  <div className="bh-rating-stars-row">
                    <span className="bh-rating-stars" style={{ display: 'inline-flex', gap: 2 }}>
                      {[...Array(r.rating || 5)].map((_, i) => (
                        <svg key={i} viewBox="0 0 24 24" style={{ width: 13, height: 13 }} fill="#c9a84c" stroke="#c9a84c" strokeWidth="2">
                          <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
                        </svg>
                      ))}
                    </span>
                    <span className="bh-rating-date">{formatDate(r.created_at)}</span>
                  </div>
                </div>
                {r.comment ? (
                  <p className="bh-rating-comment">"{r.comment}"</p>
                ) : (
                  <p className="bh-rating-comment muted">
                    {t('barberRatingNoComment', { n: r.rating || 5 })}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
