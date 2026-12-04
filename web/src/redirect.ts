// Landing page for MSAL popups: hands the sign-in response back to the app window, then closes.
import { broadcastResponseToMainFrame } from '@azure/msal-browser/redirect-bridge'

broadcastResponseToMainFrame().catch((e: unknown) => {
  document.body.textContent = `Microsoft sign-in failed: ${e instanceof Error ? e.message : String(e)}`
})
