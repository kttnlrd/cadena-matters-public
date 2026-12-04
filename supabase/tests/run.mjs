// Runs the migrations in PGlite (Postgres in-process) with a stub of Supabase's
// auth schema, then proves the trust and time rules. Usage: node run.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const migDir = join(here, '..', 'migrations');
const db = new PGlite();

await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_app_meta_data jsonb default '{"provider":"azure"}');
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
`);
for (const f of readdirSync(migDir).filter(f => f.endsWith('.sql')).sort()) {
  await db.exec(readFileSync(join(migDir, f), 'utf8'));
}

let pass = 0, fail = 0;
const ok = (name) => { pass++; console.log('  ok   ' + name); };
const bad = (name, e) => { fail++; console.log('  FAIL ' + name + (e ? ': ' + e : '')); };
async function expectOk(name, sql, params) {
  try { await db.transaction(async tx => { await tx.query(sql, params); }); ok(name); }
  catch (e) { bad(name, e.message); }
}
async function expectErr(name, sql, match, params) {
  try { await db.transaction(async tx => { await tx.query(sql, params); }); bad(name, 'no error raised'); }
  catch (e) { (!match || e.message.includes(match)) ? ok(name + ' -> ' + e.message.split('\n')[0]) : bad(name, e.message); }
}
const one = async (sql, p) => (await db.query(sql, p)).rows[0];
const as = (uid) => db.exec(`select set_config('request.jwt.claim.sub', '${uid ?? ''}', false)`);

// ---- fixtures
const accountsUser = '11111111-1111-1111-1111-111111111111';
const feeEarnerUser = '22222222-2222-2222-2222-222222222222';
await db.exec(`
  insert into staff (email, display_name, initials, role, default_rate) values
    ('accounts@example.test', 'Accounts Person', 'AP', 'accounts', 0),
    ('lawyer@example.test', 'Fee Earner', 'FE', 'fee_earner', 450);
  insert into auth.users values ('${accountsUser}', 'accounts@example.test'), ('${feeEarnerUser}', 'Lawyer@example.test');
  insert into clients (name) values ('Test Client Pty Ltd');
  insert into matters (client_id, title) select id, 'Matter A' from clients;
  insert into matters (client_id, title) select id, 'Matter B' from clients;
  insert into trust_accounts (name, bank, bsb, account_number) values ('Trust', 'Bank', '000-000', '12345678');
`);
const acct = (await one(`select id from trust_accounts`)).id;
const mA = (await one(`select id from matters where title = 'Matter A'`)).id;
const mB = (await one(`select id from matters where title = 'Matter B'`)).id;
const fe = (await one(`select id from staff where initials = 'FE'`)).id;

console.log('staff linking');
(await one(`select user_id from staff where initials = 'FE'`)).user_id === feeEarnerUser
  ? ok('sign-in links to staff row by email, case-insensitive') : bad('staff linking');
await db.exec(`insert into staff (email, display_name, initials, role) values ('unlinked@example.test', 'TEST Unlinked', 'UL', 'fee_earner');
  insert into auth.users values ('99999999-0000-4000-8000-000000000001', 'unlinked@example.test', '{"provider":"email"}');`);
(await one(`select user_id from staff where initials = 'UL'`)).user_id === null
  ? ok('email-and-password sign-up with a staff address is not linked') : bad('email sign-up was linked to staff');
await db.exec(`insert into auth.users values ('99999999-0000-4000-8000-000000000002', 'unlinked@example.test', '{"provider":"azure"}')`);
(await one(`select user_id from staff where initials = 'UL'`)).user_id === '99999999-0000-4000-8000-000000000002'
  ? ok('Microsoft sign-in with that address is linked') : bad('Microsoft sign-in not linked');

const post = (kind, date, lines, extra = {}) => `select post_trust_transaction(
  '${acct}', '${kind}', '${date}', 'eft', 'Payer', 'desc',
  '${JSON.stringify(lines)}'::jsonb, 'REF', ${extra.authority ? `'${extra.authority}'` : 'null'})`;

console.log('trust: permissions');
await as(feeEarnerUser);
await expectErr('fee earner cannot post trust', post('receipt', '2026-12-01', [{ matter_id: mA, amount: 100 }]), 'permission');
await as(accountsUser);

console.log('trust: posting rules');
await expectOk('receipt $1,000 to A', post('receipt', '2026-12-01', [{ matter_id: mA, amount: 1000 }]));
await expectErr('receipt with a debit line', post('receipt', '2026-12-01', [{ matter_id: mA, amount: -5 }]), 'debit line');
await expectErr('withdrawal without authority', post('withdrawal', '2026-12-02', [{ matter_id: mA, amount: -100 }]), 'withdrawal_needs_authority');
await expectErr('withdrawal overdrawing A', post('withdrawal', '2026-12-02', [{ matter_id: mA, amount: -1000.01 }], { authority: 'Client letter' }), 'overdrawn');
await expectErr('withdrawal from B (no funds)', post('withdrawal', '2026-12-02', [{ matter_id: mB, amount: -1 }], { authority: 'x' }), 'overdrawn');
await expectOk('transfer to office $400 from A', post('transfer_to_office', '2026-12-03', [{ matter_id: mA, amount: -400 }], { authority: 'Invoice 1001' }));
await expectErr('backdated withdrawal before the receipt', post('withdrawal', '2026-11-30', [{ matter_id: mA, amount: -10 }], { authority: 'x' }), 'overdrawn');
await expectErr('inter-matter transfer not netting to nil', post('inter_matter_transfer', '2026-12-04', [{ matter_id: mA, amount: -100 }, { matter_id: mB, amount: 90 }]), 'netting to nil');
await expectOk('inter-matter transfer A -> B $100', post('inter_matter_transfer', '2026-12-04', [{ matter_id: mA, amount: -100 }, { matter_id: mB, amount: 100 }]));
const bal = async (m) => Number((await one(`select balance from trust_matter_balances where matter_id = $1`, [m])).balance);
(await bal(mA)) === 500 && (await bal(mB)) === 100 ? ok('balances A 500, B 100') : bad('balances', `${await bal(mA)} / ${await bal(mB)}`);

console.log('trust: append-only');
await expectErr('update a trust entry', `update trust_entries set amount = 1`, 'append-only');
await expectErr('delete a trust transaction', `delete from trust_transactions`, 'append-only');
await expectErr('truncate trust entries', `truncate trust_entries cascade`, 'append-only');
await expectErr('direct insert of a header with no lines',
  `insert into trust_transactions (account_id, kind, txn_date, method, counterparty, description, created_by)
   select '${acct}', 'inter_matter_transfer', '2026-12-05', 'internal', 'x', 'x', id from staff limit 1`, 'no lines');

console.log('trust: reversals');
const office = (await one(`select id from trust_transactions where kind = 'transfer_to_office'`)).id;
const receipt = (await one(`select id from trust_transactions where kind = 'receipt'`)).id;
await expectErr('reversing the receipt would overdraw A', `select reverse_trust_transaction('${receipt}', '2026-12-06', 'test')`, 'overdrawn');
await expectOk('reverse the transfer to office', `select reverse_trust_transaction('${office}', '2026-12-06', 'wrong matter')`);
await expectErr('reverse it twice', `select reverse_trust_transaction('${office}', '2026-12-06', 'again')`, 'already been reversed');
(await bal(mA)) === 900 ? ok('A back to 900') : bad('A after reversal', await bal(mA));

console.log('trust: reconciliation');
await expectOk('record reconciliation, bank agrees', `select record_trust_reconciliation('${acct}', '2026-12-31', 1000)`);
const rec = await one(`select * from trust_reconciliations`);
rec.reconciled && Number(rec.cashbook_balance) === 1000 && Number(rec.ledger_total) === 1000
  ? ok('reconciled: bank 1000 = cashbook 1000 = ledgers 1000') : bad('reconciliation', JSON.stringify(rec));
await expectOk('record an out-of-balance month', `select record_trust_reconciliation('${acct}', '2026-12-30', 990)`);
(await one(`select reconciled from trust_reconciliations where as_at = '2026-12-30'`)).reconciled === false
  ? ok('mismatch flagged as not reconciled') : bad('mismatch not flagged');
await expectOk('redo the out-of-balance month on the same date', `select record_trust_reconciliation('${acct}', '2026-12-30', 1000)`);
Number((await one(`select count(*) n from trust_reconciliations where as_at = '2026-12-30'`)).n) === 2
  ? ok('both attempts kept') : bad('redo not kept');
await expectErr('edit a reconciliation', `update trust_reconciliations set notes = 'x'`, 'append-only');

console.log('trust: gapless numbering');
await expectErr('refused receipt (debit line)', post('receipt', '2026-12-07', [{ matter_id: mA, amount: -1 }]), 'debit line');
await expectOk('good receipt after the refusal', post('receipt', '2026-12-07', [{ matter_id: mB, amount: 50 }]));
const nums = (await db.query(`select txn_no, receipt_no from trust_transactions where account_id = $1 order by txn_no`, [acct])).rows;
const txnNos = nums.map(r => Number(r.txn_no));
txnNos.every((n, i) => n === i + 1)
  ? ok(`transaction numbers run 1..${txnNos.length} with no gaps despite refused postings`)
  : bad('transaction number gaps', txnNos.join(','));
const rNos = nums.map(r => r.receipt_no).filter(Boolean);
rNos.every((r, i) => r === 'R' + String(i + 1).padStart(6, '0'))
  ? ok(`receipt numbers run ${rNos[0]}..${rNos.at(-1)} with no gaps`)
  : bad('receipt number gaps', rNos.join(','));
try {
  await db.transaction(async tx => { await tx.exec(`
    insert into trust_transactions (account_id, kind, txn_date, method, counterparty, description, created_by, txn_no, receipt_no)
    select '${acct}', 'inter_matter_transfer', '2026-12-08', 'internal', 'x', 'x', id, 999, 'R999999' from staff limit 1;
    insert into trust_entries (transaction_id, matter_id, amount)
    select id, '${mA}', -1 from trust_transactions where txn_date = '2026-12-08';
    insert into trust_entries (transaction_id, matter_id, amount)
    select id, '${mB}', 1 from trust_transactions where txn_date = '2026-12-08';`); });
  ok('direct insert with caller-supplied numbers accepted');
} catch (e) { bad('direct insert with supplied numbers', e.message); }
const last = await one(`select txn_no, receipt_no from trust_transactions where txn_date = '2026-12-08'`);
Number(last.txn_no) === txnNos.length + 1 && last.receipt_no === null
  ? ok(`supplied 999 / R999999 replaced by ${last.txn_no} / none`) : bad('supplied numbers kept', JSON.stringify(last));

console.log('time');
await expectOk('draft time picks up default rate',
  `insert into time_entries (matter_id, staff_id, work_date, minutes, narration) values ('${mA}', '${fe}', '2026-12-03', 90, 'Draft advice')`);
const te = await one(`select * from time_entries`);
Number(te.rate) === 450 && Number(te.amount) === 675 ? ok('rate 450, 90 min = $675') : bad('rate/amount', JSON.stringify(te));
await expectOk('edit while draft', `update time_entries set minutes = 60`);
await expectOk('post it', `update time_entries set status = 'posted'`);
await expectErr('edit posted time', `update time_entries set minutes = 30`, 'cannot be edited');
await expectErr('delete posted time', `delete from time_entries`, 'Only draft');
await expectErr('posted back to draft', `update time_entries set status = 'draft'`, 'return to draft');
const wip = await one(`select * from matter_wip where matter_id = $1`, [mA]);
Number(wip.unbilled_time) === 450 ? ok('WIP shows $450 unbilled') : bad('WIP', JSON.stringify(wip));

const { billingTests } = await import('./billing.inc.mjs');
await billingTests({ db, one, as, ok, bad, expectOk, expectErr, bal, mA, mB, fe, acct, accountsUser, feeEarnerUser });
const { matterTests } = await import('./matters.inc.mjs');
await matterTests({ db, one, ok, bad, expectOk, expectErr, mA, mB });
const { numberTests } = await import('./numbers.inc.mjs');
await numberTests({ db, one, ok, bad, expectErr });
await (await import('./numbers.inc.mjs')).clientNumberTests({ db, one, ok, bad, expectErr });
const { hardeningTests } = await import('./hardening.inc.mjs');
await hardeningTests({ db, one, as, ok, bad, expectOk, expectErr, mA, fe, acct, accountsUser });
const { financeTests } = await import('./finance.inc.mjs');
await financeTests({ db, one, as, ok, bad, expectOk, expectErr, bal, mA, mB, fe, acct, accountsUser, feeEarnerUser });
const { billingxTests } = await import('./billingx.inc.mjs');
await billingxTests({ db, one, as, ok, bad, expectOk, expectErr, fe, accountsUser, feeEarnerUser });
const { matterViewTests } = await import('./matterview.inc.mjs');
await matterViewTests({ db, one, as, ok, bad, expectOk, expectErr, fe, accountsUser, feeEarnerUser });
const { cadenaxShimTests } = await import('./cadenaxshim.inc.mjs');
await cadenaxShimTests({ db, one, as, ok, bad, expectOk, expectErr, mA, fe, accountsUser, feeEarnerUser });

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
