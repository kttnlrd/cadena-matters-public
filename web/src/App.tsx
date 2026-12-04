import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { getSession, onSessionChange, signInMicrosoft, signOut } from './lib/auth'
import { Navigate, Route, Routes } from 'react-router-dom'
import NavMenu, { type MenuGroup } from './components/NavMenu'
import { configured } from './lib/client'
import { setGraphUser } from './lib/graph'
import { getCurrentStaff, type Staff } from './lib/db'
import { ErrorBox, StaffContext, errText } from './components/common'
import TimerWidget from './components/TimerWidget'
import { PenroseMark, ThemeToggle } from './components/HeaderBits'
import Matters from './pages/Matters'
import MatterPage from './pages/MatterPage'
import MyTime from './pages/MyTime'
import Trust from './pages/Trust'
import Billing from './pages/Billing'
import InvoicePage from './pages/InvoicePage'
import Finance from './pages/Finance'
import Setup from './pages/Setup'
import { NO_PERMS, PermsContext, canBill, getMyPermissions, type Perms } from './lib/perms'

export default function App() {
  // Microsoft sign-in (Supabase Azure provider). The staff row is linked to the
  // signed-in account by email; permissions come from the database.
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [staff, setStaff] = useState<Staff | null | undefined>(undefined)
  const [perms, setPerms] = useState<Perms>(NO_PERMS)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!configured) return
    void getSession().then(setSession)
    return onSessionChange(setSession)
  }, [])

  const userId = session?.user.id
  useEffect(() => {
    if (!userId) { setStaff(undefined); return }
    Promise.all([getCurrentStaff(), getMyPermissions()])
      .then(([s, p]) => { setPerms(p); setStaff(s) })
      .catch((e) => setError(errText(e)))
  }, [userId])

  useEffect(() => {
    setGraphUser(staff?.email ?? null)
  }, [staff])

  if (!configured) {
    return (
      <div className="center-page">
        <h1>Cadena Matters</h1>
        <div className="error">Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in web/.env, then restart the dev server.</div>
      </div>
    )
  }
  if (session === undefined) return <div className="center-page muted">Loading…</div>
  if (!session) {
    return (
      <div className="center-page">
        <h1>Cadena Matters</h1>
        <ErrorBox error={error} />
        <button className="primary" onClick={() => signInMicrosoft().catch((e) => setError(errText(e)))}>
          Sign in with Microsoft
        </button>
      </div>
    )
  }
  if (error) {
    return (
      <div className="center-page">
        <ErrorBox error={error} />
        <button onClick={() => void signOut()}>Sign out</button>
      </div>
    )
  }
  if (staff === undefined) return <div className="center-page muted">Loading…</div>
  if (staff === null) {
    return (
      <div className="center-page">
        <h1>Your account isn't set up yet</h1>
        <p className="muted">
          You are signed in as {session.user.email}, but there is no active staff record for that address.
          Ask an administrator to add you under Setup, Staff.
        </p>
        <button onClick={() => void signOut()}>Sign out</button>
      </div>
    )
  }

  const canTrust = perms.trust !== 'none'
  const canBilling = canBill(perms, 'read')
  return (
    <StaffContext.Provider value={staff}>
    <PermsContext.Provider value={perms}>
      <header className="app">
        <a className="brand" href="/" title="Back to the timesheet"><PenroseMark /><span>Cadena Matters</span></a>
        <a className="cx-link" href="/" onClick={() => goCadenaX('week')}>Timesheet</a>
        <a className="cx-link" href="/" onClick={() => goCadenaX('search')}>Matter search</a>
        {canBilling && <a className="cx-link" href="/" onClick={() => goCadenaX('billing')}>Billing worklist</a>}
        <NavMenu groups={menu(canBilling, canTrust, perms.finance)} />
        <span className="spacer" />
        <TimerWidget />
        <ThemeToggle />
        <span className="who">{staff.display_name}</span>
        <button type="button" className="link" onClick={() => void signOut()}>Sign out</button>
        {perms.setup && <NavMenu groups={[SETUP_MENU]} />}
      </header>
      <main>
        <Routes>
          <Route path="/" element={<Navigate to="/matters" replace />} />
          <Route path="/matters" element={<Matters />} />
          <Route path="/matters/:number" element={<MatterPage />} />
          <Route path="/time" element={<MyTime />} />
          <Route path="/trust" element={canTrust ? <Trust /> : <Navigate to="/matters" replace />} />
          <Route path="/billing" element={canBilling ? <Billing /> : <Navigate to="/matters" replace />} />
          <Route path="/billing/invoices/:id" element={canBilling ? <InvoicePage /> : <Navigate to="/matters" replace />} />
          <Route path="/finance/*" element={perms.finance ? <Finance /> : <Navigate to="/matters" replace />} />
          <Route path="/setup/*" element={perms.setup ? <Setup /> : <Navigate to="/matters" replace />} />
          <Route path="*" element={<Navigate to="/matters" replace />} />
        </Routes>
      </main>
    </PermsContext.Provider>
    </StaffContext.Provider>
  )
}

// Screen names: nouns, plural for lists, no "My" (screens default to you).
/** Open a CadenaX screen at "/": CadenaX starts on the page saved under localStorage "tab". */
function goCadenaX(route: string): void {
  try { localStorage.setItem('tab', JSON.stringify(route)) } catch { /* storage off: CadenaX opens on its default */ }
}

function menu(billing: boolean, trust: boolean, finance: boolean): MenuGroup[] {
  const g: MenuGroup[] = [
    { label: 'Matters', base: '/matters', items: [{ label: 'All matters', to: '/matters' }] },
  ]
  if (billing) g.push({ label: 'Billing', base: '/billing', items: [
    { label: 'Worklist', to: '/billing' },
    { label: 'Drafts', to: '/billing?tab=drafts' },
    { label: 'Invoices', to: '/billing?tab=invoices' },
  ] })
  if (trust) g.push({ label: 'Trust', base: '/trust', items: [
    { label: 'Transactions', to: '/trust' },
    { label: 'Reconciliation', to: '/trust#reconciliation' },
  ] })
  if (finance) g.push({ label: 'Finance', base: '/finance', items: [
    { label: 'Productivity', to: '/finance' },
    { label: 'Fee earners', to: '/finance?tab=earners' },
    { label: 'Billing target', to: '/finance?tab=target' },
    { label: 'Debtors', to: '/finance?tab=debtors' },
    { label: 'WIP and trust', to: '/finance?tab=wip' },
    { label: 'Realisation', to: '/finance?tab=realisation' },
    { label: 'Invoices and receipts', to: '/finance?tab=invoices' },
    { label: 'Weekly', to: '/finance?tab=weekly' },
  ] })
  return g
}

const SETUP_MENU: MenuGroup = {
  label: 'Setup', base: '/setup', icon: '⚙', title: 'Setup', items: [
    { label: 'Staff', to: '/setup/staff' },
    { label: 'Rates', to: '/setup/rates' },
    { label: 'Work types', to: '/setup/work-types' },
    { label: 'Leave', to: '/setup/leave' },
    { label: 'Permissions', to: '/setup/permissions' },
    { label: 'Firm', to: '/setup/firm' },
  ],
}
