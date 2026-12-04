// Finance report tests: imported by the runner after the other sections. Self-contained: own client,
// matters and a second fee earner, with all dates in 2028 so earlier fixtures cannot reach the figures.
export async function financeTests(t) {
  const { db, one, as, ok, bad, expectErr, acct, accountsUser, feeEarnerUser, fe } = t;
  const rows = async (sql, p) => (await db.query(sql, p)).rows;
  const run = (sql) => db.transaction(async tx => { await tx.exec(sql); });
  const eq = (name, actual, expected) => {
    const a = actual === null || actual === undefined ? actual : Number(actual);
    Math.abs(a - expected) < 0.005 ? ok(name + ' = ' + expected) : bad(name, `expected ${expected}, got ${actual}`);
  };
  const arr = (ids) => `array[${ids.map(i => `'${i}'`).join(',')}]::uuid[]`;

  console.log('finance: fixtures');
  await as(accountsUser);
  await run(`
    insert into staff (email, display_name, initials, role, default_rate, target_hours_per_day, billing_target_annual)
      values ('s2@example.test', 'Second Lawyer', 'S2', 'fee_earner', 300, 8, 60000);
    update staff set billing_target_annual = 120000 where id = '${fe}';
    insert into clients (name) values ('Finance Fixture Client');
    insert into matters (client_id, title, opened_on) select id, 'FX matter X', '2028-08-08' from clients where name = 'Finance Fixture Client';
    insert into matters (client_id, title) select id, 'FX matter Y' from clients where name = 'Finance Fixture Client';
    insert into matters (client_id, title) select id, 'FX matter Z' from clients where name = 'Finance Fixture Client';
    insert into staff_leave (staff_id, starts_on, ends_on) values ('${fe}', '2028-08-14', '2028-08-15');`);
  const s2 = (await one(`select id from staff where initials = 'S2'`)).id;
  const mX = (await one(`select id from matters where title = 'FX matter X'`)).id;
  const mY = (await one(`select id from matters where title = 'FX matter Y'`)).id;
  const mZ = (await one(`select id from matters where title = 'FX matter Z'`)).id;
  await run(`
    insert into time_entries (matter_id, staff_id, work_date, minutes, narration, work_type, billable) values
      ('${mX}', '${fe}', '2028-08-07', 120, 'Advice', 'ADVICE', true),
      ('${mX}', '${fe}', '2028-08-08', 60, 'Drafting', 'DRAFTING', true),
      ('${mX}', '${fe}', '2028-08-08', 60, 'Admin', 'ADMIN', false),
      ('${mX}', '${s2}', '2028-08-09', 90, 'Research', 'RESEARCH', true),
      ('${mY}', '${s2}', '2028-06-01', 60, 'Y work', 'ADVICE', true),
      ('${mZ}', '${fe}', '2028-07-03', 60, 'Z work', 'ADVICE', true),
      ('${mZ}', '${fe}', '2028-07-04', 30, 'Z draft work', 'ADVICE', true);
    update time_entries set status = 'posted' where status = 'draft' and work_date >= '2028-01-01';`);
  const feX = (await rows(`select id from time_entries where matter_id = $1 and staff_id = $2 and billable order by work_date`, [mX, fe])).map(r => r.id);
  await run(`select * from adjust_wip(array['time','time'], ${arr(feX)}, 1215, 'Courtesy discount', true);
             update wip_adjustments set created_at = '2028-08-10 10:00+00';`);
  const invX = (await one(`select (create_draft_invoice('${mX}')).id`)).id;
  await run(`select post_invoice('${invX}', '2028-08-10')`);
  const invY = (await one(`select (create_draft_invoice('${mY}')).id`)).id;
  await run(`select post_invoice('${invY}', '2028-06-01')`);
  const zIds = (await rows(`select id from time_entries where matter_id = $1 order by work_date`, [mZ])).map(r => r.id);
  await run(`select create_draft_invoice('${mZ}', null, null, ${arr([zIds[1]])}, null)`);
  await run(`select record_payment('${invX}', '2028-08-15', 1000, 'eft')`);
  const tx = (lines) => `select post_trust_transaction('${acct}', 'receipt', '2028-08-11', 'eft', 'Payer', 'desc', '${JSON.stringify(lines)}'::jsonb, 'REF', null)`;
  await run(tx([{ matter_id: mZ, amount: 600 }]));
  await run(tx([{ matter_id: mX, amount: 500 }]));
  const invNoX = (await one(`select number from invoices where id = $1`, [invX])).number;
  const total = (await one(`select total from invoices where id = $1`, [invX])).total;
  eq('invoice X total (1215 + 450 + GST 166.50)', total, 1831.5);

  const T = Number((await one(`select sum(target_hours_per_day) s from staff where active and role in ('admin', 'fee_earner')`)).s);

  console.log('finance: 1 productivity');
  const prod = await rows(`select * from fin_productivity('2028-08-01', '2028-08-31', 'week') order by period_from`);
  prod.length === 5 && String(prod[0].period_from).includes('2028') ? ok('five weekly buckets cover August') : bad('buckets', prod.length);
  const w2 = prod[1], w3 = prod[2];
  eq('week 2 chargeable minutes', w2.chargeable_minutes, 270);
  eq('week 2 non-chargeable minutes', w2.nonchargeable_minutes, 60);
  eq('week 2 value recorded', w2.recorded_value, 1800);
  eq('week 2 billed fees', w2.billed, 1665);
  eq('week 2 collected', w2.collected, 0);
  eq('week 2 capacity hours (5 days x targets)', w2.capacity_hours, 5 * T);
  eq('week 3 collected', w3.collected, 1000);
  eq('week 3 capacity less 2 leave days of 6h', w3.capacity_hours, 5 * T - 12);
  const mon = await rows(`select * from fin_productivity('2028-08-01', '2028-08-31', 'month')`);
  mon.length === 1 && Number(mon[0].billed) === 1665 && Number(mon[0].collected) === 1000 ? ok('month bucket totals') : bad('month bucket', JSON.stringify(mon));
  const wt = await rows(`select * from fin_work_types('2028-08-01', '2028-08-31')`);
  const admin = wt.find(r => r.work_type === 'ADMIN');
  admin && admin.chargeable === false && Number(admin.minutes) === 60 && wt.length === 4 ? ok('work types: ADMIN non-chargeable 60 min, four types') : bad('work types', JSON.stringify(wt));

  console.log('finance: 2 fee earners');
  const fw = (await rows(`select * from fin_fee_earners('2028-08-07', '2028-08-13', '${fe}')`))[0];
  eq('FE working days', fw.working_days, 5);
  eq('FE target hours', fw.target_hours, 30);
  eq('FE chargeable minutes', fw.chargeable_minutes, 180);
  eq('FE non-chargeable minutes', fw.nonchargeable_minutes, 60);
  eq('FE utilisation %', fw.utilisation_pct, 10);
  eq('FE recorded value', fw.recorded_value, 1350);
  eq('FE billed (net of write-down)', fw.billed_value, 1215);
  eq('FE realisation %', fw.realisation_pct, 90);
  const fl = (await rows(`select * from fin_fee_earners('2028-08-07', '2028-08-20', '${fe}')`))[0];
  eq('FE working days with 2 leave days', fl.working_days, 8);
  eq('FE utilisation with leave (180 min / 48 h)', fl.utilisation_pct, 6.3);
  const all = await rows(`select * from fin_fee_earners('2028-08-07', '2028-08-13')`);
  const s2r = all.find(r => r.staff_id === s2);
  s2r && Number(s2r.billed_value) === 450 && Number(s2r.realisation_pct) === 100 ? ok('S2 billed 450, realisation 100%') : bad('S2 row', JSON.stringify(s2r));

  console.log('finance: 3 billing target');
  const bt = await rows(`select * from fin_billing_target('2028-08-31')`);
  const btFe = bt.find(r => r.staff_id === fe), btS2 = bt.find(r => r.staff_id === s2);
  const btFirm = bt.find(r => r.row_kind === 'firm'), btUn = bt.find(r => r.row_kind === 'unattributed');
  String(btFe.fy_start).includes('2028') && String(btFe.fy_end).includes('2029') ? ok('financial year is 1 Jul 2028 - 30 Jun 2029') : bad('fy', btFe.fy_start);
  eq('FE pro rata target (62/365 of 120,000)', btFe.pro_rata_target, 20383.56);
  eq('FE billed YTD', btFe.billed_ytd, 1215);
  eq('FE variance', btFe.variance, -19168.56);
  eq('FE % of target', btFe.pct_of_target, 6);
  eq('S2 pro rata target', btS2.pro_rata_target, 10191.78);
  eq('firm annual target', btFirm.annual_target, 180000);
  eq('firm billed YTD', btFirm.billed_ytd, 1665);
  eq('unattributed billed', btUn.billed_ytd, 0);
  eq('previous-year billing excluded (as at 30 Jun 2028)',
    (await rows(`select * from fin_billing_target('2028-06-30') where row_kind = 'firm'`))[0].billed_ytd, 300);

  console.log('finance: 4 debtors');
  const dOct = (await rows(`select * from fin_debtors('2028-10-15') where client_name = 'Finance Fixture Client' order by invoice_date`));
  dOct.length === 2 ? ok('two invoices owing at 15 Oct 2028') : bad('debtors count', dOct.length);
  eq('Y owing', dOct[0].owing, 330); eq('Y days past due', dOct[0].days_past_due, 122); eq('Y 90+', dOct[0].d90_plus, 330);
  eq('X owing after $1,000 paid', dOct[1].owing, 831.5); eq('X days past due', dOct[1].days_past_due, 52); eq('X 31-60', dOct[1].d31_60, 831.5);
  const cl = (await rows(`select * from fin_debtors_by_client('2028-10-15') where client_name = 'Finance Fixture Client'`))[0];
  eq('client total owing', cl.owing, 1161.5); eq('client 31-60', cl.d31_60, 831.5); eq('client 90+', cl.d90_plus, 330);
  const dAug = (await rows(`select * from fin_debtors('2028-08-12') where client_name = 'Finance Fixture Client' order by invoice_date`));
  eq('as at 12 Aug: payment of 15 Aug not counted, X owing', dAug[1].owing, 1831.5);
  eq('as at 12 Aug: X is current', dAug[1].current_amt, 1831.5);
  eq('as at 12 Aug: Y 31-60 (58 days)', dAug[0].d31_60, 330);

  console.log('finance: 5 WIP and trust');
  const wtr = await rows(`select * from fin_wip_trust()`);
  const zr = wtr.find(r => r.matter_id === mZ), xr = wtr.find(r => r.matter_id === mX);
  eq('Z WIP (the 60 min not on the draft)', zr.wip, 450); eq('Z draft invoice', zr.draft_amount, 247.5);
  eq('Z trust', zr.trust_balance, 600); zr.trust_covers === true ? ok('Z trust covers WIP + owing') : bad('Z covers');
  eq('X owing', xr.owing, 831.5); eq('X trust', xr.trust_balance, 500);
  xr.trust_covers === false ? ok('X trust (500) does not cover 831.50 owing') : bad('X covers');

  console.log('finance: 6 realisation');
  const rm = (await rows(`select * from fin_realisation_matters('2028-08-01', '2028-08-31')`)).find(r => r.matter_id === mX);
  eq('X recorded', rm.recorded, 1800); eq('X billed', rm.billed, 1665); eq('X collected (1665 x 1000/1831.50)', rm.collected, 909.09);
  eq('X write-downs', rm.write_downs, -135); eq('X write-ups', rm.write_ups, 0); eq('X realisation %', rm.realisation_pct, 92.5);
  const rs = (await rows(`select * from fin_realisation_staff('2028-08-01', '2028-08-31')`)).find(r => r.staff_id === fe);
  eq('FE recorded', rs.recorded, 1350); eq('FE billed', rs.billed, 1215); eq('FE collected', rs.collected, 663.39);
  eq('FE write-downs', rs.write_downs, -135); eq('FE realisation %', rs.realisation_pct, 90);
  (await rows(`select * from fin_realisation_matters('2028-09-01', '2028-09-30')`)).length === 0
    ? ok('nothing billed or adjusted in September') : bad('september realisation');

  console.log('finance: 7 invoices and receipts');
  const inv = await rows(`select * from fin_invoices('2028-08-01', '2028-08-31')`);
  inv.length === 1 && inv[0].number === invNoX && inv[0].status === 'posted' && inv[0].client_name === 'Finance Fixture Client'
    ? ok(`one invoice ${invNoX} in August`) : bad('invoices', JSON.stringify(inv));
  eq('invoice fees', inv[0].fees_ex_gst, 1665); eq('invoice disb', inv[0].disb_ex_gst, 0); eq('invoice GST', inv[0].gst, 166.5); eq('invoice total', inv[0].total, 1831.5);
  const rc = await rows(`select * from fin_receipts('2028-08-01', '2028-08-31')`);
  rc.length === 1 && rc[0].invoice_number === invNoX && rc[0].method === 'eft' && Number(rc[0].amount) === 1000
    ? ok('one receipt: $1,000 EFT against the invoice') : bad('receipts', JSON.stringify(rc));

  console.log('finance: 8 weekly');
  const ws = (await rows(`select * from fin_weekly_summary('2028-08-09')`))[0];
  String(ws.week_start).includes('2028') ? ok('week resolves to its Monday') : bad('week start');
  eq('week value recorded', ws.value_recorded, 1800); eq('invoices posted', ws.invoices_posted, 1); eq('invoice fees', ws.invoices_fees, 1665);
  eq('cash received (payment is next week)', ws.cash_received, 0); eq('matters opened', ws.matters_opened, 1);
  eq('trust in', ws.trust_in, 1100); eq('trust out', ws.trust_out, 0);
  eq('next week cash', (await one(`select cash_received c from fin_weekly_summary('2028-08-14')`)).c, 1000);
  const grid = await rows(`select * from fin_weekly_grid('2028-08-07')`);
  const cell = (s, d) => Number(grid.find(g => g.staff_id === s && String(g.work_date).startsWith(d) || g.staff_id === s && g.work_date?.toISOString?.().startsWith(d))?.minutes);
  grid.length === 3 && cell(fe, '2028-08-07') === 120 && cell(fe, '2028-08-08') === 120 && cell(s2, '2028-08-09') === 90
    ? ok('grid: FE Mon 120, Tue 120; S2 Wed 90') : bad('grid', JSON.stringify(grid));

  console.log('finance: permissions');
  await as(feeEarnerUser);
  const calls = [
    `fin_productivity('2028-08-01', '2028-08-31')`, `fin_work_types('2028-08-01', '2028-08-31')`,
    `fin_fee_earners('2028-08-01', '2028-08-31')`, `fin_billing_target('2028-08-31')`, `fin_debtors('2028-08-31')`,
    `fin_debtors_by_client('2028-08-31')`, `fin_wip_trust()`, `fin_realisation_matters('2028-08-01', '2028-08-31')`,
    `fin_realisation_staff('2028-08-01', '2028-08-31')`, `fin_invoices('2028-08-01', '2028-08-31')`,
    `fin_receipts('2028-08-01', '2028-08-31')`, `fin_weekly_grid('2028-08-07')`, `fin_weekly_summary('2028-08-07')`,
  ];
  for (const c of calls) await expectErr('fee earner refused ' + c.split('(')[0], `select * from ${c}`, 'You do not have permission to view firm figures');
  await expectErr('fee earner refused another person', `select * from fin_fee_earners('2028-08-01', '2028-08-31', '${s2}')`, 'You do not have permission');
  const own = await rows(`select * from fin_fee_earners('2028-08-07', '2028-08-13', '${fe}')`);
  own.length === 1 && Number(own[0].billed_value) === 1215 ? ok('fee earner sees their own figures') : bad('own report', JSON.stringify(own));
  await as(accountsUser);
}
