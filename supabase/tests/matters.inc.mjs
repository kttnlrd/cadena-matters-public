// Matter closing rules. Runs after billing tests: A has trust nil and some unbilled WIP left; B has trust 50+1.
export async function matterTests(t) {
  const { db, one, ok, bad, expectOk, expectErr, mA, mB } = t;
  console.log('matters: closing');
  const close = (m) => `update matters set status = 'closed', closed_on = '2026-12-20' where id = '${m}'`;
  await expectErr('close B holding trust money', close(mB), 'trust balance');
  await expectErr('close A with unbilled WIP', close(mA), 'unbilled WIP');
  const blockers = (await one(`select matter_close_blockers($1) b`, [mA])).b;
  Array.isArray(blockers) && !blockers.some(b => b.startsWith('trust')) ? ok('A blockers: ' + blockers.join(', ')) : bad('A blockers', JSON.stringify(blockers));
  await db.exec(`insert into matters (client_id, title) select id, 'Matter C' from clients limit 1`);
  const mC = (await one(`select id from matters where title = 'Matter C'`)).id;
  await expectOk('close an empty matter', close(mC));
  await expectOk('reopen it', `update matters set status = 'open', closed_on = null where id = '${mC}'`);
}
