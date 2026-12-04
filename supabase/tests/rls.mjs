// Access tests as the API sees it: Supabase's default grants to anon/authenticated, the
// migrations' revokes, RLS on, and the caller set by the JWT subject. Normal login mode
// (no_auth_on.sql not applied). Usage: node rls.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_app_meta_data jsonb default '{"provider":"azure"}');
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema public, auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  -- what Supabase does for objects created in public
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on sequences to anon, authenticated;
`);
for (const f of readdirSync(migDir).filter(f => f.endsWith('.sql')).sort()) {
  await db.exec(readFileSync(join(migDir, f), 'utf8'));
}

const U = { acc: '11111111-1111-1111-1111-111111111111', fe: '22222222-2222-2222-2222-222222222222',
            fe2: '33333333-3333-3333-3333-333333333333', stranger: '44444444-4444-4444-4444-444444444444' };
await db.exec(`
  insert into staff (email, display_name, initials, role, default_rate) values
    ('acc@x.test', 'Acc', 'AC', 'accounts', 0), ('fe@x.test', 'Fee Earner', 'FE', 'fee_earner', 400),
    ('fe2@x.test', 'Fee Earner 2', 'F2', 'fee_earner', 300);
  insert into auth.users values ('${U.acc}', 'acc@x.test'), ('${U.fe}', 'FE@x.test'), ('${U.fe2}', 'fe2@x.test'),
    ('${U.stranger}', 'someone@else.test');
  insert into clients (name) values ('Client');
  insert into matters (client_id, title) select id, 'Matter' from clients;
  insert into trust_accounts (name, bank, bsb, account_number) values ('Trust', 'Bank', '000-000', '1');
`);
const one = async (sql, p) => (await db.query(sql, p)).rows[0];
const id = {
  m: (await one(`select id from matters`)).id, acct: (await one(`select id from trust_accounts`)).id,
  fe: (await one(`select id from staff where initials = 'FE'`)).id, fe2: (await one(`select id from staff where initials = 'F2'`)).id,
};
await db.exec(`insert into time_entries (matter_id, staff_id, work_date, minutes, narration) values
  ('${id.m}', '${id.fe2}', '2026-12-01', 60, 'colleague draft');`);

async function as(who) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${who ? U[who] : ''}', false)`);
  await db.exec(`set role ${who ? 'authenticated' : 'anon'}`);
}
let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log('  ok   ' + n); };
const bad = (n, e) => { fail++; console.log('  FAIL ' + n + (e ? ': ' + e : '')); };
async function allowed(name, sql, check) {
  try {
    const r = await db.transaction(async tx => tx.query(sql));
    if (check && !check(r)) return bad(name, 'unexpected result ' + JSON.stringify(r.rows?.[0] ?? r.affectedRows));
    ok(name);
  } catch (e) { bad(name, e.message.split('\n')[0]); }
}
async function refused(name, sql, match) {
  try {
    const r = await db.transaction(async tx => tx.query(sql));
    if ((r.affectedRows ?? 0) === 0 && !r.rows?.length && /^\s*(update|delete)/i.test(sql)) return ok(name + ' -> no rows (RLS)');
    bad(name, 'was allowed');
  } catch (e) {
    (!match || e.message.includes(match)) ? ok(name + ' -> ' + e.message.split('\n')[0]) : bad(name, e.message.split('\n')[0]);
  }
}
const rows = (n) => (r) => r.rows.length === n;

console.log('signed out (anon)');
await as(null);
await allowed('sees no matters', `select * from matters`, rows(0));
await allowed('sees no staff', `select * from staff`, rows(0));
await refused('cannot add a client', `insert into clients (name) values ('x')`, 'row-level security');
await refused('cannot post trust', `select post_trust_transaction('${id.acct}', 'receipt', '2026-12-01', 'eft', 'x', 'x', '[{"matter_id":"${id.m}","amount":5}]'::jsonb)`);
await refused('cannot read close blockers', `select matter_close_blockers('${id.m}')`, 'permission denied');
await allowed('my_permissions is all none', `select my_permissions() p`, (r) => r.rows[0].p.billing === 'none' && r.rows[0].p.setup === false);

console.log('signed in, no staff record');
await as('stranger');
await allowed('sees no matters', `select * from matters`, rows(0));
await allowed('current_staff is empty', `select (current_staff()).id`, (r) => r.rows[0].id === null);

console.log('fee earner');
await as('fe');
await allowed('linked to staff by email on sign-in', `select (current_staff()).initials i`, (r) => r.rows[0].i === 'FE');
await allowed('sees matters', `select * from matters`, rows(1));
await allowed('records own draft time', `insert into time_entries (matter_id, staff_id, work_date, minutes, narration) values ('${id.m}', '${id.fe}', '2026-12-02', 90, 'mine')`);
await refused('cannot record time for a colleague', `insert into time_entries (matter_id, staff_id, work_date, minutes) values ('${id.m}', '${id.fe2}', '2026-12-02', 30)`, 'row-level security');
await refused('cannot edit a colleague\'s draft', `update time_entries set minutes = 1 where staff_id = '${id.fe2}'`);
await allowed('posts own time', `update time_entries set status = 'posted' where staff_id = '${id.fe}'`, (r) => r.affectedRows === 1);
await refused('cannot change own rate column on posted time', `update time_entries set rate = 1 where staff_id = '${id.fe}'`, 'cannot be edited');
await refused('cannot post trust', `select post_trust_transaction('${id.acct}', 'receipt', '2026-12-01', 'eft', 'x', 'x', '[{"matter_id":"${id.m}","amount":5}]'::jsonb)`, 'permission');
await refused('cannot see firm finance', `select * from fin_productivity('2026-12-01', '2026-12-31')`, 'permission');
await allowed('can see own fee earner figures', `select * from fin_fee_earners('2026-12-01', '2026-12-31', '${id.fe}')`);
await refused('cannot change staff rates', `update staff set default_rate = 999 where initials = 'FE'`);
await refused('cannot grant self permissions', `insert into staff_permissions (staff_id, setup) values ('${id.fe}', true)`, 'row-level security');
await refused('cannot add work types', `insert into work_types (code, name) values ('X', 'x')`, 'row-level security');
await refused('cannot add practice areas', `insert into practice_areas (code, name) values ('Z', 'z')`, 'permission denied');
const draft = (await db.transaction(async tx => tx.query(`select (create_draft_invoice('${id.m}')).id`))).rows[0].id;
draft ? ok('prepares a draft invoice') : bad('prepare draft');
await allowed('edits draft notes', `update invoices set notes = 'n' where id = '${draft}'`, (r) => r.affectedRows === 1);
await refused('cannot post the draft', `select post_invoice('${draft}')`, 'permission');
await refused('cannot post it by direct update', `update invoices set status = 'posted' where id = '${draft}'`, 'permission denied');
await refused('cannot unlink time directly', `update time_entries set invoice_id = null where staff_id = '${id.fe}'`, 'permission denied');
await refused('cannot record payments', `select record_payment('${draft}', '2026-12-05', 1, 'eft')`, 'permission');
await refused('cannot write payments directly', `insert into payments (invoice_id, paid_on, amount, method, created_by) values ('${draft}', '2026-12-05', 1, 'eft', '${id.fe}')`, 'permission denied');
await refused('cannot touch trust tables directly', `insert into trust_entries (transaction_id, matter_id, amount) values (gen_random_uuid(), '${id.m}', 1)`, 'permission denied');
await refused('cannot read counters', `select * from firm_counters`, 'permission denied');

console.log('accounts');
await as('acc');
await allowed('posts the draft', `select post_invoice('${draft}', '2026-12-05')`);
await allowed('records a trust receipt', `select post_trust_transaction('${id.acct}', 'receipt', '2026-12-01', 'eft', 'x', 'x', '[{"matter_id":"${id.m}","amount":500}]'::jsonb)`);
await allowed('pays the invoice from trust', `select pay_invoice_from_trust('${draft}', '${id.acct}', '2026-12-06', 100)`);
await allowed('edits a colleague\'s draft (accounts default)', `update time_entries set minutes = 2 where staff_id = '${id.fe2}'`, (r) => r.affectedRows === 1);
await allowed('sees firm finance', `select * from fin_productivity('2026-12-01', '2026-12-31')`);
await refused('cannot open setup (no setup permission)', `update work_types set name = 'x' where code = 'ADVICE'`);

console.log('billing notes, worklist, why not billed, firm details');
await as('fe');
await allowed('fee earner adds a billing note', `insert into matter_tasks (matter_id, description) values ('${id.m}', 'Check disbursements')`, (r) => r.affectedRows === 1);
await refused('cannot add one in a colleague\'s name', `insert into matter_tasks (matter_id, description, created_by) values ('${id.m}', 'x', '${id.fe2}')`, 'row-level security');
await refused('cannot rewrite the author', `update matter_tasks set created_by = '${id.fe2}' where matter_id = '${id.m}'`, 'permission denied');
await allowed('ticks own note done', `update matter_tasks set status = 'done' where matter_id = '${id.m}'`, (r) => r.affectedRows === 1);
await allowed('reads the worklist', `select * from billing_worklist`);
await allowed('runs why_not_billed', `select * from why_not_billed('${id.m}')`, (r) => r.rows.length > 0);
await allowed('reads firm details', `select * from firm_settings`, rows(1));
await refused('cannot change firm details', `update firm_settings set abn = '1' where id`);
await refused('cannot add a firm details row', `insert into firm_settings (id) values (false)`, 'permission denied');
await as('fe2');
await allowed('colleague who can prepare bills unticks it', `update matter_tasks set status = 'open' where matter_id = '${id.m}'`, (r) => r.affectedRows === 1);
await db.exec(`reset role; insert into staff_permissions (staff_id, billing) values ('${id.fe2}', 'read')`);
await as('fe2');
await refused('with billing read only, cannot delete a colleague\'s note', `delete from matter_tasks where matter_id = '${id.m}'`);
await db.exec(`reset role; delete from staff_permissions where staff_id = '${id.fe2}'`);
await as(null);
await refused('anon cannot read notes', `select * from matter_tasks`, 'permission denied');
await refused('anon cannot add notes', `insert into matter_tasks (matter_id, description) values ('${id.m}', 'x')`, 'permission denied');
await refused('anon cannot read firm details', `select * from firm_settings`, 'permission denied');
await refused('anon cannot run why_not_billed', `select * from why_not_billed('${id.m}')`, 'permission denied');
await as('stranger');
await allowed('non-staff sees no notes', `select * from matter_tasks`, rows(0));
await refused('non-staff cannot add notes', `insert into matter_tasks (matter_id, description) values ('${id.m}', 'x')`, 'row-level security');
console.log('matter view: move and revert time');
await db.exec(`reset role;
  insert into matters (client_id, title) select id, 'Matter 2' from clients;
  insert into time_entries (matter_id, staff_id, work_date, minutes, narration) values
    ('${id.m}', '${id.fe}', '2026-12-03', 30, 'mv draft'), ('${id.m}', '${id.fe}', '2026-12-03', 45, 'mv posted'),
    ('${id.m}', '${id.fe2}', '2026-12-03', 15, 'mv colleague');
  update time_entries set status = 'posted' where narration = 'mv posted';`);
const m2 = (await one(`select id from matters where title = 'Matter 2'`)).id;
const te = async (n) => (await one(`select id from time_entries where narration = $1`, [n])).id;
const mvDraft = await te('mv draft'), mvPosted = await te('mv posted'), mvColleague = await te('mv colleague');
await as(null);
await refused('anon cannot move time', `select move_time_entries(array['${mvDraft}']::uuid[], '${m2}')`, 'permission denied');
await refused('anon cannot revert time', `select revert_time_to_draft(array['${mvPosted}']::uuid[])`, 'permission denied');
await as('stranger');
await refused('no staff record cannot move time', `select move_time_entries(array['${mvDraft}']::uuid[], '${m2}')`, 'Not signed in');
await as('fe');
await refused('helper is not callable from the API', `select * from matter_view_lock_time(array['${mvDraft}']::uuid[])`, 'permission denied');
await allowed('fee earner moves own draft', `select move_time_entries(array['${mvDraft}']::uuid[], '${m2}') n`, (r) => r.rows[0].n === 1);
await allowed('fee earner moves own posted time', `select move_time_entries(array['${mvPosted}']::uuid[], '${m2}') n`, (r) => r.rows[0].n === 1);
await allowed('fee earner reverts posted time to draft', `select revert_time_to_draft(array['${mvPosted}']::uuid[]) n`, (r) => r.rows[0].n === 1);
await refused('fee earner cannot move a colleague\'s draft', `select move_time_entries(array['${mvColleague}']::uuid[], '${m2}')`, 'other people');

console.log('user prefs (CadenaX favourites, blocks)');
await as('fe');
await allowed('saves own pref', `insert into user_prefs (key, value) values ('favourites', '["T-1000"]') on conflict (staff_id, key) do update set value = excluded.value`, (r) => r.affectedRows === 1);
await allowed('updates own pref by upsert', `insert into user_prefs (key, value) values ('favourites', '["T-1001"]') on conflict (staff_id, key) do update set value = excluded.value`, (r) => r.affectedRows === 1);
await allowed('reads own prefs', `select value from user_prefs`, (r) => r.rows.length === 1 && r.rows[0].value[0] === 'T-1001');
await refused('cannot write a colleague\'s pref', `insert into user_prefs (staff_id, key, value) values ('${id.fe2}', 'x', '1')`, 'row-level security');
await as('fe2');
await allowed('colleague sees none of them', `select * from user_prefs`, rows(0));
await refused('colleague cannot change them', `update user_prefs set value = '[]' where key = 'favourites'`);
await as('stranger');
await refused('no staff record cannot save prefs', `insert into user_prefs (key, value) values ('x', '1')`);
await as(null);
await refused('anon cannot read prefs', `select * from user_prefs`, 'permission denied');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
