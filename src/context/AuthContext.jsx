import { createContext, useContext, useState, useEffect, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { checkAuthRateLimit } from '../lib/rateLimit'
import {
  saveUserAuth,
  getSavedUserAuth,
  isAutoLoginEnabled,
  setAutoLoginEnabled,
} from '../lib/savedAuth'

// Admin is identified by phone number — not a separate Supabase role in auth
const ADMIN_PHONE = '01288894721'

// We store phone as a fake email so Supabase email auth works
function phoneToEmail(phone) {
  return `${phone.replace(/\s/g, '')}@sonsbarber.app`
}

const AuthContext = createContext(null)

const CACHED_USER_KEY = 'sons_barber_user'

function loadCachedUser() {
  try {
    const raw = localStorage.getItem(CACHED_USER_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function saveCachedUser(u) {
  try {
    if (u) {
      localStorage.setItem(CACHED_USER_KEY, JSON.stringify(u))
    } else {
      localStorage.removeItem(CACHED_USER_KEY)
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function AuthProvider({ children }) {
  const [user, setUserState] = useState(() => loadCachedUser()) // { id, name, phone, email, role }
  const [loading, setLoading] = useState(() => !loadCachedUser()) // true while session is being restored if no cache
  const [error, setError] = useState('')
  const userRef = useRef(user)

  function setUser(updater) {
    setUserState(prev => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      userRef.current = next
      saveCachedUser(next)
      return next
    })
  }

  // Keep Supabase auto-refresh aligned with app/tab visibility (important for Capacitor & mobile browsers)
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        supabase.auth.startAutoRefresh()
      } else {
        supabase.auth.stopAutoRefresh()
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [])

  // Restore session on mount
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) {
        fetchProfile(session.user.id)
      } else if (isAutoLoginEnabled()) {
        const saved = getSavedUserAuth()
        if (saved?.phone && saved?.password) {
          login(saved.phone, saved.password)
        } else {
          setUser(null)
          setLoading(false)
        }
      } else {
        setUser(null)
        setLoading(false)
      }
    }).catch(() => {
      setLoading(false)
    })

    const { data: listener } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (session?.user) {
        // If user is already loaded and matches current session, avoid blank flickers
        if (userRef.current?.id !== session.user.id) {
          await fetchProfile(session.user.id)
        }
      } else if (event === 'SIGNED_OUT') {
        setUser(null)
        setLoading(false)
      }
    })

    return () => listener.subscription.unsubscribe()
  }, [])

  // Live profile updates — loyalty/cuts refresh automatically after checkout
  useEffect(() => {
    if (!user?.id) return
    const channel = supabase
      .channel('profile-live')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${user.id}` }, (payload) => {
        if (payload.new) {
          setUser(prev => ({
            ...prev,
            total_cuts:   payload.new.total_cuts   ?? prev.total_cuts,
            loyalty_cuts: payload.new.loyalty_cuts ?? prev.loyalty_cuts,
            name:         payload.new.name         ?? prev.name,
            bio:          payload.new.bio          ?? prev.bio,
            avatar_url:   payload.new.avatar_url   ?? prev.avatar_url,
            avatarUrl:    payload.new.avatar_url   ?? prev.avatarUrl,
            instagramUrl: payload.new.instagram_url?? prev.instagramUrl,
            tiktokUrl:    payload.new.tiktok_url   ?? prev.tiktokUrl,
            whatsappPhone:payload.new.whatsapp_phone?? prev.whatsappPhone,
          }))
        }
      })
      .subscribe()

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        fetchProfile(user.id)
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)

    return () => {
      supabase.removeChannel(channel)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [user?.id])

  async function fetchProfile(userId) {
    try {
      const { data, error: err } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .single()

      if (data) {
        const resolvedRole = data.role || (data.phone === ADMIN_PHONE ? 'admin' : 'client')
        if (getSavedUserAuth()) {
          saveUserAuth({
            role: resolvedRole,
            name: data.name || 'عميل',
            email: data.email || '',
          })
        }
        setUser({
          id:           data.id,
          name:         data.name || 'عميل',
          phone:        data.phone,
          email:        data.email || '',
          role:         resolvedRole,
          is_admin_barber: Boolean(data.is_admin_barber),
          avatar_url:   data.avatar_url,
          avatarUrl:    data.avatar_url,
          bio:          data.bio,
          instagramUrl: data.instagram_url,
          tiktokUrl:    data.tiktok_url,
          whatsappPhone:data.whatsapp_phone,
          client_code:  data.client_code,
          total_cuts:   data.total_cuts  ?? 0,
          loyalty_cuts: data.loyalty_cuts ?? 0,
        })
      } else if (err) {
        console.warn('Profile fetch warning:', err)
        // Fallback profile if profile row is still being populated
        const { data: userData } = await supabase.auth.getUser()
        const meta = userData?.user?.user_metadata || {}
        setUser({
          id: userId,
          name: meta.name || 'عميل',
          phone: meta.phone || '',
          email: meta.email || '',
          role: meta.role || (meta.phone === ADMIN_PHONE ? 'admin' : 'client'),
          total_cuts: 0,
          loyalty_cuts: 0,
        })
      }
    } catch (e) {
      console.error('fetchProfile error:', e)
    } finally {
      setLoading(false)
    }
  }

  async function login(phone, password) {
    setError('')
    const cleanPhone = phone.replace(/\s/g, '')

    // Rate limit: max 5 login attempts per 15 minutes per phone
    const rl = checkAuthRateLimit(cleanPhone)
    if (!rl.allowed) {
      setError(`تم تجاوز الحد المسموح به. انتظر ${rl.resetIn} دقيقة قبل المحاولة مرة أخرى`)
      return false
    }

    setLoading(true)
    let email = phoneToEmail(cleanPhone)
    const { data: resolvedEmail } = await supabase.rpc('get_email_by_phone', {
      p_phone: cleanPhone,
    })
    if (resolvedEmail) {
      email = resolvedEmail
    }

    const { data: authData, error: err } = await supabase.auth.signInWithPassword({ email, password })
    if (err) {
      setError('errPhonePass')
      setLoading(false)
      return false
    }

    // Save credentials globally from first login for all roles (client, barber, admin)
    saveUserAuth({ phone: cleanPhone, password })

    if (authData?.user) {
      await fetchProfile(authData.user.id)
    } else {
      setLoading(false)
    }
    return true
  }

  async function signup({ name, phone, email, password }) {
    setError('')
    const cleanPhone = phone.replace(/\s/g, '')
    const cleanEmail = email.trim().toLowerCase()

    // Rate limit: max 5 signup attempts per 15 minutes per phone
    const rl = checkAuthRateLimit(cleanPhone)
    if (!rl.allowed) {
      setError(`تم تجاوز الحد المسموح به. انتظر ${rl.resetIn} دقيقة قبل المحاولة مرة أخرى`)
      return false
    }

    // Check if phone number is already registered
    const { data: existingEmail } = await supabase.rpc('get_email_by_phone', {
      p_phone: cleanPhone,
    })
    if (existingEmail) {
      setError('errPhoneUsed')
      return false
    }

    // Determine role — admin phone gets admin role
    const role = cleanPhone === ADMIN_PHONE ? 'admin' : 'client'

    const { error: err } = await supabase.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        data: { name, phone: cleanPhone, email: cleanEmail, role },
      },
    })

    if (err) {
      console.error('Signup error:', err)
      if (err.message.includes('already registered') || err.message.includes('already been registered')) {
        setError('errEmailUsed')
      } else if (err.message.includes('Password should be')) {
        setError('errMinPass')
      } else {
        setError(err.message)
      }
      return false
    }
    return true
  }

  async function sendResetCode(email) {
    setError('')
    const cleanEmail = email.trim().toLowerCase()
    const rl = checkAuthRateLimit(`reset:${cleanEmail}`)
    if (!rl.allowed) {
      setError(`تم تجاوز الحد المسموح به. انتظر ${rl.resetIn} دقيقة قبل المحاولة مرة أخرى`)
      return false
    }

    const { error: err } = await supabase.auth.resetPasswordForEmail(cleanEmail)
    if (err) {
      console.error('Reset email error:', err)
      setError('errResetSend')
      return false
    }
    return true
  }

  async function verifyResetCode(email, code) {
    setError('')
    const cleanEmail = email.trim().toLowerCase()
    const { error: err } = await supabase.auth.verifyOtp({
      email: cleanEmail,
      token: code.trim(),
      type: 'recovery',
    })
    if (err) {
      console.error('Verify OTP error:', err)
      setError('errInvalidCode')
      return false
    }
    return true
  }

  async function updatePassword(newPassword, email) {
    setError('')
    const { data, error: err } = await supabase.auth.updateUser({ password: newPassword })
    if (err) {
      console.error('Update password error:', err)
      if (err.message.includes('Password should be')) {
        setError('errMinPass')
      } else {
        setError(err.message)
      }
      return false
    }
    if (getSavedUserAuth()) {
      saveUserAuth({ password: newPassword })
    }
    const targetEmail = (email || data?.user?.email || '').trim().toLowerCase()
    if (targetEmail) {
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: targetEmail,
        password: newPassword,
      })
      if (signInErr) {
        console.error('Auto sign-in after password update error:', signInErr)
      }
    }
    return true
  }

  async function logout() {
    setAutoLoginEnabled(false)
    await supabase.auth.signOut({ scope: 'local' })
    setUser(null)
    setError('')
  }

  return (
    <AuthContext.Provider value={{ user, loading, error, setError, login, signup, logout, sendResetCode, verifyResetCode, updatePassword }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext) || { user: null, loading: true }
}
