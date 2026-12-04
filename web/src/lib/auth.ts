import type { Session } from '@supabase/supabase-js'
import { NO_AUTH, supabase } from './client'

/** Stands in for a session in the demo build (VITE_NO_AUTH=1), which has no sign-in. */
export const DEMO_SESSION = { user: { id: 'demo', email: 'demo' } } as unknown as Session

/** Microsoft sign-in through Supabase's Azure provider. Graph (SharePoint) tokens come separately from MSAL. */
export async function signInMicrosoft(): Promise<void> {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'azure',
    options: { scopes: 'openid email profile offline_access', redirectTo: window.location.origin + window.location.pathname },
  })
  if (error) throw error
}

export async function signOut(): Promise<void> {
  if (NO_AUTH) return
  await supabase.auth.signOut()
}

export async function getSession(): Promise<Session | null> {
  if (NO_AUTH) return DEMO_SESSION
  const { data } = await supabase.auth.getSession()
  return data.session
}

export function onSessionChange(cb: (s: Session | null) => void): () => void {
  if (NO_AUTH) return () => {}
  const { data } = supabase.auth.onAuthStateChange((_event, session) => cb(session))
  return () => data.subscription.unsubscribe()
}
