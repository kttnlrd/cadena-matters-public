// Matter view: move time to another matter and return posted time to draft
// (migration 20261204000011_matter_view.sql). Imported by run.mjs.
export async function matterViewTests(t) {
  const { db, one, as, ok, bad, expectOk, expectErr, fe, accountsUser, feeEarnerUser } = t;
  const run = (sql) => db.transaction(async tx => { await tx.exec(sql); });
  const otherUser = 'a2a2a2a2-0000-4000-8000-000000000001';
  await as(accountsUser);
  await db.exec(`
    insert into staff (email, display_name, initials, role, default_rate) values ('other@example.test', 'Other Earner', 'OE', 'fee_earner', 300);
    insert into auth.users values ('${otherUser}', 'other@example.test');`);
  const oe = (await one(`select id from staff where initials = 'OE'`)).id;
  const client = (await one(`select id from clients limit 1`)).id;
  const newMatter = async (title) => {
    await db.exec(`insert into matters (client_id, title) values ('${client}', '${title}')`);
    return (await one(`select id from matters where title = $1`, [title])).id;
  };
  const m1 = await newMatter('MV Source');
  const m2 = await newMatter('MV Target rated');
  const m3 = await newMatter('MV Target plain');
  const mClosed = await newMatter('MV Closed');
  await db.exec(`update matters set status = 'closed', closed_on = '2026-12-01' where id = '${mClosed}';
    insert into matter_rates (matter_id, staff_id, rate) values ('${m2}', '${fe}', 600);`);
  const add = async (staff, narration, status) => {
    await run(`insert into time_entries (matter_id, staff_id, work_date, minutes, narration) values ('${m1}', '${staff}', '2026-12-15', 60, '${narration}');
      ${status === 'posted' ? `update time_entries set status = 'posted' where narration = '${narration}';` : ''}`);
    return (await one(`select id from time_entries where narration = $1`, [narration])).id;
  };
  const p1 = await add(fe, 'mv posted 1', 'posted');
  const p2 = await add(fe, 'mv posted 2', 'posted');
  const p3 = await add(fe, 'mv posted 3', 'posted');
  const d1 = await add(fe, 'mv draft 1', 'draft');
  const dOther = await add(oe, 'mv other draft', 'draft');
  const pBilled = await add(fe, 'mv billed', 'posted');
  const pOff = await add(fe, 'mv written off', 'posted');
  const inv = (await one(`select (create_draft_invoice('${m1}', null, null, array['${pBilled}']::uuid[])).id`)).id;
  await db.query(`select post_invoice($1, '2026-12-16')`, [inv]);
  await run(`select billing_flag('on'); update time_entries set status = 'written_off' where id = '${pOff}';`);
  const row = (id) => one(`select matter_id, rate, amount, status from time_entries where id = $1`, [id]);
  const arr = (...ids) => `array[${ids.map(i => `'${i}'`).join(',')}]::uuid[]`;

  console.log('matter view: move time');
  await as(feeEarnerUser);
  await expectOk('fee earner moves own posted time to a matter with a rate for them', `select move_time_entries(${arr(p1)}, '${m2}')`);
  let r = await row(p1);
  r.matter_id === m2 && Number(r.rate) === 600 && Number(r.amount) === 600 && r.status === 'posted'
    ? ok('moved, re-rated to the matter rate $600, still posted') : bad('move re-rate', JSON.stringify(r));
  await expectOk('move posted time to a matter with no rate for them', `select move_time_entries(${arr(p2)}, '${m3}')`);
  r = await row(p2);
  r.matter_id === m3 && Number(r.rate) === 450 ? ok('moved, kept its $450 rate') : bad('move keep rate', JSON.stringify(r));
  await expectOk('move own draft', `select move_time_entries(${arr(d1)}, '${m3}')`);
  await expectErr('move billed time', `select move_time_entries(${arr(pBilled)}, '${m3}')`, 'on an invoice');
  await expectErr('move written-off time', `select move_time_entries(${arr(pOff)}, '${m3}')`, 'written off');
  await expectErr('move to a closed matter', `select move_time_entries(${arr(p3)}, '${mClosed}')`, 'closed');
  await expectErr('move to the matter it is on', `select move_time_entries(${arr(p3)}, '${m1}')`, 'already on matter');
  await expectErr('one refused entry refuses the lot', `select move_time_entries(${arr(p3, pBilled)}, '${m3}')`, 'on an invoice');
  (await row(p3)).matter_id === m1 ? ok('the good entry stayed put') : bad('partial move');
  await expectErr('move someone else\'s draft without others_time', `select move_time_entries(${arr(dOther)}, '${m3}')`, 'other people');
  await expectErr('posted time cannot be moved by direct update', `update time_entries set matter_id = '${m3}' where id = '${p3}'`, 'cannot be edited');

  console.log('matter view: revert to draft');
  await expectOk('revert posted time to draft', `select revert_time_to_draft(${arr(p1)})`);
  (await row(p1)).status === 'draft' ? ok('now a draft') : bad('revert', JSON.stringify(await row(p1)));
  await expectOk('the draft can be edited', `update time_entries set minutes = 30 where id = '${p1}'`);
  await expectOk('and deleted', `delete from time_entries where id = '${p1}'`);
  await expectErr('revert a draft', `select revert_time_to_draft(${arr(d1)})`, 'Only posted');
  await expectErr('revert billed time', `select revert_time_to_draft(${arr(pBilled)})`, 'on an invoice');
  await expectErr('revert written-off time', `select revert_time_to_draft(${arr(pOff)})`, 'written off');
  await expectErr('direct posted -> draft still refused', `update time_entries set status = 'draft' where id = '${p3}'`, 'return to draft');
  await as(accountsUser);
  await expectOk('write p3 down', `select * from adjust_wip(array['time'], ${arr(p3)}, 400, 'discount', true)`);
  await as(feeEarnerUser);
  await expectErr('revert written-down time', `select revert_time_to_draft(${arr(p3)})`, 'undo the adjustment');

  console.log('matter view: permissions');
  await db.exec(`insert into staff_permissions (staff_id, billing) values ('${fe}', 'read')`);
  await expectErr('fee earner without billing prepare cannot move posted time', `select move_time_entries(${arr(p2)}, '${m1}')`, 'billing prepare');
  await expectErr('fee earner without billing prepare cannot revert posted time', `select revert_time_to_draft(${arr(p2)})`, 'billing prepare');
  await expectOk('but can still move own draft', `select move_time_entries(${arr(d1)}, '${m1}')`);
  await db.exec(`delete from staff_permissions where staff_id = '${fe}'`);
  await as(accountsUser);
  await expectOk('accounts (others_time) moves a colleague\'s draft', `select move_time_entries(${arr(dOther)}, '${m3}')`);
  (await row(dOther)).matter_id === m3 && Number((await row(dOther)).rate) === 300
    ? ok('colleague\'s draft moved at their $300 rate') : bad('others draft', JSON.stringify(await row(dOther)));
  await expectErr('empty selection', `select move_time_entries('{}'::uuid[], '${m3}')`, 'at least one');
}
