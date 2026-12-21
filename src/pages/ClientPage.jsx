import { useState, useEffect, lazy, Suspense } from 'react'
import { useAuth } from '../context/AuthContext'
import { useLang } from '../context/LanguageContext'
import { supabase } from '../lib/supabase'
import { useRealtime } from '../lib/useRealtime'
import { requestNotificationPermission, showNativeNotification } from '../lib/nativeNotification'
import { registerBarberPush } from '../lib/usePushNotifications'
import ClientHome from '../client/ClientHome'
import ClientWaitlist from '../client/ClientWaitlist'
import ClientBarbers from '../client/ClientBarbers'
import ClientProfile from '../client/ClientProfile'
import ClientNotifications from '../client/ClientNotifications'
import ClientSettings from '../client/ClientSettings'
import '../styles/client.css'
import { useHideOnScroll } from '../hooks/useHideOnScroll'

export default function ClientPage() {
  const { user } = useAuth()
  const { t } = useLang()
  const [tab, setTab]       = useState('home')
  const [unread, setUnread] = useState(0)
  const hideTopbar = useHideOnScroll(tab)

  // Bootstrap unread count on mount & request notification permissions
  useEffect(() => {
    if (!user?.id) return
    requestNotificationPermission()
    // Register for Web Push (works when app is closed too)
    registerBarberPush(user.id)
    // Listen for SW messages (notification tap -> open notifications tab)
    function handleSwMessage(event) {
      if (event.data?.type === 'OPEN_TAB' && event.data?.tab === 'notifications') {
        setTab('notifications')
      }
    }
    navigator.serviceWorker?.addEventListener('message', handleSwMessage)
    supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('target_user_id', user.id)
      .eq('is_read', false)
      .then(({ count }) => setUnread(count || 0))

    function handlePushReceived() {
      setUnread(u => u + 1)
    }
    window.addEventListener('sonsbarber:push-received', handlePushReceived)

    // Fallback poll every 10s in case Supabase Realtime WebSocket is disconnected
    const pollId = setInterval(async () => {
      if (document.visibilityState === 'hidden') return
      const { data: latest } = await supabase
        .from('notifications')
        .select('id, title, body, type, is_read')
        .eq('target_user_id', user.id)
        .eq('is_read', false)
        .order('sent_at', { ascending: false })
        .limit(10)
      if (!latest) return
      setUnread(prev => {
        if (latest.length > prev && latest[0]) {
          showNativeNotification({
            title: latest[0].title || 'Sons Barber',
            body: latest[0].body || '',
            tag: `notif-${latest[0].type}-${latest[0].id}`
          })
        }
        return latest.length
      })
    }, 10000)

    return () => {
      navigator.serviceWorker?.removeEventListener('message', handleSwMessage)
      window.removeEventListener('sonsbarber:push-received', handlePushReceived)
      clearInterval(pollId)
    }
  }, [user?.id])

  // Live — increment dot and trigger system native notification whenever a new alert arrives
  useRealtime('notifications', user?.id ? { filter: `target_user_id=eq.${user.id}` } : {}, (payload) => {
    if (
      payload.eventType === 'INSERT' &&
      payload.new?.target_user_id === user?.id
    ) {
      setUnread(u => u + 1)
      // Trigger system-level native notification (Rating, Turn, Booking Acceptance/Rejection, Offers)
      showNativeNotification({
        title: payload.new.title || 'Sons Barber',
        body: payload.new.body || '',
        tag: `notif-${payload.new.type}-${payload.new.id}`
      })
    }
  })

  return (
    <div className="client-shell">
      {tab !== 'settings' && (
        <header className={`client-topbar${hideTopbar ? ' topbar--hidden' : ''}`}>
        <div className="client-topbar-avatar" onClick={() => setTab('profile')} title="الملف الشخصي">
          {user?.avatarUrl ? (
            <img src={user.avatarUrl} alt={user.name} style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }} />
          ) : (
            <span>{user?.name ? user.name.trim()[0].toUpperCase() : 'C'}</span>
          )}
        </div>
        <div className="client-topbar-brand">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="24" height="24" className="client-topbar-logo" aria-label="Sons Barber">
            <defs>
              <linearGradient id="sb_tl" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FFF0A8"/><stop offset="1" stopColor="#E9B93A"/></linearGradient>
              <linearGradient id="sb_tr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#E3B02B"/><stop offset="1" stopColor="#B8860B"/></linearGradient>
              <linearGradient id="sb_br" x1="1" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#F7D35C"/><stop offset="1" stopColor="#D9A520"/></linearGradient>
              <linearGradient id="sb_bl" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#C99512"/><stop offset="1" stopColor="#8C6508"/></linearGradient>
              <clipPath id="sb_star"><path d="M100 2 C100.5 62 108 96 184 100 C108 104 100.5 138 100 198 C99.5 138 92 104 16 100 C92 96 99.5 62 100 2 Z"/></clipPath>
            </defs>
            <g clipPath="url(#sb_star)">
              <rect x="0" y="0" width="100" height="100" fill="url(#sb_tl)"/>
              <rect x="100" y="0" width="100" height="100" fill="url(#sb_tr)"/>
              <rect x="100" y="100" width="100" height="100" fill="url(#sb_br)"/>
              <rect x="0" y="100" width="100" height="100" fill="url(#sb_bl)"/>
            </g>
          </svg>
          <span className="client-topbar-name">Sons Barber</span>
        </div>
        <button className="client-topbar-settings" onClick={() => setTab('settings')} title="الإعدادات">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>
      </header>
      )}
      <main className="client-content">
        <Suspense fallback={null}>
          {tab === 'home'          && <ClientHome          user={user} onNavigateTab={setTab} />}
          {tab === 'waitlist'      && <ClientWaitlist      user={user} />}
          {tab === 'barbers'       && <ClientBarbers       user={user} onNavigateTab={setTab} />}
          {tab === 'notifications' && <ClientNotifications user={user} onUnreadChange={setUnread} />}
          {tab === 'profile'       && <ClientProfile       user={user} onOpenSettings={() => setTab('settings')} />}
          {tab === 'settings'      && <ClientSettings      user={user} onBack={() => setTab('profile')} />}
        </Suspense>
      </main>

      <nav className="client-nav">
        <div className="nav-items">

          <button className={`nav-item ${tab === 'waitlist' ? 'active' : ''}`} onClick={() => setTab('waitlist')}>
            <QueueIcon />
            <span>{t('navWaitlist')}</span>
            {tab === 'waitlist' && <span className="nav-active-dot" />}
          </button>

          <button className={`nav-item ${tab === 'barbers' ? 'active' : ''}`} onClick={() => setTab('barbers')}>
            <ScissorsIcon />
            <span>{t('navBarbers')}</span>
            {tab === 'barbers' && <span className="nav-active-dot" />}
          </button>

          <button className={`nav-item ${tab === 'home' ? 'active' : ''}`} onClick={() => setTab('home')}>
            <HomeIcon />
            <span>{t('navHome')}</span>
            {tab === 'home' && <span className="nav-active-dot" />}
          </button>

          <button className={`nav-item ${tab === 'notifications' ? 'active' : ''}`} onClick={() => setTab('notifications')}>
            <span className="nav-bell-wrap">
              <BellIcon />
              {unread > 0 && <span className="nav-bell-dot" />}
            </span>
            <span>{t('navNotifs')}</span>
            {tab === 'notifications' && <span className="nav-active-dot" />}
          </button>

          <button className={`nav-item ${tab === 'profile' ? 'active' : ''}`} onClick={() => setTab('profile')}>
            <PersonIcon />
            <span>{t('navProfile')}</span>
            {tab === 'profile' && <span className="nav-active-dot" />}
          </button>

        </div>
      </nav>
    </div>
  )
}

function HomeIcon()     { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9.5L12 3l9 6.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5z"/><path d="M9 21V12h6v9"/></svg> }
function QueueIcon()    { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg> }
function ScissorsIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg> }
function BellIcon()     { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg> }
function PersonIcon()   { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg> }
