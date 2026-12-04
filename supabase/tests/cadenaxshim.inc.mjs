// CadenaX front end shim (migration 20261204000013_cadenax_shim.sql): posting draft disbursements. Imported by run.mjs.
export async function cadenaxShimTests(t) {
  const { db, one, as, ok, bad, expectOk, expectErr, mA, fe, accountsUser, feeEarnerUser } = t;
  const supportUser = 'c3c3c3c3-0000-4000-8000-000000000001';
  await as(accountsUser);
  await db.exec(`
    insert into staff (email, display_name, initials, role) values ('support.shim@example.test', 'TEST Support', 'TS', 'support');
    insert into auth.users values ('${supportUser}', 'support.shim@example.test');`);
  const ts = (await one(`select id from staff where initials = 'TS'`)).id;
  const add = async (who, desc) => {
    await db.exec(`insert into disbursements (matter_id, incurred_on, description, amount_ex_gst, gst, kind, status, created_by)
      values ('${mA}', '2026-12-10', '${desc}', 50, 5, 'soft', 'draft', '${who}')`);
    return (await one(`select id from disbursements where description = $1`, [desc])).id;
  };
  const mine = await add(fe, 'shim fe draft');
  const theirs = await add(ts, 'shim support draft');
  const posted = await add(fe, 'shim already posted');
  await db.exec(`update disbursements set status = 'posted' where id = '${posted}'`);
  const status = async (id) => (await one(`select status from disbursements where id = $1`, [id])).status;

  console.log('cadenax shim: post draft disbursements');
  await as(supportUser);
  await expectErr('support cannot post someone else\'s draft', `select post_disbursements(array['${mine}']::uuid[])`, 'permission');
  await expectErr('a posted one is refused, and the batch with it', `select post_disbursements(array['${theirs}', '${posted}']::uuid[])`, 'Only a draft');
  (await status(theirs)) === 'draft' ? ok('refused batch left the draft as it was') : bad('batch not atomic');
  await expectErr('unknown id refused', `select post_disbursements(array['00000000-0000-4000-8000-000000000000']::uuid[])`, 'not found');
  await expectErr('empty list refused', `select post_disbursements(array[]::uuid[])`, 'at least one');
  await expectOk('support posts their own draft', `select post_disbursements(array['${theirs}']::uuid[])`);
  (await status(theirs)) === 'posted' ? ok('own draft now posted') : bad('own draft not posted');
  await as(feeEarnerUser);
  await expectOk('fee earner posts their draft', `select post_disbursements(array['${mine}']::uuid[])`);
  (await status(mine)) === 'posted' ? ok('fee earner draft posted') : bad('fee earner draft');
  await as(null);
  await expectErr('signed out refused', `select post_disbursements(array['${mine}']::uuid[])`, 'Not signed in');
  await as(accountsUser);
}
