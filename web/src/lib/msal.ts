import {
  InteractionRequiredAuthError, PublicClientApplication, type AccountInfo,
} from '@azure/msal-browser'
import { findAccountByEmail } from './logic'

/**
 * Sites.Selected: the app reaches only SharePoint sites an admin has granted it (and only what the
 * user can already open there), not every file the user can see.
 */
export const GRAPH_SCOPES = ['Sites.Selected']

const clientId = import.meta.env.VITE_ENTRA_CLIENT_ID as string | undefined
const tenantId = import.meta.env.VITE_ENTRA_TENANT_ID as string | undefined

let app: PublicClientApplication | null = null
let ready: Promise<PublicClientApplication> | null = null

/** Call at startup: initialises MSAL and completes any pending redirect. */
export function initMsal(): Promise<PublicClientApplication> {
  if (!clientId || !tenantId) {
    return Promise.reject(new Error('Set VITE_ENTRA_CLIENT_ID and VITE_ENTRA_TENANT_ID in web/.env'))
  }
  ready ??= (async () => {
    const a = new PublicClientApplication({
      auth: {
        clientId,
        authority: `https://login.microsoftonline.com/${tenantId}`,
        redirectUri: window.location.origin + '/redirect.html',
      },
      cache: { cacheLocation: 'localStorage' },
    })
    // Popups only, so nothing can be mid-sign-in when the page loads. A popup that was blocked or
    // closed leaves an "interaction in progress" flag that would refuse every later sign-in.
    for (const k of Object.keys(sessionStorage)) if (k.startsWith('msal.')) sessionStorage.removeItem(k)
    await a.initialize()
    app = a
    return a
  })()
  ready.catch(() => { ready = null })
  return ready
}

/** Thrown when Graph needs the user to click through Microsoft sign-in or consent. */
export class GraphConnectNeeded extends Error {
  constructor() {
    super('Connect to SharePoint to continue')
    this.name = 'GraphConnectNeeded'
  }
}

/**
 * Graph access token for the signed-in user. Silent by default; a popup opens only when
 * `interactive` is set, which callers do from a click (browsers block popups without one, and a
 * blocked popup leaves MSAL stuck). ssoSilent is not used: its hidden iframe times out when
 * third-party cookies are blocked.
 */
export async function acquireGraphToken(
  email: string, opts: { forceRefresh?: boolean; interactive?: boolean } = {},
): Promise<string> {
  const msal = app ?? (await initMsal())
  const account: AccountInfo | undefined = findAccountByEmail(msal.getAllAccounts(), email)
  const popup = async () => {
    if (!opts.interactive) throw new GraphConnectNeeded()
    return (await msal.acquireTokenPopup({ scopes: GRAPH_SCOPES, loginHint: email, account })).accessToken
  }
  if (!account) return popup()
  try {
    return (await msal.acquireTokenSilent({ scopes: GRAPH_SCOPES, account, forceRefresh: opts.forceRefresh })).accessToken
  } catch (e) {
    if (e instanceof InteractionRequiredAuthError || (e as { errorCode?: string })?.errorCode) return popup()
    throw e
  }
}
