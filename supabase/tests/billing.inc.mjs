// Billing tests: imported by run.mjs after the trust and time sections, sharing its fixtures.
export async function billingTests(t) {
  const { db, one, as, ok, bad, expectOk, expectErr, bal, mA, mB, fe, acct, accountsUser, feeEarnerUser } = t;
  const run = (sql) => db.transaction(async tx => { await tx.exec(sql); });

  console.log('billing: permissions');
  await run(`
    insert into time_entries (matter_id, staff_id, work_date, minutes, narration) values
      ('${mA}', '${fe}', '2026-12-04', 120, 'Review documents'),
      ('${mA}', '${fe}', '2026-12-05', 30, 'Call with client'),
      ('${mB}', '${fe}', '2026-12-05', 60, 'Matter B work');
    update time_entries set status = 'posted' where status = 'draft';
    insert into disbursements (matter_id, incurred_on, description, amount_ex_gst, gst, kind, supplier)
      values ('${mA}', '2026-12-04', 'ASIC search', 100, 10, 'hard', 'ASIC');`);
  await as(feeEarnerUser);
  (await one(`select perm('billing') p`)).p === 'prepare' ? ok('fee earner defaults to prepare') : bad('fee earner billing perm');
  await as(accountsUser);
  (await one(`select perm('billing') p`)).p === 'post' ? ok('accounts defaults to post') : bad('accounts billing perm');

  console.log('billing: write down / up');
  const timeA = (await db.query(`select id from time_entries where matter_id = $1 order by work_date`, [mA])).rows.map(r => r.id);
  const arr = (ids) => `array[${ids.map(i => `'${i}'`).join(',')}]::uuid[]`;
  const kinds = (n) => `array[${Array(n).fill(`'time'`).join(',')}]`;
  const netA = async () => Number((await one(`select sum(net) s from wip_items where kind = 'time' and matter_id = $1`, [mA])).s);
  (await netA()) === 1575 ? ok('A time WIP $1,575 (450 + 900 + 225)') : bad('A WIP', await netA());
  const prev = (await db.query(`select * from adjust_wip(${kinds(3)}, ${arr(timeA)}, 1500, 'Courtesy discount', false)`)).rows;
  Math.round(prev.reduce((a, r) => a + Number(r.net_after), 0) * 100) === 150000 && (await netA()) === 1575
    ? ok('preview to $1,500 allocates exactly and writes nothing') : bad('preview', JSON.stringify(prev));
  await expectErr('apply without a reason', `select * from adjust_wip(${kinds(3)}, ${arr(timeA)}, 1500, '', true)`, 'reason');
  await expectOk('apply write-down to $1,500', `select * from adjust_wip(${kinds(3)}, ${arr(timeA)}, 1500, 'Courtesy discount', true)`);
  (await netA()) === 1500 ? ok('A time WIP now $1,500') : bad('after write-down', await netA());
  const batch = (await one(`select batch_id from wip_adjustments limit 1`)).batch_id;
  await expectOk('undo the write-down', `select undo_adjustment_batch('${batch}')`);
  (await netA()) === 1575 ? ok('undo restores $1,575') : bad('after undo', await netA());
  await expectOk('write up to $1,600.01', `select * from adjust_wip(${kinds(3)}, ${arr(timeA)}, 1600.01, 'Urgency', true)`);
  (await netA()) === 1600.01 ? ok('write-up totals to the cent') : bad('write-up', await netA());
  await expectErr('negative target', `select * from adjust_wip(${kinds(1)}, ${arr([timeA[0]])}, -1, 'x', true)`, 'negative');

  console.log('billing: drafts');
  await expectErr('no WIP in range', `select create_draft_invoice('${mA}', '2027-01-01', '2027-01-31')`, 'no unbilled WIP');
  const draft1 = (await one(`select (create_draft_invoice('${mA}')).id`)).id;
  const d1 = await one(`select * from invoices where id = $1`, [draft1]);
  Number(d1.fees_ex_gst) === 1600.01 && Number(d1.disb_ex_gst) === 100 && Number(d1.gst) === 170 && Number(d1.total) === 1870.01
    ? ok('draft: fees 1600.01 + disb 100 + GST 170 = 1870.01') : bad('draft totals', JSON.stringify(d1));
  await expectErr('second draft finds nothing left', `select create_draft_invoice('${mA}')`, 'no unbilled WIP');
  await expectErr('adjust WIP already on a draft', `select * from adjust_wip(${kinds(1)}, ${arr([timeA[0]])}, 1, 'x', true)`, 'not on an invoice');
  await expectOk('delete the draft', `select delete_draft_invoice('${draft1}')`);
  Number((await one(`select count(*) c from time_entries where invoice_id is not null`)).c) === 0
    ? ok('deleting the draft releases its WIP') : bad('WIP still linked');
  const draftA = (await one(`select (create_draft_invoice('${mA}', null, null, ${arr(timeA.slice(0, 2))}, null)).id`)).id;
  Number((await one(`select count(*) c from invoice_lines where invoice_id = $1`, [draftA])).c) === 2
    ? ok('draft from ticked items takes only those 2') : bad('ticked draft');
  await expectOk('add a comment line', `insert into invoice_lines (invoice_id, kind, description) values ('${draftA}', 'comment', 'Work to 5 December')`);
  await expectErr('comment line with an amount', `insert into invoice_lines (invoice_id, kind, description, amount_ex_gst) values ('${draftA}', 'comment', 'x', 5)`, 'check');
  await expectOk('edit a draft line amount', `update invoice_lines set amount_ex_gst = 400 where invoice_id = '${draftA}' and kind = 'time' and minutes = 60`);

  console.log('billing: posting');
  await as(feeEarnerUser);
  await expectErr('fee earner cannot post', `select post_invoice('${draftA}', '2026-12-10')`, 'permission');
  await as(accountsUser);
  await expectOk('accounts posts it', `select post_invoice('${draftA}', '2026-12-10')`);
  const invA = await one(`select *, due_date - invoice_date as days from invoices where id = $1`, [draftA]);
  invA.number === 'INV-00001' && Number(invA.days) === 14 ? ok(`numbered ${invA.number}, due in 14 days`) : bad('numbering', JSON.stringify(invA));
  Number((await one(`select count(*) c from time_entries where invoice_id = $1 and status = 'billed'`, [draftA])).c) === 2
    ? ok('its time is now billed') : bad('time not billed');
  await expectErr('edit a posted invoice', `update invoices set notes = 'x' where id = '${draftA}'`, 'cannot be changed');
  await expectErr('edit a posted line', `update invoice_lines set amount_ex_gst = 1 where invoice_id = '${draftA}'`, 'cannot be changed');
  await expectErr('delete a posted invoice', `select delete_draft_invoice('${draftA}')`, 'Only a draft');
  await expectErr('post it twice', `select post_invoice('${draftA}')`, 'Only a draft');

  console.log('billing: payments');
  const owing = async (id) => Number((await one(`select owing from invoice_balances where invoice_id = $1`, [id])).owing);
  const totA = Number(invA.total);
  await expectErr('overpay', `select record_payment('${draftA}', '2026-12-11', ${totA + 0.01}, 'eft')`, 'more than');
  await expectErr('trust via record_payment', `select record_payment('${draftA}', '2026-12-11', 1, 'trust')`, 'pay_invoice_from_trust');
  const trustA = await bal(mA);
  if (trustA + 0.01 <= totA)
    await expectErr('pay from trust beyond the trust balance', `select pay_invoice_from_trust('${draftA}', '${acct}', '2026-12-11', ${trustA + 0.01})`, 'overdrawn');
  await expectOk(`pay $${trustA} from trust`, `select pay_invoice_from_trust('${draftA}', '${acct}', '2026-12-11', ${trustA})`);
  (await bal(mA)) === 0 ? ok('matter A trust now nil') : bad('trust after payment', await bal(mA));
  const tt = await one(`select t.* from payments p join trust_transactions t on t.id = p.trust_transaction_id`);
  tt.kind === 'transfer_to_office' && tt.authority_ref === 'Invoice INV-00001'
    ? ok('trust side is a transfer to office, authority "Invoice INV-00001"') : bad('trust txn', JSON.stringify(tt));
  const rest = await owing(draftA);
  await expectOk(`pay the remaining $${rest} by EFT`, `select record_payment('${draftA}', '2026-12-12', ${rest}, 'eft', 'Bank ref')`);
  (await owing(draftA)) === 0 ? ok('invoice fully paid') : bad('owing', await owing(draftA));
  await expectErr('void a paid invoice', `select void_invoice('${draftA}', 'mistake')`, 'has payments');
  await expectErr('edit a payment', `update payments set amount = 1`, 'append-only');

  console.log('billing: void and gapless numbers');
  const draftB0 = (await one(`select (create_draft_invoice('${mB}')).id`)).id;
  await as(feeEarnerUser);
  await expectErr('refused posting of B', `select post_invoice('${draftB0}', '2026-12-15')`, 'permission');
  await as(accountsUser);
  await expectOk('post B', `select post_invoice('${draftB0}', '2026-12-15')`);
  (await one(`select number from invoices where id = $1`, [draftB0])).number === 'INV-00002'
    ? ok('B is INV-00002: the refused posting left no gap') : bad('B number');
  await expectErr('void without a reason', `select void_invoice('${draftB0}', '')`, 'reason');
  await expectOk('void B', `select void_invoice('${draftB0}', 'Wrong matter')`);
  Number((await one(`select count(*) c from time_entries where matter_id = $1 and status = 'posted' and invoice_id is null`, [mB])).c) === 1
    ? ok('voiding returns its time to WIP') : bad('void WIP');
  await expectErr('void twice', `select void_invoice('${draftB0}', 'again')`, 'Only a posted');
  (await one(`select number, status from invoices where id = $1`, [draftB0])).status === 'void'
    ? ok('void invoice keeps INV-00002 as the record') : bad('void status');
}
