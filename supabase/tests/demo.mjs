// The demo database (supabase/demo/setup.sql) as the API sees it with nobody signed in: the anon role, Supabase's
// default grants, RLS on. Proves every screen's reads work and the main writes go through. Usage: node demo.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const demoDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'demo');
execFileSync(process.execPath, [join(demoDir, 'build.mjs')], { stdio: 'inherit' });
const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_app_meta_data jsonb default '{"provider":"azure"}');
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema public, auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on sequences to anon, authenticated;
`);
await db.exec(readFileSync(join(demoDir, 'setup.sql'), 'utf8'));
await db.exec(`set role anon`);

let pass = 0, fail = 0;
async function check(name, sql, test) {
  try {
    const r = await db.transaction(async (tx) => tx.query(sql));
    if (test && !test(r.rows)) { fail++; console.log(`  FAIL ${name}: ${JSON.stringify(r.rows).slice(0, 200)}`); return }
    pass++; console.log('  ok   ' + name);
  } catch (e) { fail++; console.log(`  FAIL ${name}: ${e.message.split('\n')[0]}`); }
}
const some = (n = 1) => (rows) => rows.length >= n;

console.log('demo database, nobody signed in');
await check('caller is the demo admin', `select (current_staff()).initials i`, (r) => r[0].i === 'AD');
await check('permissions are an admin\'s', `select my_permissions() p`, (r) => r[0].p.setup === true && r[0].p.billing === 'post');
await check('staff', `select * from staff`, some(4));
await check('clients', `select * from clients`, some(3));
await check('matters', `select * from matters`, some(4));
await check('time entries', `select * from time_entries`, some(15));
await check('disbursements', `select * from disbursements`, some(3));
await check('invoices: one posted, one draft', `select status from invoices order by status`, (r) => r.map((x) => x.status).join() === 'draft,posted');
await check('trust balances', `select * from trust_matter_balances`, some(2));
await check('firm details filled in', `select legal_name from firm_settings`, (r) => r[0].legal_name === 'Demo Law Pty Ltd');
await check('billing worklist', `select * from billing_worklist`, some(1));
await check('WIP summary', `select * from matter_wip_summary`, some(1));
await check('finance: productivity', `select * from fin_productivity(current_date - 30, current_date)`, some(1));
await check('finance: debtors', `select * from fin_debtors()`, some(1));
await check('finance: WIP and trust', `select * from fin_wip_trust()`, some(1));
await check('finance: fee earners', `select * from fin_fee_earners(current_date - 30, current_date)`, some(1));
await check('why not billed', `select * from why_not_billed((select id from matters where title = 'Group restructure advice'))`, some(1));
await check('records a draft time entry', `insert into time_entries (matter_id, staff_id, work_date, minutes, narration)
  select id, current_staff_id(), current_date, 12, 'demo check' from matters where title = 'General corporate'`);
await check('saves a favourite', `insert into user_prefs (key, value) values ('favourites', '["T-1000"]')`);
await check('posts a trust receipt', `select post_trust_transaction((select id from trust_accounts), 'receipt', current_date, 'eft', 'Payer',
  'Demo receipt', jsonb_build_array(jsonb_build_object('matter_id', (select id from matters where title = 'General corporate'), 'amount', 100)), 'X')`);
await check('prepares a draft invoice', `select (create_draft_invoice((select id from matters where title = 'Share sale agreement'))).id`);
await check('adds a client', `insert into clients (name) values ('Demo New Client')`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
