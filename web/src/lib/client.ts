import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const configured = Boolean(url && key)

/** Demo build: no sign-in; the database (supabase/demo/demo_mode.sql) treats every caller as the demo admin. */
export const NO_AUTH = import.meta.env.VITE_NO_AUTH === '1'

export const supabase = createClient(url ?? 'http://localhost:54321', key ?? 'missing', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
})
