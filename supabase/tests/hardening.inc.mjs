// Regression tests for the wave 1 review findings (migration 20261204000005_billing_hardening.sql).
export async function hardeningTests(t) {
  const { db, one, as, ok, bad, expectOk, expectErr, mA, fe, acct, accountsUser } = t;
  const run = (sql) => db.transaction(async tx => { await tx.exec(sql); });
  await as(accountsUser);
  const client = (await one(`select id from clients limit 1`)).id;
  const newMatter = async (title, basis, fee) => {
    await db.exec(`insert into matters (client_id, title, billing_basis, fee_amount) values ('${client}', '${title}', '${basis}', ${fee ?? 'null'})`);
    return (await one(`select id from matters where title = $1`, [title])).id;
  };
  const addTime = (m, mins, date = '2026-12-10') => run(`
    insert into time_entries (matter_id, staff_id, work_date, minutes, narration) values ('${m}', '${fe}', '${date}', ${mins}, 'work');
    update time_entries set status = 'posted' where status = 'draft' and matter_id = '${m}';`);
  const draftPost = async (m) => {
    const id = (await one(`select (create_draft_invoice('${m}')).id`)).id;
    await db.query(`select post_invoice($1, '2026-12-11')`, [id]);
    return await one(`select * from invoices where id = $1`, [id]);
  };

  console.log('hardening: direct writes');
  const mH = await newMatter('Hardening H', 'hourly');
  await addTime(mH, 60);
  const dH = (await one(`select (create_draft_invoice('${mH}')).id`)).id;
  await expectErr('post a draft by direct update', `update invoices set status = 'posted', number = 'INV-99999' where id = '${dH}'`, 'notes and period');
  await expectErr('re-price a draft total directly', `update invoices set total = 1 where id = '${dH}'`, 'notes and period');
  await expectOk('edit draft notes directly', `update invoices set notes = 'n' where id = '${dH}'`);
  await expectErr('add a time line directly', `insert into invoice_lines (invoice_id, kind, time_entry_id, description)
    select '${dH}', 'time', id, 'x' from time_entries where matter_id = '${mH}' limit 1`, 'create_draft_invoice');
  await expectErr('unlink time from an invoice directly', `update time_entries set invoice_id = null where matter_id = '${mH}'`, 'through billing');
  await expectErr('write off time directly', `update time_entries set status = 'written_off' where matter_id = '${mH}'`, 'through billing');
  await expectErr('insert time already billed', `insert into time_entries (matter_id, staff_id, work_date, minutes, status) values ('${mH}', '${fe}', '2026-12-10', 6, 'billed')`, 'draft or posted');
  await db.query(`select post_invoice($1, '2026-12-11')`, [dH]);
  await expectErr('void a posted invoice directly', `update invoices set status = 'void', void_reason = 'x' where id = '${dH}'`, 'cannot be changed');
  await expectErr('delete a draft invoice row directly', `delete from invoices where id = '${dH}'`, null);

  console.log('hardening: void then re-bill');
  await expectOk('void it', `select void_invoice('${dH}', 'test')`);
  const re = await draftPost(mH);
  Number(re.fees_ex_gst) === 450 ? ok(`voided time re-billed on ${re.number}`) : bad('re-bill', JSON.stringify(re));

  console.log('hardening: adjust_wip');
  await addTime(mH, 60, '2026-12-12');
  const tid = (await one(`select id from time_entries where matter_id = $1 and invoice_id is null`, [mH])).id;
  await expectErr('same item twice', `select * from adjust_wip(array['time','time'], array['${tid}','${tid}']::uuid[], 300, 'x', true)`, 'twice');

  console.log('hardening: fixed fee');
  const mF = await newMatter('Hardening Fixed', 'fixed', 5000);
  await addTime(mF, 120);
  const f1 = await draftPost(mF);
  Number(f1.fees_ex_gst) === 5000 ? ok('first invoice bills the $5,000 fee') : bad('fixed 1', f1.fees_ex_gst);
  await addTime(mF, 60, '2026-12-12');
  const f2 = await draftPost(mF);
  Number(f2.fees_ex_gst) === 0 ? ok('a later invoice adds no second fee (time at nil)') : bad('fixed 2', f2.fees_ex_gst);
  await expectErr('no WIP and fee fully billed', `select create_draft_invoice('${mF}')`, 'no unbilled WIP');

  console.log('hardening: capped fee');
  const mC = await newMatter('Hardening Capped', 'capped', 1000);
  await addTime(mC, 120);                          // $900
  const c1 = await draftPost(mC);
  Number(c1.fees_ex_gst) === 900 ? ok('under the cap: $900 billed') : bad('cap 1', c1.fees_ex_gst);
  await addTime(mC, 60, '2026-12-12');             // $450, only $100 left under the cap
  const c2 = await draftPost(mC);
  Number(c2.fees_ex_gst) === 100 ? ok('over the cap: $450 of time billed at $100') : bad('cap 2', c2.fees_ex_gst);
  await addTime(mC, 30, '2026-12-13');
  const c3 = await draftPost(mC);
  Number(c3.fees_ex_gst) === 0 ? ok('cap reached: further time billed at nil') : bad('cap 3', c3.fees_ex_gst);

  console.log('hardening: trust');
  const paidTxn = (await one(`select trust_transaction_id id from payments where trust_transaction_id is not null limit 1`)).id;
  await expectErr('reverse a transfer that paid an invoice', `select reverse_trust_transaction('${paidTxn}', '2026-12-20', 'x')`, 'paid invoice');
  const closed = await newMatter('Hardening Closed', 'hourly');
  await db.exec(`update matters set status = 'closed', closed_on = '2026-12-01' where id = '${closed}'`);
  await expectErr('receipt to a closed matter', `select post_trust_transaction('${acct}', 'receipt', '2026-12-20', 'eft', 'x', 'x',
    '[{"matter_id":"${closed}","amount":10}]'::jsonb)`, 'closed matter');
  await db.exec(`insert into trust_accounts (name, bank, bsb, account_number) values ('Second', 'Bank', '000-001', '999')`);
  const acct2 = (await one(`select id from trust_accounts where account_number = '999'`)).id;
  await expectOk('receipt to a second trust account', `select post_trust_transaction('${acct2}', 'receipt', '2026-12-20', 'eft', 'x', 'x',
    '[{"matter_id":"${mH}","amount":5}]'::jsonb)`);
  const hb = (await one(`select matter_close_blockers($1) b`, [mH])).b;
  hb.some(b => b.startsWith('trust balance')) ? ok('close check sums balances across accounts: ' + hb.join(', ')) : bad('two-account close', JSON.stringify(hb));
  await db.exec(`update trust_accounts set active = false where id = '${acct2}'`);
  await expectErr('receipt to an inactive account', `select post_trust_transaction('${acct2}', 'receipt', '2026-12-20', 'eft', 'x', 'x',
    '[{"matter_id":"${mH}","amount":5}]'::jsonb)`, 'not active');

  console.log('hardening: per-person permissions');
  const accId = (await one(`select id from staff where initials = 'AP'`)).id;
  await db.exec(`insert into staff_permissions (staff_id, trust) values ('${accId}', 'none')`);
  await expectErr('accounts with trust set to none cannot post trust', `select post_trust_transaction('${acct}', 'receipt', '2026-12-20', 'eft', 'x', 'x',
    '[{"matter_id":"${mA}","amount":1}]'::jsonb)`, 'permission');
  await db.exec(`delete from staff_permissions where staff_id = '${accId}'`);
  (await one(`select has_role('accounts') r`)).r === true && (await one(`select has_role('fee_earner') r`)).r === false
    ? ok('has_role is the role alone') : bad('has_role');
}
