# Cadena Matters

Practice management for Cadena Legal: CadenaX's front end on our own Postgres (Supabase), SharePoint for documents.

- `/` is CadenaX's own UI (`web/index.html`); its server calls are answered from the database by `web/cadenax/api/`.
  See `web/cadenax/PATCHES.md`.
- `/m/` is the React app for what CadenaX lacks: trust, clients, invoices, finance reports, setup.
- `supabase/migrations/` is the schema, with the trust and billing rules enforced in the database.

## Quick demo: every screen, no sign-in, made-up data

Needs Node 20+ and a free Supabase account. Takes about five minutes.

1. Create a **new, empty** Supabase project for the demo. Never use the firm's project: the demo opens the whole
   database to anyone holding its URL and anon key.
2. Build the one-file setup and run it in that project's SQL editor:

   ```sh
   node supabase/demo/build.mjs        # rewrites supabase/demo/setup.sql (a built copy is committed)
   ```

   Open `supabase/demo/setup.sql`, paste it all into the SQL editor and run it. It creates the schema, switches off
   sign-in (`supabase/demo/demo_mode.sql`) and loads a fictional firm (`supabase/demo/seed.sql`): four staff,
   three clients, four matters, time, disbursements, trust receipts, a posted and a draft invoice.
3. Point the web app at it and start it:

   ```sh
   cd web
   cp .env.example .env.demo.local     # then fill in, see below
   npm install
   npx vite --mode demo
   ```

   `.env.demo.local` needs `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (Supabase: Project Settings, API) and
   `VITE_NO_AUTH=1`. Leave the Entra lines blank.
4. Open http://localhost:5173. You are the demo admin, Alex Demo. SharePoint features need Microsoft sign-in and
   show a Connect button or an error in the demo; everything else works.

`node supabase/tests/demo.mjs` checks the demo database in an in-memory Postgres.

### Using your own Postgres

The app talks to the database through Supabase's REST API (PostgREST) and calls `auth.uid()`. Any Postgres works if
it has PostgREST in front of it, the `anon` and `authenticated` roles, and an `auth.uid()` function (returning null
for the demo). Self-hosted Supabase gives all three. Load `supabase/demo/setup.sql` the same way.

## Full setup (sign-in, SharePoint)

See `docs/setup.md`. Tests: `cd supabase/tests && node run.mjs && node rls.mjs && node safeupdate.mjs`;
web: `cd web && npx tsc -b --noEmit && npx vitest run && npx vite build`.
