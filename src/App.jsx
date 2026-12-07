import { useState, useEffect, lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
const AuthPage = lazy(() => import('./pages/AuthPage'))
const AdminPage = lazy(() => import('./pages/AdminPage'))
const ClientPage = lazy(() => import('./pages/ClientPage'))
const BarberPage = lazy(() => import('./pages/BarberPage'))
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
          <AppRoutes />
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
