import { supabase } from './client'
import type { Role } from './db'

function fail(error: { message: string } | null): asserts error is null {
  if (error) throw new Error(error.message)
}
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v))

export interface StaffFull {
  id: string
  email: string
  display_name: string
  initials: string
  role: Role
  default_rate: number
  target_hours_per_day: number
  billing_target_annual: number | null
  active: boolean
}

export type StaffPatch = Omit<StaffFull, 'id'>

const staffRow = (r: any): StaffFull => ({
  ...r,
  default_rate: Number(r.default_rate),
  target_hours_per_day: Number(r.target_hours_per_day),
  billing_target_annual: n(r.billing_target_annual),
})

export async function listAllStaff(): Promise<StaffFull[]> {
  const { data, error } = await supabase.from('staff').select('*').order('active', { ascending: false }).order('display_name')
  fail(error)
  return (data ?? []).map(staffRow)
}

export async function addStaff(p: StaffPatch): Promise<void> {
  const { error } = await supabase.from('staff').insert({ ...p, email: p.email.trim().toLowerCase() })
  fail(error)
}

export async function updateStaff(id: string, p: StaffPatch): Promise<void> {
  const { data, error } = await supabase
    .from('staff')
    .update({ ...p, email: p.email.trim().toLowerCase() })
    .eq('id', id)
    .select('id')
  fail(error)
  if (!data?.length) throw new Error('Not allowed to edit staff')
}

// ---------------------------------------------------------------- matter rates
export interface MatterRate {
  matter_id: string
  staff_id: string
  rate: number
}
export async function listMatterRates(matterId: string): Promise<MatterRate[]> {
  const { data, error } = await supabase.from('matter_rates').select('*').eq('matter_id', matterId)
  fail(error)
  return (data ?? []).map((r: any) => ({ ...r, rate: Number(r.rate) }))
}
export async function setMatterRate(matterId: string, staffId: string, rate: number): Promise<void> {
  const { error } = await supabase.from('matter_rates').upsert({ matter_id: matterId, staff_id: staffId, rate })
  fail(error)
}
export async function deleteMatterRate(matterId: string, staffId: string): Promise<void> {
  const { error } = await supabase.from('matter_rates').delete().eq('matter_id', matterId).eq('staff_id', staffId)
  fail(error)
}

// ---------------------------------------------------------------- work types
export interface WorkType {
  code: string
  name: string
  chargeable: boolean
  active: boolean
}
export async function listWorkTypes(): Promise<WorkType[]> {
  const { data, error } = await supabase.from('work_types').select('*').order('code')
  fail(error)
  return data as WorkType[]
}
export async function addWorkType(w: WorkType): Promise<void> {
  const { error } = await supabase.from('work_types').insert(w)
  fail(error)
}
export async function updateWorkType(code: string, p: Omit<WorkType, 'code'>): Promise<void> {
  const { data, error } = await supabase.from('work_types').update(p).eq('code', code).select('code')
  fail(error)
  if (!data?.length) throw new Error('Not allowed to edit work types')
}

// ---------------------------------------------------------------- leave
export type LeaveKind = 'annual' | 'personal' | 'public_holiday' | 'other'
export interface Leave {
  id: string
  staff_id: string
  starts_on: string
  ends_on: string
  kind: LeaveKind
  note: string
}
export async function listLeave(): Promise<Leave[]> {
  const { data, error } = await supabase.from('staff_leave').select('*').order('starts_on')
  fail(error)
  return data as Leave[]
}
export async function addLeave(l: Omit<Leave, 'id'>): Promise<void> {
  const { error } = await supabase.from('staff_leave').insert(l)
  fail(error)
}
export async function deleteLeave(id: string): Promise<void> {
  const { data, error } = await supabase.from('staff_leave').delete().eq('id', id).select('id')
  fail(error)
  if (!data?.length) throw new Error('Not allowed to delete this leave entry')
}

// ---------------------------------------------------------------- permissions
export interface StaffPerm {
  staff_id: string
  billing: 'none' | 'read' | 'prepare' | 'post' | null
  trust: 'none' | 'read' | 'post' | null
  finance: boolean | null
  others_time: boolean | null
  setup: boolean | null
}
export async function listPermissions(): Promise<StaffPerm[]> {
  const { data, error } = await supabase.from('staff_permissions').select('*')
  fail(error)
  return data as StaffPerm[]
}
export async function savePermissions(p: StaffPerm): Promise<void> {
  const { error } = await supabase.from('staff_permissions').upsert(p)
  fail(error)
}

/** Mirrors perm() in the database: what a role gets when no override is set. */
export function roleDefault(role: Role): Omit<StaffPerm, 'staff_id'> {
  if (role === 'admin') return { billing: 'post', trust: 'post', finance: true, others_time: true, setup: true }
  return {
    billing: role === 'accounts' ? 'post' : role === 'fee_earner' ? 'prepare' : 'read',
    trust: role === 'accounts' ? 'post' : 'read',
    finance: role === 'accounts',
    others_time: role === 'accounts',
    setup: false,
  }
}
