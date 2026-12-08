import { useState, useEffect, lazy, Suspense, Component } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import AuthPage from './pages/AuthPage'
import AdminPage from './pages/AdminPage'
import ClientPage from './pages/ClientPage'
import BarberPage from './pages/BarberPage'
import LanguagePicker from './pages/LanguagePicker'
import { AuthProvider, useAuth } from './context/AuthContext'
import { LanguageProvider, useLang } from './context/LanguageContext'
import { ConfirmProvider } from './context/ConfirmContext'
import LoadingScreen from './components/LoadingScreen'
import NoInternetModal from './components/NoInternetModal'
import IosInstallPrompt from './components/IosInstallPrompt'
import IosPushPrompt from './components/IosPushPrompt'
import { initPushNotifications } from './lib/nativeNotification'
import './styles/spinner.css'

class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false }
  }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error) {
    const msg = (error?.message || '').toLowerCase()
    const isChunkError =
      error?.name === 'ChunkLoadError' ||
      msg.includes('failed to fetch dynamically imported module') ||
      msg.includes('error loading dynamically imported module') ||
      msg.includes('importing a module script failed')

    if (isChunkError && !sessionStorage.getItem('chunk_reload_attempted')) {
      sessionStorage.setItem('chunk_reload_attempted', '1')
      window.location.reload()
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          minHeight: '100dvh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '16px',
          padding: '24px',
          background: '#0a0a0a',
          color: '#fff',
          textAlign: 'center',
        }}>
          <p style={{ margin: 0, fontSize: '16px', opacity: 0.9 }}>
            Something went wrong while loading this page.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              padding: '10px 20px',
              borderRadius: '10px',
              border: 'none',
              background: '#d4af37',
              color: '#0a0a0a',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Reload
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

function ProtectedRoute({ children, role }) {
  const { user } = useAuth()
  if (!user) return <Navigate to="/" replace />
  if (role && user.role !== role) {
    if (user.role === 'admin') return <Navigate to="/admin" replace />
    if (user.role === 'barber') return <Navigate to="/barber" replace />
    return <Navigate to="/client" replace />
  }
  return children
}

function AppRoutes() {
  const { user, loading } = useAuth()
  const { syncLangFromProfile } = useLang()

  // Sync language from DB when user logs in safely in an effect
  useEffect(() => {
    if (user?.id) {
      syncLangFromProfile(user.id)
      initPushNotifications(user.id)
    }
  }, [user?.id])

  if (loading) {
    return <LoadingScreen />
  }

  function homeRedirect() {
    if (!user) return <AuthPage />
    if (user.role === 'admin') return <Navigate to="/admin" replace />
    if (user.role === 'barber') return <Navigate to="/barber" replace />
    return <Navigate to="/client" replace />
  }

  return (
    <Suspense fallback={<LoadingScreen />}>
      <Routes>
        <Route path="/" element={homeRedirect()} />
        <Route path="/admin/*" element={<ProtectedRoute role="admin"><AdminPage /></ProtectedRoute>} />
        <Route path="/client/*" element={<ProtectedRoute role="client"><ClientPage /></ProtectedRoute>} />
        <Route path="/barber/*" element={<ProtectedRoute role="barber"><BarberPage /></ProtectedRoute>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  )
}

function AppWithLangCheck() {
  // Show language picker only once — if no lang stored yet
  const hasLang = localStorage.getItem('lang')
  const [pickerDone, setPickerDone] = useState(!hasLang ? false : true)

  if (!pickerDone) {
    return <LanguagePicker onDone={() => setPickerDone(true)} />
  }

  return (
    <AuthProvider>
      <ConfirmProvider>
        <BrowserRouter>
          <ErrorBoundary>
            <AppRoutes />
          </ErrorBoundary>
        </BrowserRouter>
        <NoInternetModal />
        <IosInstallPrompt />
        <IosPushPrompt />
      </ConfirmProvider>
    </AuthProvider>
  )
}

export default function App() {
  return (
    <LanguageProvider>
      <AppWithLangCheck />
    </LanguageProvider>
  )
}
