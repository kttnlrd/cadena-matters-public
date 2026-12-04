# Deploy to Cloudflare Pages (matters.example.com)

For sign-in, the Entra app must allow
`https://matters.example.com` and `https://matters.example.com/redirect.html` as SPA redirects,
and Supabase must allow `https://matters.example.com/**` (with the Site URL set to the same address).

## Pages project

| Setting | Value |
|---|---|
| Project name | `cadena-matters` |
| Git repo (if building from Git) | `<owner>/cadena-matters`, branch `master` |
| Root directory | `web` |
| Build command | `npm ci && npx vite build` |
| Output directory | `dist` (i.e. `web/dist`) |
| Node version | 20 or later (env var `NODE_VERSION=22`) |
| Custom domain | `matters.example.com` (zone `example.com` is on Cloudflare) |

Environment variables (Production), the same as the local `web/.env`. They are compiled into the browser
bundle, so they are public by design, but keep them out of the repo:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY` (the anon key, never the service-role key)
- `VITE_ENTRA_CLIENT_ID`
- `VITE_ENTRA_TENANT_ID`
- `VITE_MATTERS_LIBRARY` (the SharePoint library with the matter folders)

Do not set `VITE_NO_AUTH` on this site.

Direct upload instead of a Git build: `cd web && npx vite build && npx wrangler pages deploy dist --project-name cadena-matters`
(the build reads `web/.env`).

The build output already carries `_redirects` (`/m/* /m/ 200`: every `/m/*` address serves the React app; Pages refuses `/m/index.html` as a loop) and `_headers`
(no framing, nosniff, HSTS). `vercel.json` and `staticwebapp.config.json` are for other hosts and are ignored.

## Check after deploying

1. https://matters.example.com shows the CadenaX sign-in card; "Sign in" goes to Microsoft and back.
2. https://matters.example.com/m/trust loads (proves the `/m/` rewrite).
3. A matter's Documents tab: "Connect to SharePoint" opens the Microsoft popup and returns
   (proves `/redirect.html`; Pages may serve it as `/redirect`, which is fine).
