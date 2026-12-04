// Supabase's pg_safeupdate refuses UPDATE/DELETE without WHERE in API requests (triggers and
// functions included); PGlite doesn't, so check the live function bodies here.
// Usage: node safeupdate.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const db = new PGlite();
await db.exec(`create role anon nologin; create role authenticated nologin; create schema auth;
  create table auth.users (id uuid primary key, email text, raw_app_meta_data jsonb default '{"provider":"azure"}');
  create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;`);
for (const f of readdirSync(migDir).filter(f => f.endsWith('.sql')).sort()) await db.exec(readFileSync(join(migDir, f), 'utf8'));
const fns = (await db.query(`select p.proname, p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prolang in (select oid from pg_language where lanname in ('plpgsql', 'sql'))`)).rows;
let bad = 0;
for (const { proname, prosrc } of fns) {
  const src = prosrc.replace(/--[^\n]*/g, '');
  for (const m of src.matchAll(/\b(update\s+(?!of\b)[\w.]+\s+set\b|delete\s+from\s+[\w.]+)[^;]*/gi)) {
    if (!/\bwhere\b/i.test(m[0])) { bad++; console.log(`  FAIL ${proname}: ${m[0].replace(/\s+/g, ' ').slice(0, 100)}`); }
  }
}
console.log(bad ? `\n${bad} unguarded statements` : `ok: ${fns.length} functions, every UPDATE/DELETE has a WHERE`);
process.exit(bad ? 1 : 0);
