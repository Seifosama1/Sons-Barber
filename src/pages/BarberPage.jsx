import { useState, useEffect } from 'react'
import { useAuth } from '../context/AuthContext'
import { useLang } from '../context/LanguageContext'
import { supabase } from '../lib/supabase'
import { useRealtime } from '../lib/useRealtime'
import { requestNotificationPermission, showNativeNotification } from '../lib/nativeNotification'
import { registerBarberPush } from '../lib/usePushNotifications'
import BarberHomeTab from '../barber/BarberHomeTab'
import BarberScheduleTab from '../barber/BarberScheduleTab'
import BarberQueueTab from '../barber/BarberQueueTab'
import BarberProfileTab from '../barber/BarberProfileTab'
import BarberSettings from '../barber/BarberSettings'
import CrewTab from '../admin/CrewTab'
import ClientsTab from '../admin/ClientsTab'
import '../styles/barber.css'
import '../styles/admin.css'
import { useHideOnScroll } from '../hooks/useHideOnScroll'

export default function BarberPage() {
  const { user, logout } = useAuth()
  const { t, lang } = useLang()
  const isAdminBarber = Boolean(user?.is_admin_barber)
  const [tab, setTab] = useState('home') // 'home' | 'schedule' | 'queue' | 'profile' | 'settings'
  const [visitedTabs, setVisitedTabs] = useState(() => ({ home: true }))
  const [waitingCount, setWaitingCount] = useState(0)
  const [hasNewAppt, setHasNewAppt] = useState(false)
  const [actionParams, setActionParams] = useState({})
  const hideTopbar = useHideOnScroll()
  const [closeWarningOpen, setCloseWarningOpen] = useState(false)
  const [closingShop, setClosingShop] = useState(false)

  useEffect(() => {
    if (!isAdminBarber) return
    async function checkClosingSoon() {
      const todayKey = new Date().toISOString().slice(0, 10)
      if (localStorage.getItem(`shop_close_ignored_${todayKey}`) === 'true') return
      const { data } = await supabase
        .from('shop_settings')
        .select('is_open, close_time')
        .eq('id', 1)
        .single()
      if (!data?.is_open || !data?.close_time) return
      const [hStr, mStr] = data.close_time.split(':')
      const closeTarget = new Date()
      closeTarget.setHours(parseInt(hStr, 10), parseInt(mStr || '0', 10), 0, 0)
      const diffMs = closeTarget.getTime() - Date.now()
      if (diffMs > 0 && diffMs <= 60000) {
        setCloseWarningOpen(true)
      }
    }
    checkClosingSoon()
    const timer = setInterval(checkClosingSoon, 15000)
    return () => clearInterval(timer)
  }, [isAdminBarber])

  useEffect(() => {
    if (!user?.id) return
    requestNotificationPermission()
    registerBarberPush(user.id)
    fetchWaitingCount()
    checkNewAppointments()
  }, [user?.id])

  // Realtime updates on waitlist for barber & native notification if client joins
  useRealtime('waitlist', {}, (payload) => {
    fetchWaitingCount()
    if (
      payload?.eventType === 'INSERT' &&
      payload?.new?.barber_id === user?.id &&
      payload?.new?.status === 'waiting'
    ) {
      const allowed = localStorage.getItem(`barber_notif_queue_${user?.id}`) !== 'false'
      if (allowed) {
        showNativeNotification({
          title: lang === 'ar' ? 'عميل جديد انضم لطابورك! ✂️' : 'New Client Joined Your Queue! ✂️',
          body: lang === 'ar' ? 'انضم عميل جديد لقائمة الانتظار المباشرة الخاصة بك.' : 'A new client joined your live waiting list.',
          tag: `barber-queue-${payload.new.id}`
        })
      }
    }
  })

  // Realtime updates on appointments for red dot alert
  useRealtime('appointments', {}, (payload) => {
    if (payload.new?.barber_id === user?.id) {
      setHasNewAppt(true)
    }
  })

  // Live native notification whenever a notification row targets this barber (iOS Safari / PWA / Desktop)
  useRealtime('notifications', user?.id ? { filter: `target_user_id=eq.${user.id}` } : {}, (payload) => {
    if (payload?.eventType === 'INSERT' && payload?.new) {
      showNativeNotification({
        title: payload.new.title || 'Sons Barber',
        body: payload.new.body || '',
        tag: `notif-${payload.new.type}-${payload.new.id}`
      })
    }
  })

  async function checkNewAppointments() {
    const lastSeen = localStorage.getItem(`barber_last_seen_appts_${user?.id}`) || '1970-01-01'
    const [{ count: newCount }, { count: actionCount }] = await Promise.all([
      supabase
        .from('appointments')
        .select('id', { count: 'exact', head: true })
        .eq('barber_id', user.id)
        .in('status', ['confirmed', 'pending'])
        .gt('created_at', lastSeen),
      supabase
        .from('appointments')
        .select('id', { count: 'exact', head: true })
        .eq('barber_id', user.id)
        .or('status.eq.pending,reschedule_pending.eq.true'),
    ])
    if ((newCount && newCount > 0) || (actionCount && actionCount > 0)) {
      setHasNewAppt(true)
    }
  }

  async function fetchWaitingCount() {
    const { count } = await supabase
      .from('waitlist')
      .select('id', { count: 'exact', head: true })
      .eq('barber_id', user.id)
      .eq('status', 'waiting')
    setWaitingCount(count || 0)
  }

  function switchTab(nextTab) {
    setTab(nextTab)
    setVisitedTabs(prev => (prev[nextTab] ? prev : { ...prev, [nextTab]: true }))
  }

  function handleNavigate(targetTab, params = {}) {
    switchTab(targetTab)
    if (params) setActionParams(params)
  }

  const initial = user?.name ? user.name.trim()[0].toUpperCase() : 'B'

  return (
    <div className="barber-shell" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Top Bar */}
      {tab !== 'settings' && (
        <header className={`barber-topbar${hideTopbar ? ' topbar--hidden' : ''}`}>
        <div
          className="barber-topbar-avatar"
          onClick={() => switchTab('profile')}
          title={t('barberProfileTab')}
          style={{ justifySelf: 'start' }}
        >
          {user?.avatarUrl ? (
            <img src={user.avatarUrl} alt={user.name} />
          ) : (
            <span>{initial}</span>
          )}
        </div>
        <div className="barber-brand" style={{ justifySelf: 'center' }}>
          <div className="barber-brand-icon">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="100%" height="100%" aria-label="Sons Barber">
              <defs>
                <linearGradient id="sb_b_tl" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FFF0A8"/><stop offset="1" stopColor="#E9B93A"/></linearGradient>
                <linearGradient id="sb_b_tr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#E3B02B"/><stop offset="1" stopColor="#B8860B"/></linearGradient>
                <linearGradient id="sb_b_br" x1="1" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#F7D35C"/><stop offset="1" stopColor="#D9A520"/></linearGradient>
                <linearGradient id="sb_b_bl" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#C99512"/><stop offset="1" stopColor="#8C6508"/></linearGradient>
                <clipPath id="sb_b_star"><path d="M100 2 C100.5 62 108 96 184 100 C108 104 100.5 138 100 198 C99.5 138 92 104 16 100 C92 96 99.5 62 100 2 Z"/></clipPath>
              </defs>
              <g clipPath="url(#sb_b_star)">
                <rect x="0" y="0" width="100" height="100" fill="url(#sb_b_tl)"/>
                <rect x="100" y="0" width="100" height="100" fill="url(#sb_b_tr)"/>
                <rect x="100" y="100" width="100" height="100" fill="url(#sb_b_br)"/>
                <rect x="0" y="100" width="100" height="100" fill="url(#sb_b_bl)"/>
              </g>
            </svg>
          </div>
          <span className="barber-brand-text">Sons Barber</span>
        </div>
        <button
          onClick={() => switchTab('settings')}
          title={t('settingsTitle')}
          style={{
            justifySelf: 'end',
            background: '#161616',
            border: '1px solid #282828',
            borderRadius: '50%',
            width: 36,
            height: 36,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            color: tab === 'settings' ? 'var(--gold, #c9a84c)' : '#888',
            transition: 'color 0.2s',
          }}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>
      </header>
      )}

      {/* Main Page Content */}
      <main className="barber-content">
        {visitedTabs.home && (
          <div style={{ display: tab === 'home' ? 'block' : 'none' }}>
            <BarberHomeTab
              user={user}
              onNavigateTab={handleNavigate}
            />
          </div>
        )}
        {visitedTabs.schedule && (
          <div style={{ display: tab === 'schedule' ? 'block' : 'none' }}>
            <BarberScheduleTab
              user={user}
            />
          </div>
        )}
        {visitedTabs.queue && (
          <div style={{ display: tab === 'queue' ? 'block' : 'none' }}>
            <BarberQueueTab
              user={user}
              initialOpenAdd={actionParams.openAdd}
              onResetInitialOpenAdd={() => setActionParams(prev => ({ ...prev, openAdd: false }))}
            />
          </div>
        )}
        {visitedTabs.profile && (
          <div style={{ display: tab === 'profile' ? 'block' : 'none' }}>
            <BarberProfileTab
              user={user}
              initialOpenAddPost={actionParams.openAddPost}
              onResetInitialOpenAddPost={() => setActionParams(prev => ({ ...prev, openAddPost: false }))}
              onOpenSettings={() => switchTab('settings')}
            />
          </div>
        )}
        {isAdminBarber && visitedTabs.crew && (
          <div className="barber-admin-embed" style={{ display: tab === 'crew' ? 'block' : 'none' }}>
            <CrewTab />
          </div>
        )}
        {isAdminBarber && visitedTabs.clients && (
          <div className="barber-admin-embed" style={{ display: tab === 'clients' ? 'block' : 'none' }}>
            <ClientsTab />
          </div>
        )}
        {tab === 'settings' && (
          <BarberSettings
            user={user}
            onBack={() => switchTab('profile')}
          />
        )}
      </main>

      {/* 1-Minute Shop Closing Reminder Modal */}
      {closeWarningOpen && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && !closingShop && setCloseWarningOpen(false)}>
          <div className="modal-sheet" style={{ padding: '1.25rem', maxWidth: 400 }}>
            <div className="sheet-handle" />
            <div style={{ fontWeight: 800, fontSize: '1.08rem', color: '#c9a84c', marginBottom: '0.5rem', textAlign: 'center' }}>
              {lang === 'ar' ? 'تنبيه إغلاق المحل' : 'Shop Closing Soon'}
            </div>
            <p style={{ fontSize: '0.88rem', color: '#e5e5e5', textAlign: 'center', lineHeight: 1.55, margin: '0 0 1.15rem' }}>
              {lang === 'ar'
                ? 'المحل سيغلق خلال دقيقة واحدة. هل تريد إغلاق المحل الآن تلقائياً؟'
                : 'Your shop is about to close in 1 minute. Close the shop now?'}
            </p>
            <div style={{ display: 'flex', gap: '0.65rem' }}>
              <button
                type="button"
                disabled={closingShop}
                onClick={() => {
                  const todayKey = new Date().toISOString().slice(0, 10)
                  localStorage.setItem(`shop_close_ignored_${todayKey}`, 'true')
                  setCloseWarningOpen(false)
                }}
                style={{ flex: 1, padding: '0.8rem', borderRadius: 12, background: '#1a1a1a', border: '1px solid #2a2a2a', color: '#fff', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                {lang === 'ar' ? 'تجاهل' : 'Ignore'}
              </button>
              <button
                type="button"
                disabled={closingShop}
                onClick={async () => {
                  setClosingShop(true)
                  await supabase.from('shop_settings').update({ is_open: false }).eq('id', 1)
                  setClosingShop(false)
                  setCloseWarningOpen(false)
                }}
                style={{ flex: 1.3, padding: '0.8rem', borderRadius: 12, background: 'linear-gradient(135deg, #c9a84c, #8b6914)', border: 'none', color: '#000', fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                {closingShop ? <span className="btn-spinner" style={{ width: 16, height: 16 }} /> : (lang === 'ar' ? 'موافق' : 'OK')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Navigation */}
      <nav className="barber-nav">
        <div className="nav-items">
          <button
            className={`nav-item ${tab === 'home' ? 'active' : ''}`}
            onClick={() => switchTab('home')}
          >
            <HomeIcon />
            <span>{t('barberHomeTab')}</span>
          </button>

          <button
            className={`nav-item ${tab === 'queue' ? 'active' : ''}`}
            onClick={() => switchTab('queue')}
          >
            <QueueIcon />
            <span>{t('barberQueueTab')}</span>
            {waitingCount > 0 && <span className="barber-nav-dot" />}
          </button>

          <button
            className={`nav-item ${tab === 'schedule' ? 'active' : ''}`}
            onClick={() => {
              switchTab('schedule')
              setHasNewAppt(false)
              localStorage.setItem(`barber_last_seen_appts_${user?.id}`, new Date().toISOString())
            }}
          >
            <CalendarIcon />
            <span>{t('barberScheduleTab')}</span>
            {hasNewAppt && <span className="barber-nav-dot" style={{ background: '#ef4444' }} />}
          </button>

          {!isAdminBarber && (
            <button
              className={`nav-item ${tab === 'profile' || tab === 'settings' ? 'active' : ''}`}
              onClick={() => switchTab('profile')}
            >
              <PersonIcon />
              <span>{t('barberProfileTab')}</span>
            </button>
          )}

          {isAdminBarber && (
            <>
              <button
                className={`nav-item ${tab === 'crew' ? 'active' : ''}`}
                onClick={() => switchTab('crew')}
              >
                <CrewIcon />
                <span>Crew</span>
              </button>
              <button
                className={`nav-item ${tab === 'clients' ? 'active' : ''}`}
                onClick={() => switchTab('clients')}
              >
                <ClientsIcon />
                <span>Clients</span>
              </button>
            </>
          )}
        </div>
      </nav>
    </div>
  )
}

/* ── Icons ── */
function HomeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 9.5L12 3l9 6.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5z" />
      <path d="M9 21V12h6v9" />
    </svg>
  )
}

function QueueIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="8" y1="6" x2="21" y2="6" />
      <line x1="8" y1="12" x2="21" y2="12" />
      <line x1="8" y1="18" x2="21" y2="18" />
      <line x1="3" y1="6" x2="3.01" y2="6" />
      <line x1="3" y1="12" x2="3.01" y2="12" />
      <line x1="3" y1="18" x2="3.01" y2="18" />
    </svg>
  )
}

function CalendarIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  )
}

function PersonIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  )
}

function ScissorsIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: 18, height: 18 }}>
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <line x1="20" y1="4" x2="8.12" y2="15.88" />
      <line x1="14.47" y1="14.48" x2="20" y2="20" />
      <line x1="8.12" y1="8.12" x2="12" y2="12" />
    </svg>
  )
}

function CrewIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  )
}

function ClientsIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <line x1="19" y1="8" x2="19" y2="14" />
      <line x1="22" y1="11" x2="16" y2="11" />
    </svg>
  )
}
