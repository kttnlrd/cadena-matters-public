import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
const db = new PGlite();
await db.exec(`create role anon nologin; create role authenticated nologin; create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`);
for (const f of readdirSync('../migrations').sort()) await db.exec(readFileSync('../migrations/' + f, 'utf8'));
await db.exec(`grant usage on schema public, auth to anon; grant all on all tables in schema public to anon; grant all on all sequences in schema public to anon;
  revoke insert, update, delete, truncate on trust_transactions, trust_entries, trust_reconciliations from anon;
  insert into staff (email, display_name, initials, role) values ('a@x.test','Admin','AD','admin');
  insert into clients (name) values ('C'); insert into matters (client_id, title) select id, 'M' from clients;
  insert into trust_accounts (name, bank, bsb, account_number) values ('T','B','0','1');`);
const tryAs = async (label) => {
  await db.exec('set role anon');
  try { const r = await db.query(`select count(*) n from matters`); console.log(label, 'anon sees matters:', r.rows[0].n); }
  catch (e) { console.log(label, 'anon read error:', e.message); }
  try { await db.query(`select post_trust_transaction((select id from trust_accounts), 'receipt', '2026-12-03', 'eft', 'p', 'd', jsonb_build_array(jsonb_build_object('matter_id', (select id from matters), 'amount', 50)))`); console.log(label, 'anon trust receipt: posted'); }
  catch (e) { console.log(label, 'anon trust receipt:', e.message); }
  try { await db.query(`update trust_entries set amount = 1`); console.log(label, 'direct ledger edit: ALLOWED (bad)'); }
  catch (e) { console.log(label, 'direct ledger edit blocked:', e.message.split('\n')[0]); }
  await db.exec('reset role');
};
await tryAs('BEFORE');
await db.exec(readFileSync('../dev/no_auth_on.sql', 'utf8'));
await tryAs('ON    ');
await db.exec('set role anon'); console.log('ON     current_staff():', (await db.query('select display_name from current_staff()')).rows[0]); await db.exec('reset role');
await db.exec(readFileSync('../dev/no_auth_off.sql', 'utf8'));
await tryAs('OFF   ');
