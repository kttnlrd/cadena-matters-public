// Matter numbers by practice area (migration 20261204000006_matter_numbers.sql).
export async function numberTests(t) {
  const { db, one, ok, bad, expectErr } = t;
  console.log('matters: numbering');
  const client = (await one(`select id from clients limit 1`)).id;
  const open = async (area, title) => {
    try {
      await db.transaction(async tx => { await tx.query(`insert into matters (client_id, title, area) values ($1, $2, $3)`, [client, title, area]); });
    } catch (e) { return e.message; }
    return (await one(`select number from matters where title = $1`, [title])).number;
  };
  const first = (await one(`select min(number) as number from matters where area = 'T'`)).number;
  first === 'T-1000' ? ok('first matter is T-1000') : bad('renumber', first);
  const c1 = await open('C', 'Num C1'), c2 = await open('C', 'Num C2'), a1 = await open('A', 'Num A1');
  c1 === 'C-1000' && c2 === 'C-1001' && a1 === 'A-1000' ? ok(`areas count separately: ${c1}, ${c2}, ${a1}`) : bad('area numbers', `${c1} ${c2} ${a1}`);
  const bad1 = await open('Z', 'Num Z');
  bad1.includes('practice_areas') || bad1.includes('Unknown') ? ok('unknown area refused') : bad('unknown area', bad1);
  await open('C', null);   // refused (no title) after the number was drawn
  const c3 = await open('C', 'Num C3');
  c3 === 'C-1002' ? ok('refused opening left no gap: C-1002') : bad('gap', c3);
  const tmax = (await one(`select max(substring(number from 3)::int) m from matters where area = 'T'`)).m;
  const tn = await open('T', 'Num T next');
  tn === `T-${tmax + 1}` ? ok(`tax continues from existing: ${tn}`) : bad('tax next', tn);
  await expectErr('change a matter number', `update matters set number = 'T-1' where title = 'Num C1'`, "can't change");
  await expectErr('change a matter area', `update matters set area = 'T' where title = 'Num C1'`, "can't change");
}

export async function clientNumberTests(t) {
  const { db, one, ok, bad, expectErr } = t;
  console.log('clients: numbering');
  const first = (await one(`select min(number) n from clients`)).n;
  first === '10000' ? ok('first client is 10000') : bad('first client', first);
  try { await db.transaction(async tx => { await tx.query(`insert into clients (name) values (null)`); }); } catch {}
  await db.exec(`insert into clients (name) values ('Numbering Client')`);
  const n = (await one(`select number from clients where name = 'Numbering Client'`)).number;
  const max = (await one(`select count(*) c from clients`)).c;
  n === String(9999 + Number(max)) ? ok(`next client ${n}, no gap after a refused insert`) : bad('client next', n);
  await expectErr('change a client number', `update clients set number = '12345' where name = 'Numbering Client'`, "can't change");
}
