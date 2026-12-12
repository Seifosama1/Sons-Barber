import { useState, useEffect } from 'react'
import { useAuth } from '../context/AuthContext'
import { useLang } from '../context/LanguageContext'
import { supabase } from '../lib/supabase'
import { getSavedUserAuth } from '../lib/savedAuth'
import PhoneInput from '../components/PhoneInput'
import '../styles/auth.css'

// Disabled until a WhatsApp Business account is configured
const ENABLE_WHATSAPP_SIGNUP_OTP = false

export default function AuthPage() {
  const { login, signup, sendResetCode, verifyResetCode, updatePassword, error, setError } = useAuth()
  const { t, lang, setLang } = useLang()
  const [mode, setMode] = useState('login')

  // Login fields (pre-filled from saved auth so APK users don't need autocomplete)
  const [loginPhone, setLoginPhone] = useState(() => getSavedUserAuth()?.phone || '')
  const [loginPassword, setLoginPassword] = useState(() => getSavedUserAuth()?.password || '')
  const [showLoginPass, setShowLoginPass] = useState(false)

  // Signup fields
  const [signupName, setSignupName] = useState('')
  const [signupPhone, setSignupPhone] = useState('')
  const [signupPassword, setSignupPassword] = useState('')
  const [signupConfirm, setSignupConfirm] = useState('')
  const [signupEmail, setSignupEmail] = useState('')
  const [showSignupPass, setShowSignupPass] = useState(false)
  const [showConfirmPass, setShowConfirmPass] = useState(false)
  const [signupStep, setSignupStep] = useState('form') // 'form' | 'otp'
  const [signupOtpCode, setSignupOtpCode] = useState('')

  // Forgot / Reset password fields
  const [resetStep, setResetStep] = useState('email') // 'email' | 'code' | 'password'
  const [resetEmail, setResetEmail] = useState('')
  const [resetCode, setResetCode] = useState('')
  const [resetPassword, setResetPassword] = useState('')
  const [resetConfirm, setResetConfirm] = useState('')
  const [showResetPass, setShowResetPass] = useState(false)
  const [resetSuccess, setResetSuccess] = useState(false)

  const [localError, setLocalError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [shakeFields, setShakeFields] = useState([]) // fields to shake on error

  // WhatsApp OTP fields
  const [waPhone, setWaPhone] = useState('')
  const [waCode, setWaCode] = useState('')
  const [waStep, setWaStep] = useState('phone') // 'phone' | 'code'
  const [waCooldown, setWaCooldown] = useState(0)

  useEffect(() => {
    if (waCooldown <= 0) return
    const timer = setInterval(() => {
      setWaCooldown(c => (c > 0 ? c - 1 : 0))
    }, 1000)
    return () => clearInterval(timer)
  }, [waCooldown])

  function triggerShake(fields) {
    setShakeFields(fields)
    setTimeout(() => setShakeFields([]), 500)
  }

  function switchMode(m) {
    setMode(m)
    setError('')
    setLocalError('')
    setSubmitting(false)
    if (m === 'forgot') {
      setResetStep('email')
      setResetCode('')
      setResetPassword('')
      setResetConfirm('')
      setResetSuccess(false)
    }
    if (m === 'whatsapp') {
      setWaStep('phone')
      setWaCode('')
    }
    if (m === 'signup') {
      setSignupStep('form')
      setSignupOtpCode('')
    }
  }

  async function handleLogin(e) {
    e.preventDefault()
    setLocalError('')
    if (!loginPhone && !loginPassword) { setLocalError(t('errFillAll')); triggerShake(['phone', 'password']); return }
    if (!/^01[0125]\d{8}$/.test(loginPhone)) { setLocalError(t('errEnterPhone')); triggerShake(['phone']); return }
    if (!loginPassword)                { setLocalError(t('errFillAll')); triggerShake(['password']); return }
    setSubmitting(true)
    const ok = await login(loginPhone, loginPassword)
    if (!ok) { triggerShake(['phone', 'password']); setSubmitting(false) }
  }

  async function handleSignup(e) {
    e.preventDefault()
    setLocalError('')
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    if (!signupName.trim())               { setLocalError(t('errEnterName'));  triggerShake(['name']); return }
    if (!/^01[0125]\d{8}$/.test(signupPhone)) { setLocalError(t('errEnterPhone')); triggerShake(['phone']); return }
    if (!emailRegex.test(signupEmail.trim())) { setLocalError(t('errEnterEmail')); triggerShake(['email']); return }
    if (signupPassword.length < 6)        { setLocalError(t('errMinPass'));    triggerShake(['password']); return }
    if (signupPassword !== signupConfirm) { setLocalError(t('errPassMatch'));  triggerShake(['confirm']); return }
    setSubmitting(true)
    if (!ENABLE_WHATSAPP_SIGNUP_OTP) {
      const ok = await signup({
        name: signupName.trim(),
        phone: signupPhone,
        email: signupEmail.trim(),
        password: signupPassword,
      })
      if (ok) {
        setLang('en')
      } else {
        triggerShake(['phone', 'email'])
        setSubmitting(false)
      }
      return
    }
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('send-otp', {
        body: { phone: signupPhone },
      })
      if (fnErr || data?.error) {
        setLocalError(data?.error || fnErr?.message || 'Failed to send WhatsApp OTP')
        if (data?.retryAfter) setWaCooldown(data.retryAfter)
        triggerShake(['phone'])
      } else {
        setSignupStep('otp')
        setWaCooldown(data?.cooldownSeconds ?? 60)
      }
    } catch (err) {
      setLocalError(err.message || 'Failed to send WhatsApp OTP')
      triggerShake(['phone'])
    } finally {
      setSubmitting(false)
    }
  }

  async function handleVerifySignupOtp(e) {
    e.preventDefault()
    setLocalError('')
    if (!/^\d{6}$/.test(signupOtpCode.trim())) {
      setLocalError('Please enter the 6-digit code.')
      triggerShake(['signupOtp'])
      return
    }
    setSubmitting(true)
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('verify-otp', {
        body: {
          phone: signupPhone,
          code: signupOtpCode.trim(),
          name: signupName.trim(),
          email: signupEmail.trim(),
          password: signupPassword,
        },
      })
      if (fnErr || data?.error || !data?.token_hash) {
        setLocalError(data?.error || fnErr?.message || 'Invalid verification code')
        triggerShake(['signupOtp'])
        setSubmitting(false)
        return
      }
      setLang('en')
      const { error: verifyErr } = await supabase.auth.verifyOtp({
        token_hash: data.token_hash,
        type: 'magiclink',
      })
      if (verifyErr) {
        setLocalError(verifyErr.message)
        setSubmitting(false)
      }
    } catch (err) {
      setLocalError(err.message || 'Verification failed')
      setSubmitting(false)
    }
  }

  async function handleSendResetCode(e) {
    e.preventDefault()
    setLocalError('')
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    if (!emailRegex.test(resetEmail.trim())) { setLocalError(t('errEnterEmail')); triggerShake(['resetEmail']); return }
    setSubmitting(true)
    const ok = await sendResetCode(resetEmail.trim())
    setSubmitting(false)
    if (ok) setResetStep('code')
    else triggerShake(['resetEmail'])
  }

  async function handleVerifyResetCode(e) {
    e.preventDefault()
    setLocalError('')
    if (!resetCode.trim()) { setLocalError(t('errEnterCode')); triggerShake(['resetCode']); return }
    setSubmitting(true)
    const ok = await verifyResetCode(resetEmail.trim(), resetCode.trim())
    setSubmitting(false)
    if (ok) setResetStep('password')
    else triggerShake(['resetCode'])
  }

  async function handleUpdatePassword(e) {
    e.preventDefault()
    setLocalError('')
    if (resetPassword.length < 6)       { setLocalError(t('errMinPass'));   triggerShake(['resetPassword']); return }
    if (resetPassword !== resetConfirm) { setLocalError(t('errPassMatch')); triggerShake(['resetConfirm']); return }
    setSubmitting(true)
    const ok = await updatePassword(resetPassword, resetEmail)
    setSubmitting(false)
    if (ok) {
      setResetSuccess(true)
    } else {
      triggerShake(['resetPassword'])
    }
  }

  async function handleSendWhatsAppOtp(e) {
    if (e) e.preventDefault()
    setLocalError('')
    if (!/^01[0125]\d{8}$/.test(waPhone)) {
      setLocalError(t('errEnterPhone'))
      triggerShake(['waPhone'])
      return
    }
    setSubmitting(true)
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('send-otp', {
        body: { phone: waPhone },
      })
      if (fnErr || data?.error) {
        setLocalError(data?.error || fnErr?.message || 'Failed to send WhatsApp OTP')
        if (data?.retryAfter) setWaCooldown(data.retryAfter)
        triggerShake(['waPhone'])
      } else {
        setWaStep('code')
        setWaCooldown(data?.cooldownSeconds ?? 60)
      }
    } catch (err) {
      setLocalError(err.message || 'Failed to send WhatsApp OTP')
      triggerShake(['waPhone'])
    } finally {
      setSubmitting(false)
    }
  }

  async function handleVerifyWhatsAppOtp(e) {
    e.preventDefault()
    setLocalError('')
    if (!/^\d{6}$/.test(waCode.trim())) {
      setLocalError('Please enter the 6-digit code.')
      triggerShake(['waCode'])
      return
    }
    setSubmitting(true)
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('verify-otp', {
        body: { phone: waPhone, code: waCode.trim() },
      })
      if (fnErr || data?.error || !data?.token_hash) {
        setLocalError(data?.error || fnErr?.message || 'Invalid verification code')
        triggerShake(['waCode'])
        setSubmitting(false)
        return
      }
      setLang('en')
      const { error: verifyErr } = await supabase.auth.verifyOtp({
        token_hash: data.token_hash,
        type: 'magiclink',
      })
      if (verifyErr) {
        setLocalError(verifyErr.message)
        setSubmitting(false)
      }
    } catch (err) {
      setLocalError(err.message || 'Verification failed')
      setSubmitting(false)
    }
  }

  const displayError = localError
    ? t(localError) || localError
    : error
      ? t(error) || error
      : ''

  return (
    <div className="auth-root">
      <button
        type="button"
        className="auth-lang-toggle auth-lang-btn active"
        aria-label="Toggle language"
        onClick={() => setLang(lang === 'en' ? 'ar' : 'en')}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px' }}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#e8c96d" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <line x1="2" y1="12" x2="22" y2="12" />
          <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
        </svg>
        <span>{lang === 'en' ? 'AR' : 'EN'}</span>
      </button>

      <div className="auth-bg">
        <div className="bg-circle bg-circle-1" />
        <div className="bg-circle bg-circle-2" />
        <div className="bg-stripes" />
      </div>

      <div className="auth-container">
        {/* Brand */}
        <div className="auth-brand">
          <div className="brand-icon">
            <img src="/app-icon-gold.png" alt="Sons Barber" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
          </div>
          <h1 className="brand-name">Sons Barber</h1>
          <p className="brand-tagline">{t('brandTagline')}</p>
        </div>

        {/* Card */}
        <div className="auth-card">
          {mode !== 'forgot' && mode !== 'whatsapp' && (
            <div className="auth-tabs">
              <button className={`auth-tab ${mode === 'login' ? 'active' : ''}`} onClick={() => switchMode('login')}>
                {t('login')}
              </button>
              <button className={`auth-tab ${mode === 'signup' ? 'active' : ''}`} onClick={() => switchMode('signup')}>
                {t('signup')}
              </button>
              <div className={`tab-slider ${mode === 'signup' ? 'slide-left' : ''}`} />
            </div>
          )}

          {/* Error */}
          {displayError && (
            <div className="auth-error">
              <span className="error-icon">!</span>
              {displayError}
            </div>
          )}

          {mode === 'login' && (
            <form className="auth-form" onSubmit={handleLogin} noValidate>
              <div className={`field-group ${shakeFields.includes('phone') ? 'field-shake' : ''}`}>
                <label className="field-label">{t('phone')}</label>
                <PhoneInput value={loginPhone} onChange={setLoginPhone} hasError={shakeFields.includes('phone')} />
              </div>
              <div className={`field-group ${shakeFields.includes('password') ? 'field-shake' : ''}`}>
                <label className="field-label">{t('password')}</label>
                <div className="password-wrapper">
                  <input className={`field-input ${shakeFields.includes('password') ? 'input-error' : ''}`}
                    type={showLoginPass ? 'text' : 'password'}
                    placeholder={t('enterPassword')} value={loginPassword}
                    onChange={e => setLoginPassword(e.target.value)} autoComplete="current-password" />
                  <button type="button" className="eye-btn" onClick={() => setShowLoginPass(v => !v)} tabIndex={-1}>
                    {showLoginPass ? <EyeOffIcon /> : <EyeIcon />}
                  </button>
                </div>
              </div>
              <button className="auth-submit" type="submit" disabled={submitting}>
                {submitting ? <span className="btn-spinner" /> : t('loginBtn')}
              </button>
              {/* WhatsApp OTP login hidden until business number is linked
              <p className="auth-switch-hint" style={{ marginBottom: 6 }}>
                <button type="button" className="link-btn" onClick={() => switchMode('whatsapp')}>
                  {lang === 'ar' ? 'تسجيل الدخول عبر واتساب OTP' : 'Login with WhatsApp OTP'}
                </button>
              </p>
              */}
              <p className="auth-switch-hint" style={{ marginBottom: 6 }}>
                <button type="button" className="link-btn" onClick={() => switchMode('forgot')}>
                  {t('forgotPassword')}
                </button>
              </p>
              <p className="auth-switch-hint">
                {t('noAccount')}{' '}
                <button type="button" className="link-btn" onClick={() => switchMode('signup')}>
                  {t('registerNow')}
                </button>
              </p>
            </form>
          )}

          {mode === 'whatsapp' && (
            <div className="auth-form">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <button type="button" className="link-btn" onClick={() => switchMode('login')}>
                  ← {t('backToLogin')}
                </button>
                <span className="field-label" style={{ margin: 0 }}>
                  {lang === 'ar' ? 'واتساب OTP' : 'WhatsApp OTP'}
                </span>
              </div>

              {waStep === 'phone' ? (
                <form onSubmit={handleSendWhatsAppOtp} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div className={`field-group ${shakeFields.includes('waPhone') ? 'field-shake' : ''}`}>
                    <label className="field-label">{t('phone')}</label>
                    <PhoneInput value={waPhone} onChange={setWaPhone} hasError={shakeFields.includes('waPhone')} />
                  </div>
                  <button className="auth-submit" type="submit" disabled={submitting || waCooldown > 0}>
                    {submitting
                      ? <span className="btn-spinner" />
                      : waCooldown > 0
                        ? (lang === 'ar' ? `إعادة الإرسال خلال ${waCooldown}ث` : `Resend in ${waCooldown}s`)
                        : (lang === 'ar' ? 'إرسال رمز واتساب' : 'Send WhatsApp Code')}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyWhatsAppOtp} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div className={`field-group ${shakeFields.includes('waCode') ? 'field-shake' : ''}`}>
                    <label className="field-label">
                      {lang === 'ar' ? 'أدخل الرمز المكون من 6 أرقام' : 'Enter 6-digit WhatsApp code'}
                    </label>
                    <input
                      className={`field-input ${shakeFields.includes('waCode') ? 'input-error' : ''}`}
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="123456"
                      value={waCode}
                      onChange={e => setWaCode(e.target.value.replace(/\D/g, ''))}
                      autoComplete="one-time-code"
                    />
                  </div>
                  <button className="auth-submit" type="submit" disabled={submitting}>
                    {submitting ? <span className="btn-spinner" /> : (lang === 'ar' ? 'تأكيد وتسجيل الدخول' : 'Verify & Sign In')}
                  </button>
                  <button
                    type="button"
                    className="link-btn"
                    disabled={submitting || waCooldown > 0}
                    onClick={handleSendWhatsAppOtp}
                  >
                    {waCooldown > 0
                      ? (lang === 'ar' ? `إعادة الإرسال خلال ${waCooldown}ث` : `Resend code in ${waCooldown}s`)
                      : (lang === 'ar' ? 'إعادة إرسال الرمز' : 'Resend code')}
                  </button>
                </form>
              )}
            </div>
          )}

          {ENABLE_WHATSAPP_SIGNUP_OTP && mode === 'signup' && signupStep === 'otp' && (
            <form className="auth-form" onSubmit={handleVerifySignupOtp} noValidate>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <button type="button" className="link-btn" onClick={() => setSignupStep('form')}>
                  ← {lang === 'ar' ? 'تعديل البيانات' : 'Edit details'}
                </button>
                <span className="field-label" style={{ margin: 0 }}>
                  {lang === 'ar' ? 'تأكيد واتساب' : 'Verify WhatsApp'}
                </span>
              </div>
              <div className={`field-group ${shakeFields.includes('signupOtp') ? 'field-shake' : ''}`}>
                <label className="field-label">
                  {lang === 'ar' ? 'أدخل الرمز المكون من 6 أرقام' : 'Enter 6-digit WhatsApp code'}
                </label>
                <input
                  className={`field-input ${shakeFields.includes('signupOtp') ? 'input-error' : ''}`}
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="123456"
                  value={signupOtpCode}
                  onChange={e => setSignupOtpCode(e.target.value.replace(/\D/g, ''))}
                  autoComplete="one-time-code"
                />
              </div>
              <button className="auth-submit" type="submit" disabled={submitting}>
                {submitting ? <span className="btn-spinner" /> : (lang === 'ar' ? 'تأكيد وإنشاء الحساب' : 'Verify & Create Account')}
              </button>
              <button
                type="button"
                className="link-btn"
                disabled={submitting || waCooldown > 0}
                onClick={handleSignup}
              >
                {waCooldown > 0
                  ? (lang === 'ar' ? `إعادة الإرسال خلال ${waCooldown}ث` : `Resend code in ${waCooldown}s`)
                  : (lang === 'ar' ? 'إعادة إرسال الرمز' : 'Resend code')}
              </button>
            </form>
          )}

          {(mode === 'signup' && (!ENABLE_WHATSAPP_SIGNUP_OTP || signupStep === 'form')) && (
            <form className="auth-form" onSubmit={handleSignup} noValidate>
              <div className={`field-group ${shakeFields.includes('name') ? 'field-shake' : ''}`}>
                <label className="field-label">{t('fullName')}</label>
                <div className="input-icon-wrapper">
                  <span className="field-leading-icon">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                      <circle cx="12" cy="7" r="4" />
                    </svg>
                  </span>
                  <input className={`field-input ${shakeFields.includes('name') ? 'input-error' : ''}`}
                    type="text" placeholder={t('enterName')}
                    value={signupName} onChange={e => setSignupName(e.target.value)} autoComplete="name" />
                </div>
              </div>
              <div className={`field-group ${shakeFields.includes('email') ? 'field-shake' : ''}`}>
                <label className="field-label">{t('email')}</label>
                <div className="input-icon-wrapper">
                  <span className="field-leading-icon">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="2" y="4" width="20" height="16" rx="2" />
                      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
                    </svg>
                  </span>
                  <input className={`field-input ${shakeFields.includes('email') ? 'input-error' : ''}`}
                    type="email" placeholder={t('enterEmail')}
                    value={signupEmail} onChange={e => setSignupEmail(e.target.value)} autoComplete="email" dir="ltr" />
                </div>
              </div>
              <div className={`field-group ${shakeFields.includes('phone') ? 'field-shake' : ''}`}>
                <label className="field-label">{t('phone')}</label>
                <PhoneInput value={signupPhone} onChange={setSignupPhone} hasError={shakeFields.includes('phone')} />
              </div>
              <div className={`field-group ${shakeFields.includes('password') ? 'field-shake' : ''}`}>
                <label className="field-label">{t('password')}</label>
                <div className="password-wrapper">
                  <input className={`field-input ${shakeFields.includes('password') ? 'input-error' : ''}`}
                    type={showSignupPass ? 'text' : 'password'}
                    placeholder={t('minPassword')} value={signupPassword}
                    onChange={e => setSignupPassword(e.target.value)} autoComplete="new-password" />
                  <button type="button" className="eye-btn" onClick={() => setShowSignupPass(v => !v)} tabIndex={-1}>
                    {showSignupPass ? <EyeOffIcon /> : <EyeIcon />}
                  </button>
                </div>
                {signupPassword && <PasswordStrength password={signupPassword} t={t} />}
              </div>
              <div className={`field-group ${shakeFields.includes('confirm') ? 'field-shake' : ''}`}>
                <label className="field-label">{t('confirmPassword')}</label>
                <div className="password-wrapper">
                  <input
                    className={`field-input ${shakeFields.includes('confirm') ? 'input-error' : signupConfirm && signupPassword === signupConfirm ? 'input-success' : ''}`}
                    type={showConfirmPass ? 'text' : 'password'}
                    placeholder={t('repeatPassword')} value={signupConfirm}
                    onChange={e => setSignupConfirm(e.target.value)} autoComplete="new-password" />
                  <button type="button" className="eye-btn" onClick={() => setShowConfirmPass(v => !v)} tabIndex={-1}>
                    {showConfirmPass ? <EyeOffIcon /> : <EyeIcon />}
                  </button>
                </div>
              </div>
              <button className="auth-submit" type="submit" disabled={submitting}>
                {submitting ? <span className="btn-spinner" /> : t('signupBtn')}
              </button>
              <p className="auth-switch-hint">
                {t('hasAccount')}{' '}
                <button type="button" className="link-btn" onClick={() => switchMode('login')}>
                  {t('loginLink')}
                </button>
              </p>
            </form>
          )}

          {mode === 'forgot' && (
            <div className="auth-form">
              <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 6px', textAlign: 'center', color: 'var(--text-primary, #fff)' }}>
                {t('resetTitle')}
              </h2>

              {resetSuccess && (
                <div className="auth-error" style={{ background: 'rgba(46, 204, 113, 0.14)', borderColor: '#2ecc71', color: '#2ecc71' }}>
                  {t('passUpdated')}
                </div>
              )}

              {resetStep === 'email' && (
                <form className="auth-form" onSubmit={handleSendResetCode} noValidate style={{ padding: 0 }}>
                  <p style={{ fontSize: 13, color: 'var(--text-muted, #aaa)', textAlign: 'center', margin: '0 0 12px' }}>
                    {t('resetEmailDesc')}
                  </p>
                  <div className={`field-group ${shakeFields.includes('resetEmail') ? 'field-shake' : ''}`}>
                    <label className="field-label">{t('email')}</label>
                    <input className={`field-input ${shakeFields.includes('resetEmail') ? 'input-error' : ''}`}
                      type="email" placeholder={t('enterEmail')}
                      value={resetEmail} onChange={e => setResetEmail(e.target.value)} autoComplete="email" dir="ltr" />
                  </div>
                  <button className="auth-submit" type="submit" disabled={submitting}>
                    {submitting ? <span className="btn-spinner" /> : t('sendCodeBtn')}
                  </button>
                </form>
              )}

              {resetStep === 'code' && (
                <form className="auth-form" onSubmit={handleVerifyResetCode} noValidate style={{ padding: 0 }}>
                  <p style={{ fontSize: 13, color: 'var(--text-muted, #aaa)', textAlign: 'center', margin: '0 0 12px' }}>
                    {t('resetCodeDesc')} <strong dir="ltr">{resetEmail}</strong>
                  </p>
                  <div className={`field-group ${shakeFields.includes('resetCode') ? 'field-shake' : ''}`}>
                    <label className="field-label">{t('resetCode')}</label>
                    <div className="otp-boxes" dir="ltr" onPaste={e => {
                      const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6)
                      if (!pasted) return
                      e.preventDefault()
                      setResetCode(pasted)
                      const nextIdx = Math.min(pasted.length, 5)
                      document.getElementById(`otp-box-${nextIdx}`)?.focus()
                    }}>
                      {Array.from({ length: 6 }).map((_, idx) => (
                        <input
                          key={idx}
                          id={`otp-box-${idx}`}
                          className={`otp-box ${shakeFields.includes('resetCode') ? 'input-error' : ''}`}
                          type="text"
                          inputMode="numeric"
                          maxLength={1}
                          value={resetCode[idx] || ''}
                          onChange={e => {
                            const val = e.target.value.replace(/\D/g, '').slice(-1)
                            const chars = Array.from({ length: 6 }, (_, i) => resetCode[i] || '')
                            chars[idx] = val
                            setResetCode(chars.join(''))
                            if (val && idx < 5) document.getElementById(`otp-box-${idx + 1}`)?.focus()
                          }}
                          onKeyDown={e => {
                            if (e.key === 'Backspace' && !resetCode[idx] && idx > 0) {
                              document.getElementById(`otp-box-${idx - 1}`)?.focus()
                            }
                          }}
                          autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                        />
                      ))}
                    </div>
                  </div>
                  <button className="auth-submit" type="submit" disabled={submitting}>
                    {submitting ? <span className="btn-spinner" /> : t('verifyCodeBtn')}
                  </button>
                </form>
              )}

              {resetStep === 'password' && !resetSuccess && (
                <form className="auth-form" onSubmit={handleUpdatePassword} noValidate style={{ padding: 0 }}>
                  <div className={`field-group ${shakeFields.includes('resetPassword') ? 'field-shake' : ''}`}>
                    <label className="field-label">{t('newPassword')}</label>
                    <div className="password-wrapper">
                      <input className={`field-input ${shakeFields.includes('resetPassword') ? 'input-error' : ''}`}
                        type={showResetPass ? 'text' : 'password'}
                        placeholder={t('minPassword')} value={resetPassword}
                        onChange={e => setResetPassword(e.target.value)} autoComplete="new-password" />
                      <button type="button" className="eye-btn" onClick={() => setShowResetPass(v => !v)} tabIndex={-1}>
                        {showResetPass ? <EyeOffIcon /> : <EyeIcon />}
                      </button>
                    </div>
                  </div>
                  <div className={`field-group ${shakeFields.includes('resetConfirm') ? 'field-shake' : ''}`}>
                    <label className="field-label">{t('confirmPassword')}</label>
                    <input className={`field-input ${shakeFields.includes('resetConfirm') ? 'input-error' : ''}`}
                      type={showResetPass ? 'text' : 'password'}
                      placeholder={t('repeatPassword')} value={resetConfirm}
                      onChange={e => setResetConfirm(e.target.value)} autoComplete="new-password" />
                  </div>
                  <button className="auth-submit" type="submit" disabled={submitting}>
                    {submitting ? <span className="btn-spinner" /> : t('updatePassBtn')}
                  </button>
                </form>
              )}

              <p className="auth-switch-hint">
                <button type="button" className="link-btn" onClick={() => switchMode('login')}>
                  {t('backToLogin')}
                </button>
              </p>
            </div>
          )}
        </div>

        <p className="auth-footer">{t('footer')}</p>
      </div>
    </div>
  )
}

/* ── Password strength ── */
function PasswordStrength({ password, t }) {
  const strength = getStrength(password)
  const labels = ['', t('passWeak'), t('passMed'), t('passStrong'), t('passGreat')]
  const colors = ['', '#e74c3c', '#f39c12', '#2ecc71', '#27ae60']
  return (
    <div className="strength-wrapper">
      <div className="strength-bars">
        {[1, 2, 3, 4].map(i => (
          <div key={i} className="strength-bar" style={{ background: i <= strength ? colors[strength] : '#2a2a2a' }} />
        ))}
      </div>
      <span className="strength-label" style={{ color: colors[strength] }}>{labels[strength]}</span>
    </div>
  )
}
function getStrength(pw) {
  let s = 0
  if (pw.length >= 6) s++
  if (pw.length >= 10) s++
  if (/[A-Z]/.test(pw) || /[0-9]/.test(pw)) s++
  if (/[^A-Za-z0-9]/.test(pw)) s++
  return Math.min(s, 4)
}

/* ── Icons ── */
function ScissorsIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" />
      <line x1="20" y1="4" x2="8.12" y2="15.88" />
      <line x1="14.47" y1="14.48" x2="20" y2="20" />
      <line x1="8.12" y1="8.12" x2="12" y2="12" />
    </svg>
  )
}
function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" />
    </svg>
  )
}
function EyeOffIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  )
}
function CalendarIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  )
}
