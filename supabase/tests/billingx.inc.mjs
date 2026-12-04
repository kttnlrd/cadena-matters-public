// CadenaX billing parity (migration 20261204000012_billing_cadenax.sql): billing notes, the worklist view,
// "Why didn't this bill?" and firm details. Imported by run.mjs after the other sections.
// run.mjs queries as the superuser, so RLS checks here switch to the authenticated role inside the transaction.
export async function billingxTests(t) {
  const { db, one, as, ok, bad, expectOk, expectErr, fe, accountsUser, feeEarnerUser } = t;
  const run = (sql) => db.transaction(async tx => { await tx.exec(sql); });
  const adminUser = '55555555-5555-5555-5555-555555555555';
  const supportUser = '66666666-6666-6666-6666-666666666666';
  const strangerUser = '77777777-7777-7777-7777-777777777777';
  await run(`
    insert into staff (email, display_name, initials, role) values
      ('admin@example.test', 'Admin Person', 'AD', 'admin'), ('support@example.test', 'Support Person', 'SU', 'support');
    insert into auth.users values ('${adminUser}', 'admin@example.test'), ('${supportUser}', 'support@example.test'),
      ('${strangerUser}', 'nobody@example.test');
    grant select, insert, delete on matter_tasks to authenticated;
    grant select, update on firm_settings to authenticated;
    insert into clients (name) values ('TEST Billing Client');
    insert into matters (client_id, title, estimate_amount) select id, 'TEST why not billed', 1000 from clients where name = 'TEST Billing Client';`);
  const mW = (await one(`select id from matters where title = 'TEST why not billed'`)).id;
  const su = (await one(`select id from staff where initials = 'SU'`)).id;
  const ad = (await one(`select id from staff where initials = 'AD'`)).id;

  // Run sql as an API user (authenticated role, RLS on); returns the query result.
  const asUser = (uid, sql) => db.transaction(async tx => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${uid}', true); set local role authenticated;`);
    return tx.query(sql);
  });
  const allowed = async (name, uid, sql, check) => {
    try {
      const r = await asUser(uid, sql);
      if (check && !check(r)) return bad(name, 'unexpected ' + JSON.stringify(r.rows?.[0] ?? r.affectedRows));
      ok(name);
    } catch (e) { bad(name, e.message.split('\n')[0]); }
  };
  const refused = async (name, uid, sql, match) => {
    try {
      const r = await asUser(uid, sql);
      if ((r.affectedRows ?? 0) === 0 && /^\s*(update|delete)/i.test(sql)) return ok(name + ' -> no rows (RLS)');
      bad(name, 'was allowed');
    } catch (e) {
      (!match || e.message.includes(match)) ? ok(name + ' -> ' + e.message.split('\n')[0]) : bad(name, e.message.split('\n')[0]);
    }
  };
  const affected = (n) => (r) => r.affectedRows === n;

  console.log('billing notes (matter tasks)');
  await allowed('fee earner adds a billing note', feeEarnerUser,
    `insert into matter_tasks (matter_id, description) values ('${mW}', 'Check the ASIC fee before billing')`, affected(1));
  const note1 = await one(`select * from matter_tasks where description like 'Check the ASIC%'`);
  note1.created_by === fe && note1.kind === 'billing_note' && note1.status === 'open'
    ? ok('note defaults: author is the fee earner, billing note, open') : bad('note defaults', JSON.stringify(note1));
  await refused('cannot add a note in someone else\'s name', feeEarnerUser,
    `insert into matter_tasks (matter_id, description, created_by) values ('${mW}', 'x', '${ad}')`, 'row-level security');
  await refused('blank note refused', feeEarnerUser, `insert into matter_tasks (matter_id, description) values ('${mW}', '  ')`, 'check');
  await refused('unknown kind refused', feeEarnerUser, `insert into matter_tasks (matter_id, kind, description) values ('${mW}', 'memo', 'x')`, 'check');
  await allowed('support (billing read) adds its own to-do', supportUser,
    `insert into matter_tasks (matter_id, kind, description) values ('${mW}', 'todo', 'Chase signed engagement')`, affected(1));
  const note2 = (await one(`select id from matter_tasks where description = 'Chase signed engagement'`)).id;
  await refused('support cannot tick the fee earner\'s note', supportUser, `update matter_tasks set status = 'done' where id = '${note1.id}'`);
  await allowed('support ticks its own to-do', supportUser, `update matter_tasks set status = 'done' where id = '${note2}'`, affected(1));
  (await one(`select done_at from matter_tasks where id = $1`, [note2])).done_at
    ? ok('done_at set when ticked') : bad('done_at not set');
  await allowed('accounts (can prepare) ticks the fee earner\'s note', accountsUser,
    `update matter_tasks set status = 'done' where id = '${note1.id}'`, affected(1));
  await allowed('and unticks it', accountsUser, `update matter_tasks set status = 'open' where id = '${note1.id}'`, affected(1));
  (await one(`select done_at from matter_tasks where id = $1`, [note1.id])).done_at === null
    ? ok('done_at cleared when unticked') : bad('done_at not cleared');
  await refused('cannot change a note\'s author', feeEarnerUser, `update matter_tasks set created_by = '${su}' where id = '${note1.id}'`, 'permission denied');
  await expectErr('author change refused even with table rights', `update matter_tasks set created_by = '${su}' where id = '${note1.id}'`, 'Only a task');
  await refused('cannot set done_at directly', feeEarnerUser, `update matter_tasks set done_at = now() where id = '${note1.id}'`, 'permission denied');
  await allowed('everyone on staff reads the notes', supportUser, `select * from matter_tasks where matter_id = '${mW}'`, (r) => r.rows.length === 2);
  await allowed('a signed-in non-staff user sees none', strangerUser, `select * from matter_tasks`, (r) => r.rows.length === 0);
  await refused('support cannot delete the fee earner\'s note', supportUser, `delete from matter_tasks where id = '${note1.id}'`);
  await allowed('support deletes its own to-do', supportUser, `delete from matter_tasks where id = '${note2}'`, affected(1));

  console.log('why didn\'t this bill?');
  await as(accountsUser);
  await run(`
    insert into time_entries (matter_id, staff_id, work_date, minutes, narration, billable) values
      ('${mW}', '${fe}', '2026-12-01', 60, 'WNB draft', true),
      ('${mW}', '${fe}', '2026-12-02', 60, 'WNB non-billable', false),
      ('${mW}', '${fe}', '2026-11-01', 60, 'WNB early', true),
      ('${mW}', '${fe}', '2026-12-03', 60, 'WNB on draft', true),
      ('${mW}', '${fe}', '2026-12-04', 60, 'WNB on posted', true),
      ('${mW}', '${fe}', '2026-12-05', 60, 'WNB written off', true);
    update time_entries set status = 'posted' where matter_id = '${mW}' and narration <> 'WNB draft';
    insert into disbursements (matter_id, incurred_on, description, amount_ex_gst, gst) values ('${mW}', '2026-12-02', 'WNB search fee', 50, 5);
    select billing_flag('on');
    update time_entries set status = 'written_off' where matter_id = '${mW}' and narration = 'WNB written off';`);
  const tid = async (narr) => (await one(`select id from time_entries where narration = $1`, [narr])).id;
  const posted = (await one(`select (create_draft_invoice('${mW}', null, null, array['${await tid('WNB on posted')}']::uuid[], null)).id`)).id;
  await db.query(`select post_invoice($1, '2026-12-06')`, [posted]);
  const postedNo = (await one(`select number from invoices where id = $1`, [posted])).number;
  await one(`select (create_draft_invoice('${mW}', null, null, array['${await tid('WNB on draft')}']::uuid[], null)).id`);

  const why = async (from, to) => (await db.query(`select * from why_not_billed($1, $2, $3)`, [mW, from, to])).rows;
  const reasons = (rows) => Object.fromEntries(rows.map((r) => [r.description, r.reason]));
  const all = await why(null, null);
  const r = reasons(all);
  r['WNB draft'] === 'draft' && r['WNB non-billable'] === 'non_billable' && r['WNB written off'] === 'written_off'
    && r['WNB on draft'] === 'on_invoice' && r['WNB on posted'] === 'on_invoice'
    ? ok('reasons: draft, non-billable, written off, on a draft, on a posted invoice') : bad('reasons', JSON.stringify(r));
  !('WNB early' in r) && !('WNB search fee' in r) && all.length === 5
    ? ok('unbilled WIP (time and disbursement) is not listed') : bad('WIP listed', JSON.stringify(r));
  const onPosted = all.find((x) => x.description === 'WNB on posted');
  const onDraft = all.find((x) => x.description === 'WNB on draft');
  onPosted.invoice_number === postedNo && onPosted.invoice_status === 'posted' && onDraft.invoice_status === 'draft' && onDraft.invoice_number === null
    ? ok(`invoice shown: ${postedNo} posted, and the unnumbered draft`) : bad('invoice columns', JSON.stringify([onPosted, onDraft]));
  const ranged = reasons(await why('2026-12-01', '2026-12-31'));
  ranged['WNB early'] === 'outside_range' && !('WNB search fee' in ranged)
    ? ok('with a date range, WIP before it is "outside the range"; WIP inside it is not listed') : bad('range', JSON.stringify(ranged));
  try {
    await db.transaction(async tx => { await tx.exec(`set local role anon`); await tx.query(`select * from why_not_billed('${mW}')`); });
    bad('anon ran why_not_billed');
  } catch (e) { e.message.includes('permission denied') ? ok('anon cannot run why_not_billed -> permission denied') : bad('anon why', e.message); }

  console.log('billing worklist view');
  const wl = await one(`select * from billing_worklist where matter_id = $1`, [mW]);
  // draft time 60 min @450 = 450; posted WIP: early 450 + disb 50; draft invoice 450 ex GST; posted invoice 450 ex GST
  Number(wl.draft_minutes) === 60 && Number(wl.draft_value) === 450 && Number(wl.posted_minutes) === 60
    && Number(wl.posted_time) === 450 && Number(wl.posted_disb) === 50 && Number(wl.draft_invoices) === 1
    && Number(wl.draft_invoice_ex_gst) === 450 && Number(wl.invoiced_ex_gst) === 450 && Number(wl.open_notes) === 1
    ? ok('worklist: draft 1h $450, posted 1h $450 + $50 disb, one draft $450, one open note') : bad('worklist', JSON.stringify(wl));
  Number(wl.estimate_used_pct) === 140
    ? ok('estimate used 140% (WIP 500 + draft 450 + invoiced 450 of 1,000)') : bad('estimate pct', wl.estimate_used_pct);
  wl.notes === 'Check the ASIC fee before billing' ? ok('open note text carried for the tooltip') : bad('notes text', wl.notes);

  console.log('firm settings');
  await allowed('any signed-in user reads the firm details', feeEarnerUser, `select * from firm_settings`, (rr) => rr.rows.length === 1 && rr.rows[0].abn === '');
  await refused('accounts (no setup) cannot change them', accountsUser, `update firm_settings set abn = '1' where id`);
  await refused('fee earner cannot change them', feeEarnerUser, `update firm_settings set abn = '1' where id`);
  await allowed('admin (setup) changes the ABN', adminUser, `update firm_settings set abn = '00 000 000 000', default_due_days = 7 where id`, affected(1));
  const fs = await one(`select * from firm_settings`);
  fs.abn === '00 000 000 000' && fs.updated_by === ad ? ok('saved and stamped with who changed it') : bad('firm settings', JSON.stringify(fs));
  await refused('no second row', adminUser, `insert into firm_settings (id) values (false)`, 'permission denied');
  await refused('cannot delete the row', adminUser, `delete from firm_settings where id`, 'permission denied');
  await refused('due days must be 0 to 365', adminUser, `update firm_settings set default_due_days = 400 where id`, 'check');
}
