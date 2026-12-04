# Cadena Matters (prototype)

Practice management on Supabase (Postgres, Sydney) + SharePoint (documents) + Xero (office accounting, later).
Microsoft SSO through Entra. Phase 2 wraps the same web app as a desktop app (Tauri).

## Phase 1 (prototype)
- [x] Schema: staff, clients, matters, rates, time, timers, disbursements, WIP view
- [x] Trust ledger with database-enforced rules (supabase/migrations/*_trust.sql), tested in PGlite (`cd supabase/tests && node run.mjs`)
- [ ] Web app: sign-in, matters, matter page, time + timer, WIP, documents (SharePoint via Graph), trust screens
- [ ] Hosted Supabase project (Sydney) + Entra app registration for SSO
- [ ] Invoicing from WIP, then Xero sync

## Phase 2
- Tauri desktop app wrapping the web app
- Map trust records to the Legal Profession Regulation 2017 (Qld) and confirm with the external examiner

## Open
- docs/trust-rules.md: regulation mapping still to be written and verified
