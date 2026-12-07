import { useState, useEffect } from 'react'
import { isIosDevice, isStandaloneMode } from '../lib/deviceDetect'
import { registerBarberPush } from '../lib/usePushNotifications'
import { useAuth } from '../context/AuthContext'
import { useLang } from '../context/LanguageContext'

const DISMISS_KEY = 'ios_push_prompt_dismissed'

export default function IosPushPrompt() {
  const { user } = useAuth()
  const { lang } = useLang()
  const isAr = lang === 'ar'
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!user?.id) {
      setVisible(false)
      return
    }
    const dismissed = localStorage.getItem(DISMISS_KEY) === '1'
    const supportsNotification = typeof window !== 'undefined' && 'Notification' in window
    if (
      !dismissed &&
      supportsNotification &&
      Notification.permission === 'default' &&
      isIosDevice() &&
      isStandaloneMode()
    ) {
      setVisible(true)
    } else {
      setVisible(false)
    }
  }, [user?.id])

  if (!visible) return null

  async function handleEnable() {
    if (busy || !user?.id) return
    setBusy(true)
    try {
      await registerBarberPush(user.id)
    } finally {
      setBusy(false)
      setVisible(false)
    }
  }

  function handleDismiss() {
    localStorage.setItem(DISMISS_KEY, '1')
    setVisible(false)
  }

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 bg-zinc-900/95 text-white border border-amber-500/40 rounded-full px-4 py-2.5 shadow-xl backdrop-blur-md"
    >
      <button
        type="button"
        onClick={handleEnable}
        disabled={busy}
        className="flex items-center gap-2 text-sm font-semibold text-amber-400 hover:text-amber-300 disabled:opacity-60 transition-colors cursor-pointer"
      >
        <svg
          className="w-4 h-4 shrink-0"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        <span>
          {busy
            ? (isAr ? 'جاري التفعيل...' : 'Enabling...')
            : (isAr ? 'تفعيل الإشعارات' : 'Enable Notifications')}
        </span>
      </button>

      <button
        type="button"
        onClick={handleDismiss}
        aria-label={isAr ? 'إغلاق' : 'Dismiss'}
        className="text-zinc-400 hover:text-white p-0.5 rounded-full transition-colors cursor-pointer"
      >
        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      </button>
    </div>
  )
}
