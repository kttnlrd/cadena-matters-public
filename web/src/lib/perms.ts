import { createContext, useContext } from 'react'
import { supabase } from './client'

/** What the signed-in person may do; computed in the database by my_permissions(). */
export type Perms = {
  billing: 'none' | 'read' | 'prepare' | 'post'
  trust: 'none' | 'read' | 'post'
  finance: boolean
  others_time: boolean
  setup: boolean
}

export const NO_PERMS: Perms = { billing: 'none', trust: 'none', finance: false, others_time: false, setup: false }

export async function getMyPermissions(): Promise<Perms> {
  const { data, error } = await supabase.rpc('my_permissions')
  if (error) throw error
  return data as Perms
}

const order = ['none', 'read', 'prepare', 'post'] as const
export function canBill(p: Perms, level: Perms['billing']): boolean {
  return order.indexOf(p.billing) >= order.indexOf(level)
}

export const PermsContext = createContext<Perms>(NO_PERMS)
export const usePerms = () => useContext(PermsContext)
