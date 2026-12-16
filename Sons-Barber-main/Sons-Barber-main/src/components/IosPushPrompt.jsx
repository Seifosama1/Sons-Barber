import { useState, useEffect } from 'react'
import { isIosDevice, isNativePlatform, isStandaloneMode } from '../lib/deviceDetect'
import { registerBarberPush } from '../lib/usePushNotifications'
import { useAuth } from '../context/AuthContext'
import { useLang } from '../context/LanguageContext'
import '../styles/iosPrompts.css'

const DISMISS_KEY = 'ios_push_prompt_dismissed'

export default function IosPushPrompt() {
  const { user } = useAuth()
  const { lang } = useLang()
  const isAr = lang === 'ar'
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')

  useEffect(() => {
    if (!user?.id || isNativePlatform()) {
      setVisible(false)
      return
    }
    const dismissed = localStorage.getItem(DISMISS_KEY) === '1'
    const supportsPush =
      typeof window !== 'undefined' &&
      'Notification' in window &&
      'PushManager' in window &&
      'serviceWorker' in navigator

    if (
      !dismissed &&
      supportsPush &&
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
    setFeedback('')
    try {
      const res = await registerBarberPush(user.id)
      if (res?.ok) {
        setFeedback(isAr ? 'تم تفعيل الإشعارات بنجاح!' : 'Notifications enabled!')
        setTimeout(() => setVisible(false), 1400)
      } else if (res?.reason === 'permission_denied') {
        setFeedback(
          isAr
            ? 'تم رفض الإذن — فعّلها من إعدادات iPhone > Sons Barber'
            : 'Permission denied — enable in iPhone Settings > Sons Barber'
        )
      } else {
        setFeedback(
          isAr
            ? 'تعذر تفعيل الإشعارات حالياً، حاول مرة أخرى.'
            : 'Could not enable notifications right now.'
        )
      }
    } finally {
      setBusy(false)
    }
  }

  function handleDismiss() {
    localStorage.setItem(DISMISS_KEY, '1')
    setVisible(false)
  }

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="ios-pill">
      <button
        type="button"
        onClick={handleEnable}
        disabled={busy}
        className="ios-pill-action"
      >
        <svg
          width="16"
          height="16"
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
          {feedback
            ? feedback
            : busy
              ? (isAr ? 'جاري التفعيل...' : 'Enabling...')
              : (isAr ? 'تفعيل الإشعارات' : 'Enable Notifications')}
        </span>
      </button>

      <button
        type="button"
        onClick={handleDismiss}
        aria-label={isAr ? 'إغلاق' : 'Dismiss'}
        className="ios-pill-dismiss"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      </button>
    </div>
  )
}
