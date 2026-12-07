import { useState, useEffect } from 'react'
import { isIosDevice, isStandaloneMode } from '../lib/deviceDetect'
import { useLang } from '../context/LanguageContext'

const DISMISS_KEY = 'ios_install_prompt_dismissed'

export default function IosInstallPrompt() {
  const { lang } = useLang()
  const isAr = lang === 'ar'
  const [visible, setVisible] = useState(false)
  const [showGuide, setShowGuide] = useState(false)

  useEffect(() => {
    const dismissed = localStorage.getItem(DISMISS_KEY) === '1'
    if (!dismissed && isIosDevice() && !isStandaloneMode()) {
      setVisible(true)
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
      {/* Floating Install Button */}
      <div
        dir={isAr ? 'rtl' : 'ltr'}
        className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 bg-zinc-900/95 text-white border border-amber-500/40 rounded-full px-4 py-2.5 shadow-xl backdrop-blur-md"
      >
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className="flex items-center gap-2 text-sm font-semibold text-amber-400 hover:text-amber-300 transition-colors cursor-pointer"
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
          className="text-zinc-400 hover:text-white p-0.5 rounded-full transition-colors cursor-pointer"
        >
          <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Safari Add to Home Screen Guide Modal */}
      {showGuide && (
        <div
          dir={isAr ? 'rtl' : 'ltr'}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-sm bg-zinc-900 border border-zinc-700/80 rounded-2xl p-5 text-white shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-amber-400">
                {isAr ? 'إضافة التطبيق للشاشة الرئيسية' : 'Add to Home Screen'}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="text-zinc-400 hover:text-white p-1 cursor-pointer"
                aria-label={isAr ? 'إغلاق' : 'Close'}
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            <p className="text-sm text-zinc-300 leading-relaxed">
              {isAr
                ? 'لتثبيت التطبيق على جهاز iPhone أو iPad عبر Safari، اتبع الخطوات التالية:'
                : 'To install this app on your iPhone or iPad via Safari, follow these steps:'}
            </p>

            <ol className="space-y-3 text-sm text-zinc-200">
              <li className="flex items-center gap-3 bg-zinc-800/70 rounded-xl p-3">
                <span className="flex items-center justify-center w-7 h-7 rounded-lg bg-amber-500/20 text-amber-400 font-bold shrink-0">
                  1
                </span>
                <span className="flex items-center gap-1.5 flex-wrap">
                  {isAr ? 'اضغط على زر المشاركة' : 'Tap the Share button'}
                  <svg
                    className="w-5 h-5 text-blue-400 inline shrink-0"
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
                  {isAr ? 'في شريط Safari.' : 'in the Safari toolbar.'}
                </span>
              </li>

              <li className="flex items-center gap-3 bg-zinc-800/70 rounded-xl p-3">
                <span className="flex items-center justify-center w-7 h-7 rounded-lg bg-amber-500/20 text-amber-400 font-bold shrink-0">
                  2
                </span>
                <span>
                  {isAr
                    ? 'اختر "إضافة إلى الشاشة الرئيسية" (Add to Home Screen).'
                    : 'Select "Add to Home Screen" from the menu.'}
                </span>
              </li>
            </ol>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm transition-colors cursor-pointer"
              >
                {isAr ? 'فهمت' : 'Got it'}
              </button>
              <button
                type="button"
                onClick={handleDismiss}
                className="px-4 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-sm transition-colors cursor-pointer"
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
