import { useState, useEffect } from 'react'
import {
  isIosDevice,
  isIosNonSafariBrowser,
  isNativePlatform,
  isStandaloneMode,
} from '../lib/deviceDetect'
import { useLang } from '../context/LanguageContext'
import '../styles/iosPrompts.css'

const DISMISS_KEY = 'ios_install_prompt_dismissed'
const SESSION_AUTO_KEY = 'ios_install_modal_shown'

export default function IosInstallPrompt() {
  const { lang } = useLang()
  const isAr = lang === 'ar'
  const [visible, setVisible] = useState(false)
  const [showGuide, setShowGuide] = useState(false)
  const [nonSafari, setNonSafari] = useState(false)

  useEffect(() => {
    if (isNativePlatform()) return
    const dismissed = localStorage.getItem(DISMISS_KEY) === '1'
    if (!dismissed && isIosDevice() && !isStandaloneMode()) {
      setNonSafari(isIosNonSafariBrowser())
      setVisible(true)

      // Automatically open the Add to Home Screen popup on first visit
      if (sessionStorage.getItem(SESSION_AUTO_KEY) !== '1') {
        const timer = setTimeout(() => {
          sessionStorage.setItem(SESSION_AUTO_KEY, '1')
          setShowGuide(true)
        }, 500)
        return () => clearTimeout(timer)
      }
    }
  }, [])

  if (!visible) return null

  function handleDismiss() {
    localStorage.setItem(DISMISS_KEY, '1')
    setVisible(false)
    setShowGuide(false)
  }

  return (
    <>
      {/* Floating Install Pill */}
      <div dir={isAr ? 'rtl' : 'ltr'} className="ios-pill">
        <button
          type="button"
          onClick={() => setShowGuide(true)}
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
            <path d="M12 17V3" />
            <path d="m6 11 6 6 6-6" />
            <path d="M19 21H5" />
          </svg>
          <span>{isAr ? 'تثبيت التطبيق' : 'Install App'}</span>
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

      {/* Safari Add to Home Screen Guide Modal */}
      {showGuide && (
        <div
          dir={isAr ? 'rtl' : 'ltr'}
          className="ios-modal-backdrop"
          onClick={() => setShowGuide(false)}
        >
          <div className="ios-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="ios-modal-header">
              <div className="ios-modal-title-wrap">
                <img src="/app-icon-gold.png" alt="Sons Barber" className="ios-modal-app-icon" />
                <h3 className="ios-modal-title">
                  {isAr ? 'تثبيت التطبيق على iPhone' : 'Install Sons Barber'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="ios-modal-close"
                aria-label={isAr ? 'إغلاق' : 'Close'}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            {nonSafari && (
              <div className="ios-modal-warning">
                {isAr
                  ? 'افتح هذا الرابط في متصفح Safari أولاً لتتمكن من تثبيت التطبيق وتفعيل الإشعارات.'
                  : 'Open this page in Safari first so you can install the app and receive notifications.'}
              </div>
            )}

            <p className="ios-modal-desc">
              {isAr
                ? 'أضف التطبيق إلى الشاشة الرئيسية لتجربة أسرع وتلقي إشعارات المواعيد والطابور مباشرة:'
                : 'Add this app to your Home Screen for a native experience and to receive appointment & queue notifications:'}
            </p>

            <ol className="ios-modal-steps">
              <li className="ios-modal-step">
                <span className="ios-modal-step-num">1</span>
                <span className="ios-modal-step-text">
                  {isAr ? 'اضغط على زر المشاركة' : 'Tap the Share button'}
                  <svg
                    className="ios-share-icon"
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
                    <polyline points="16 6 12 2 8 6" />
                    <line x1="12" y1="2" x2="12" y2="15" />
                  </svg>
                  {isAr ? 'في أسفل متصفح Safari.' : 'in the Safari toolbar.'}
                </span>
              </li>

              <li className="ios-modal-step">
                <span className="ios-modal-step-num">2</span>
                <span>
                  {isAr
                    ? 'اختر "إضافة إلى الشاشة الرئيسية" (Add to Home Screen) ثم اضغط "إضافة".'
                    : 'Select "Add to Home Screen", then tap "Add".'}
                </span>
              </li>

              <li className="ios-modal-step">
                <span className="ios-modal-step-num">3</span>
                <span>
                  {isAr
                    ? 'افتح التطبيق من الشاشة الرئيسية وفعّل الإشعارات.'
                    : 'Open the app from your Home Screen and enable notifications.'}
                </span>
              </li>
            </ol>

            <div className="ios-modal-actions">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="ios-btn-primary"
              >
                {isAr ? 'فهمت' : 'Got it'}
              </button>
              <button
                type="button"
                onClick={handleDismiss}
                className="ios-btn-secondary"
              >
                {isAr ? 'عدم الإظهار' : "Don't show again"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
