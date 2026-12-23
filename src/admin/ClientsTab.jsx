import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { adminDeleteUser, adminUpdatePassword, adminCreateUser } from '../lib/adminApi'
import { useRealtime } from '../lib/useRealtime'
import { useConfirm } from '../context/ConfirmContext'
import { useLang } from '../context/LanguageContext'
import { useAuth } from '../context/AuthContext'

export function getAliasMap(userId) {
  try {
    return JSON.parse(localStorage.getItem(`client_aliases_${userId || 'default'}`) || '{}')
  } catch {
    return {}
  }
}

export function getClientDisplayName(userId, clientId, fallbackName = 'Client') {
  if (!clientId) return fallbackName
  const alias = getAliasMap(userId)[clientId]
  return alias || fallbackName
}

function saveAlias(userId, clientId, aliasName) {
  const map = getAliasMap(userId)
  if (aliasName) {
    map[clientId] = aliasName
  } else {
    delete map[clientId]
  }
  localStorage.setItem(`client_aliases_${userId || 'default'}`, JSON.stringify(map))
}

export default function ClientsTab() {
  const { user } = useAuth()
  const { askConfirm } = useConfirm()
  const { lang } = useLang()
  const isAr = lang === 'ar'
  const [clients, setClients] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch]   = useState('')
  const [filter, setFilter]   = useState('all')
  const [sheet, setSheet]     = useState(null)

  useEffect(() => { fetchClients() }, [])

  useRealtime('profiles', {}, (payload) => {
    if (payload.new?.role === 'client') {
      if (payload.eventType === 'INSERT') setClients(prev => [payload.new, ...prev])
      if (payload.eventType === 'UPDATE') setClients(prev => prev.map(c => c.id === payload.new.id ? { ...c, ...payload.new } : c))
    }
    if (payload.eventType === 'DELETE' && payload.old) setClients(prev => prev.filter(c => c.id !== payload.old.id))
  })

  async function fetchClients() {
    setLoading(true)
    const { data } = await supabase
      .from('profiles')
      .select('id, name, phone, avatar_url, created_at, client_code, loyalty_cuts, total_cuts')
      .eq('role', 'client')
      .order('created_at', { ascending: false })
    // Fetch last-visit data from transactions
    const { data: txns } = await supabase
      .from('transactions')
      .select('client_id, created_at')
      .order('created_at', { ascending: false })

    // Build a map: clientId → { lastVisit, visitCount }
    const visitMap = {}
    for (const t of (txns || [])) {
      if (!visitMap[t.client_id]) {
        visitMap[t.client_id] = { lastVisit: t.created_at, count: 0 }
      }
      visitMap[t.client_id].count++
    }

    const aliases = getAliasMap(user?.id)
    setClients((data || []).map(c => ({
      ...c,
      name: aliases[c.id] || c.name,
      _lastVisit: visitMap[c.id]?.lastVisit || null,
      _visitCount: visitMap[c.id]?.count || 0,
    })))
    setLoading(false)
  }

  async function handleDelete(client) {
    const confirmed = await askConfirm({
      title: 'حذف حساب العميل',
      message: `هل أنت متأكد من رغبتك في حذف حساب "${client.name}" نهائياً؟\nلا يمكن التراجع عن هذه الخطوة.`,
      confirmText: 'نعم، حذف الحساب',
      cancelText: 'إلغاء',
      type: 'danger',
    })
    if (!confirmed) return
    const { error } = await adminDeleteUser(client.id)
    if (error) { alert(error); return }
    setClients(prev => prev.filter(c => c.id !== client.id))
  }

  function onUpdated(updated) {
    setClients(prev => prev.map(c => c.id === updated.id ? { ...c, ...updated } : c))
    setSheet(null)
  }

  const searched = clients.filter(c =>
    c.name?.toLowerCase().includes(search.toLowerCase()) ||
    c.phone?.includes(search)
  )

  const filtered = searched.filter(c => {
    if (filter === 'booked')    return c._booked
    if (filter === 'notbooked') return !c._booked
    return true
  })

  return (
    <div className="clients-page" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="page-header">
        <h2 className="page-title">{isAr ? 'العملاء' : 'Clients'}</h2>
        <div style={{ display:'flex', alignItems:'center', gap:'0.6rem' }}>
          <span className="clients-count">{clients.length} {isAr ? 'عملاء' : 'clients'}</span>
          <button className="add-btn" style={{ fontSize:'0.78rem', padding:'0.4rem 0.8rem' }}
            onClick={() => setSheet({ type: 'add' })}>
            <PlusIcon /> {isAr ? 'إضافة عميل' : 'Add Client'}
          </button>
        </div>
      </div>

      {/* Search */}
      <div className="search-bar" style={{ direction: isAr ? 'rtl' : 'ltr' }}>
        {isAr && <SearchIcon />}
        <input
          className="search-input"
          dir={isAr ? 'rtl' : 'ltr'}
          style={{ textAlign: isAr ? 'right' : 'left', direction: isAr ? 'rtl' : 'ltr', unicodeBidi: 'plaintext' }}
          placeholder={isAr ? 'ابحث بالاسم أو الهاتف...' : 'Search by name or phone...'}
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        {!isAr && <SearchIcon />}
      </div>

      {/* Filter pills */}
      <div className="cl-filter-row">
        {[['all', isAr ? 'الكل' : 'All'], ['booked', isAr ? 'محجوز' : 'Booked'], ['notbooked', isAr ? 'غير محجوز' : 'Not Booked']].map(([val, label]) => (
          <button key={val} className={`cl-filter-pill ${filter === val ? 'active' : ''}`}
            onClick={() => setFilter(val)}>{label}</button>
        ))}
      </div>

      {loading ? (
        <div className="sk-wrapper" style={{ gap: '0.75rem' }}>
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="sk-block" style={{ height: 68, borderRadius: 14 }} />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="empty-state">
          <UsersIconLg />
          <p>{search ? (isAr ? 'لا توجد نتائج' : 'No results found') : (isAr ? 'لا يوجد عملاء مسجلون بعد' : 'No registered clients yet')}</p>
        </div>
      ) : (
        <>
          {filtered.map(c => (
            <ClientCard key={c.id} client={c}
              onTap={() => setSheet({ type: 'edit', client: c })}
              onDelete={() => handleDelete(c)} />
          ))}
          <p className="cl-hint">
            {isAr ? 'اسحب البطاقة لحذف العميل · اضغط لعرض التفاصيل' : 'Swipe card to delete client · Tap for details'}
          </p>
        </>
      )}

      {sheet?.type === 'edit' && (
        <ClientSheet client={sheet.client} onClose={() => setSheet(null)} onUpdated={onUpdated} />
      )}
      {sheet?.type === 'add' && (
        <AddClientSheet
          onClose={() => setSheet(null)}
          onAdded={(newClient) => {
            setClients(prev => [newClient, ...prev])
            setSheet(null)
          }}
        />
      )}
    </div>
  )
}

function ClientCard({ client, onTap, onDelete }) {
  const { lang } = useLang()
  const isAr = lang === 'ar'
  const [booked, setBooked] = useState(false)
  const initial = client.name?.trim()[0]?.toUpperCase() || '?'

  useEffect(() => { checkBooking() }, [])

  async function checkBooking() {
    const { count } = await supabase
      .from('appointments')
      .select('id', { count: 'exact', head: true })
      .eq('client_id', client.id)
      .in('status', ['pending', 'confirmed'])
      .gte('scheduled_at', new Date().toISOString())
    setBooked(count > 0)
    // Update parent with booked status so filter works
    client._booked = count > 0
  }

  function formatLastVisit(iso) {
    if (!iso) return isAr ? 'لا زيارات بعد' : 'No visits yet'
    const d = new Date(iso)
    return isAr
      ? `آخر زيارة ${d.getDate()} ${['يناير','فبراير','مارس','إبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'][d.getMonth()]}`
      : `Last visit ${d.getDate()} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()]}`
  }

  return (
    <div className="cl-card" dir="ltr" style={{ flexDirection: 'row-reverse' }} onClick={onTap}>
      {/* Right: avatar */}
      <div className="cl-avatar" style={{ overflow: 'hidden' }}>
        {client.avatar_url ? (
          <img src={client.avatar_url} alt={client.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        ) : (
          initial
        )}
      </div>

      {/* Center: info */}
      <div className="cl-info" style={{ textAlign: isAr ? 'right' : 'left', alignItems: isAr ? 'flex-end' : 'flex-start' }}>
        <span className="cl-name">{client.name}</span>
        <span className="cl-phone" dir="ltr" style={{ textAlign: isAr ? 'right' : 'left', whiteSpace: 'nowrap' }}>{client.phone}</span>
        <span className="cl-visit">
          {formatLastVisit(client._lastVisit)}
          {client._visitCount > 0 && (isAr ? ` · ${client._visitCount} زيارات` : ` · ${client._visitCount} ${client._visitCount === 1 ? 'visit' : 'visits'}`)}
        </span>
      </div>

      {/* Left/Right: badge + arrow */}
      <div className="cl-left" style={{ alignItems: isAr ? 'flex-start' : 'flex-end' }}>
        <span className={`cl-badge ${booked ? 'booked' : 'free'}`} style={{ whiteSpace: 'nowrap' }}>
          {booked ? (isAr ? 'محجوز ✓' : 'Booked ✓') : (isAr ? 'غير محجوز' : 'Not Booked')}
        </span>
        <span className="cl-arrow">{isAr ? '‹' : '›'}</span>
      </div>
    </div>
  )
}

function ClientSheet({ client, onClose, onUpdated }) {
  const { user } = useAuth()
  const { askConfirm } = useConfirm()
  const [name, setName]         = useState(client.name || '')
  const { lang } = useLang()
  const isAr = lang === 'ar'
  const [password, setPassword] = useState('')
  const [showCurrentPw, setShowCurrentPw] = useState(false)
  const [saving, setSaving]     = useState(false)
  const [error, setError]       = useState('')

  async function handleSave() {
    setError('')
    if (!name.trim()) { setError('أدخل الاسم'); return }
    if (password.length > 0 && password.length < 6) { setError('كلمة المرور 6 أحرف على الأقل'); return }

    const ok = await askConfirm({
      title: isAr ? 'حفظ تعديلات العميل' : 'Save Client Changes',
      message: isAr
        ? `هل أنت متأكد من حفظ التعديلات على حساب "${client.name}"؟`
        : `Are you sure you want to save changes to "${client.name}"?`,
      confirmText: isAr ? 'نعم، حفظ التعديل' : 'Yes, Save',
      cancelText: isAr ? 'إلغاء' : 'Cancel',
      type: 'warning',
    })
    if (!ok) return

    setSaving(true)
    if (name.trim() !== client.name) {
      saveAlias(user?.id, client.id, name.trim())
    }
    if (password.length >= 6) {
      const { error: pwErr } = await adminUpdatePassword(client.id, password)
      if (pwErr) { setError(pwErr); setSaving(false); return }
    }
    onUpdated({ id: client.id, name: name.trim() })
  }

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-sheet" dir={isAr ? 'rtl' : 'ltr'}>
        <div className="sheet-handle" />
        <div className="sheet-title">{isAr ? 'تعديل بيانات العميل' : 'Edit Client'}</div>
        {error && <div className="sheet-error">{error}</div>}
        <div className="sheet-field">
          <label className="sheet-label">{isAr ? 'الاسم' : 'Name'}</label>
          <input className="sheet-input" value={name} onChange={e => setName(e.target.value)} />
        </div>
        <div className="sheet-field">
          <label className="sheet-label">{isAr ? 'رقم الهاتف' : 'Phone Number'}</label>
          <input className="sheet-input" value={client.phone} disabled style={{ opacity: 0.4 }} dir="ltr" />
        </div>
        <div className="sheet-field">
          <label className="sheet-label">{isAr ? 'كود العميل' : 'Client Code'}</label>
          <input className="sheet-input" value={client.client_code || '—'} disabled style={{ opacity: 0.6 }} dir="ltr" />
        </div>
        <div className="sheet-field">
          <label className="sheet-label">{isAr ? 'تقدم بطاقة الولاء (السلسلة)' : 'Loyalty Card Progress (Streak)'}</label>
          <input
            className="sheet-input"
            value={isAr
              ? `${client.loyalty_cuts ?? 0} / 10 قصات (الإجمالي: ${client.total_cuts ?? 0})`
              : `${client.loyalty_cuts ?? 0} / 10 cuts (Total: ${client.total_cuts ?? 0})`}
            disabled
            style={{ opacity: 0.7 }}
          />
        </div>
        <div className="sheet-field">
          <label className="sheet-label">{isAr ? 'كلمة المرور الحالية' : 'Current Password'}</label>
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <input
              className="sheet-input"
              type={showCurrentPw ? 'text' : 'password'}
              value={client.plain_password || '••••••••'}
              readOnly
              disabled
              style={{ opacity: 0.7, paddingInlineEnd: '2.5rem' }}
              dir="ltr"
            />
            <button
              type="button"
              onClick={() => setShowCurrentPw(v => !v)}
              title={showCurrentPw ? 'Hide' : 'Show'}
              style={{
                position: 'absolute',
                insetInlineEnd: '0.65rem',
                background: 'none',
                border: 'none',
                color: '#888',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 4,
              }}
            >
              {showCurrentPw ? (
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                  <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                  <line x1="1" y1="1" x2="23" y2="23" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
            </button>
          </div>
        </div>
        <div className="sheet-field">
          <label className="sheet-label">{isAr ? 'كلمة المرور الجديدة (اختياري)' : 'New Password (Optional)'}</label>
          <input className="sheet-input" type="password" placeholder="••••••••" value={password} onChange={e => setPassword(e.target.value)} dir="ltr" />
        </div>
        <div className="sheet-actions">
          <button className="sheet-cancel" onClick={onClose}>{isAr ? 'إلغاء' : 'Cancel'}</button>
          <button className="sheet-save" onClick={handleSave} disabled={saving}>
            {saving ? <span className="btn-spinner" /> : (isAr ? 'حفظ' : 'Save')}
          </button>
        </div>
      </div>
    </div>
  )
}

function AddClientSheet({ onClose, onAdded }) {
  const { askConfirm } = useConfirm()
  const [name, setName]       = useState('')
  const [phone, setPhone]     = useState('')
  const { lang } = useLang()
  const isAr = lang === 'ar'
  const [password, setPassword] = useState('')
  const [showCurrentPw, setShowCurrentPw] = useState(false)
  const [saving, setSaving]   = useState(false)
  const [error, setError]     = useState('')

  async function handleAdd() {
    setError('')
    if (!name.trim())          { setError('أدخل الاسم'); return }
    if (!phone.trim())         { setError('أدخل رقم الهاتف'); return }
    if (password.length < 6)   { setError('كلمة المرور 6 أحرف على الأقل'); return }

    const ok = await askConfirm({
      title: 'إضافة عميل جديد',
      message: `هل أنت متأكد من إنشاء حساب جديد للعميل "${name.trim()}" برقم الهاتف ${phone.trim()}؟`,
      confirmText: 'نعم، إضافة العميل',
      cancelText: 'تراجع',
      type: 'warning',
    })
    if (!ok) return

    setSaving(true)

    const { user: authUser, error: createErr } = await adminCreateUser({
      phone: phone.trim(),
      password,
      name: name.trim(),
      role: 'client',
    })
    if (createErr) { setError(createErr); setSaving(false); return }

    // Wait for trigger to create profile
    await new Promise(r => setTimeout(r, 700))
    const { data: profile } = await supabase
      .from('profiles')
      .select('id, name, phone, created_at')
      .eq('id', authUser.id)
      .single()

    onAdded(profile || { id: authUser.id, name: name.trim(), phone: phone.trim(), created_at: new Date().toISOString() })
  }

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-sheet">
        <div className="sheet-handle" />
        <div className="sheet-title">إضافة عميل جديد</div>
        {error && <div className="sheet-error">{error}</div>}
        <div className="sheet-field">
          <label className="sheet-label">الاسم *</label>
          <input className="sheet-input" placeholder="اسم العميل" value={name} onChange={e => setName(e.target.value)} />
        </div>
        <div className="sheet-field">
          <label className="sheet-label">رقم الهاتف *</label>
          <input className="sheet-input" placeholder="01xxxxxxxxx" value={phone}
            onChange={e => setPhone(e.target.value)} type="tel" inputMode="numeric"
            dir="ltr" style={{ textAlign: 'right' }} />
        </div>
        <div className="sheet-field">
          <label className="sheet-label">كلمة المرور *</label>
          <input className="sheet-input" placeholder="6 أحرف على الأقل" type="password"
            value={password} onChange={e => setPassword(e.target.value)} />
        </div>
        <div className="sheet-actions">
          <button className="sheet-cancel" onClick={onClose}>إلغاء</button>
          <button className="sheet-save" onClick={handleAdd} disabled={saving}>
            {saving ? <span className="btn-spinner" /> : 'إنشاء الحساب'}
          </button>
        </div>
      </div>
    </div>
  )
}

function PlusIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" style={{width:14,height:14}}><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg> }
function SearchIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg> }
function UsersIconLg() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ width: 48, height: 48, opacity: 0.2 }}><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg> }
