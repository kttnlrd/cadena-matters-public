import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import StaffTab from '../components/setup/StaffTab'
import RatesTab from '../components/setup/RatesTab'
import WorkTypesTab from '../components/setup/WorkTypesTab'
import LeaveTab from '../components/setup/LeaveTab'
import PermissionsTab from '../components/setup/PermissionsTab'
import FirmTab from '../components/setup/FirmTab'

const TABS = [
  { path: 'staff', label: 'Staff' },
  { path: 'rates', label: 'Rates' },
  { path: 'work-types', label: 'Work types' },
  { path: 'leave', label: 'Leave' },
  { path: 'permissions', label: 'Permissions' },
  { path: 'firm', label: 'Firm' },
]

export default function Setup() {
  const nav = useNavigate()
  const { pathname } = useLocation()
  return (
    <>
      <h1>Setup</h1>
      <div className="tabs">
        {TABS.map((t) => (
          <button
            key={t.path}
            className={pathname.startsWith(`/setup/${t.path}`) ? 'active' : ''}
            onClick={() => nav(`/setup/${t.path}`)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <Routes>
        <Route index element={<Navigate to="staff" replace />} />
        <Route path="staff" element={<StaffTab />} />
        <Route path="rates" element={<RatesTab />} />
        <Route path="work-types" element={<WorkTypesTab />} />
        <Route path="leave" element={<LeaveTab />} />
        <Route path="permissions" element={<PermissionsTab />} />
        <Route path="firm" element={<FirmTab />} />
        <Route path="*" element={<Navigate to="staff" replace />} />
      </Routes>
    </>
  )
}
