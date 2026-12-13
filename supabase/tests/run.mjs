// Runs the migrations in an in-memory Postgres (PGlite) with a stub of Supabase auth,
// then checks security and money rules. Run: npm run test:db

import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const dir = fileURLToPath(new URL("../migrations", import.meta.url));
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key, raw_user_meta_data jsonb, email text, email_confirmed_at timestamptz, is_anonymous boolean default true, last_sign_in_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
create publication supabase_realtime;
grant usage on schema public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`);
for (const f of fs.readdirSync(dir).sort()) { await db.exec(fs.readFileSync(`${dir}/${f}`, 'utf8')); console.log('applied', f); }
const U = { a: '11111111-1111-1111-1111-111111111111', b: '22222222-2222-2222-2222-222222222222', c: '33333333-3333-3333-3333-333333333333' };
await db.exec(`insert into auth.users (id, raw_user_meta_data) values ('${U.a}', '{"display_name":"Uday"}'), ('${U.b}', '{"display_name":"Arjun"}'), ('${U.c}', '{}')`);
async function as(u, sql, params) {
  await db.exec(`reset role; set request.jwt.claim.sub = '${u}'; set role authenticated;`);
  try { const r = await db.query(sql, params); return r.rows; } catch (e) { return 'ERR ' + e.message; } finally { await db.exec('reset role'); }
}
const ok = (name, cond, extra='') => console.log(cond ? 'PASS' : 'FAIL', name, cond ? '' : JSON.stringify(extra));
let r = await as(U.a, `select * from create_bike('Pulsar 150', 'DL 5S CK 2217')`); const g = r[0]; ok('create bike', g?.invite_code?.length === 9, r);
r = await as(U.b, `select * from join_bike($1)`, [g.invite_code.toLowerCase()]); ok('partner joins (lowercase code)', r[0]?.id === g.id, r);
r = await as(U.c, `select * from join_bike($1)`, [g.invite_code]); ok('third person blocked', String(r).includes('BIKE_FULL'), r);
r = await as(U.c, `select * from rides`); ok('outsider sees no rides', Array.isArray(r) && r.length === 0, r);
r = await as(U.c, `select * from start_ride($1)`, [g.id]); ok('outsider cannot start', String(r).includes('NOT_MEMBER'), r);
r = await as(U.a, `insert into rides (group_id, started_by, rider_ids) values ($1, $2, array[$2]::uuid[])`, [g.id, U.a]); ok('direct insert denied', String(r).startsWith('ERR'), r);
r = await as(U.a, `select * from start_ride($1)`, [g.id]); const ride = r[0]; ok('Uday starts ride', ride?.status === 'active', r);
r = await as(U.b, `select * from start_ride($1)`, [g.id]); ok('Arjun blocked while busy', String(r).includes('BIKE_BUSY'), r);
r = await as(U.a, `select * from start_ride($1)`, [g.id]); ok('retry is idempotent', r[0]?.id === ride.id, r);
const t0 = new Date(ride.started_at).getTime();
const pts = Array.from({ length: 50 }, (_, i) => ({ seq: i, lat: 28.6 + i * 0.0002, lng: 77.2, accuracy: 5, speed: 8, t: t0 - 110000 + i * 2000 }));
r = await as(U.b, `select add_ride_points($1, $2)`, [ride.id, JSON.stringify(pts)]); ok('partner cannot add points', String(r).includes('NOT_YOUR_RIDE'), r);
r = await as(U.a, `select add_ride_points($1, $2)`, [ride.id, JSON.stringify(pts)]); ok('points stored', r[0]?.add_ride_points === 50, r);
await db.exec('reset role'); r = (await db.query(`select ride_points_km($1) as km`, [ride.id])).rows; ok('server distance ~1.09 km', Math.abs(Number(r[0]?.km) - 1.09) < 0.02, r);
r = await as(U.a, `select * from end_ride($1, 500)`, [ride.id]); ok('impossible distance rejected', String(r).includes('BAD_DISTANCE'), r);
await db.exec(`update rides set started_at = now() - interval '10 minutes' where id = '${ride.id}'`);
r = await as(U.a, `select * from end_ride($1, 1.09)`, [ride.id]); ok('ride ends with mileage snapshot', r[0]?.status === 'completed' && Number(r[0].km_per_litre) === 35, r);
r = await as(U.a, `select add_ride_points($1, $2)`, [ride.id, JSON.stringify(pts)]); ok('no points after ride ended', String(r).includes('RIDE_NOT_ACTIVE'), r);
await as(U.a, `select update_bike($1, p_km_per_litre => 40)`, [g.id]);
r = await as(U.a, `select km_per_litre from rides where id = $1`, [ride.id]); ok('mileage change does not rewrite past ride', Number(r[0]?.km_per_litre) === 35, r);
r = await as(U.a, `select * from recalculate_ride($1, 40, 'calibrated')`, [ride.id]); ok('explicit recalculation', Number(r[0]?.km_per_litre) === 40, r);
r = await as(U.b, `select * from set_ride_together($1, true)`, [ride.id]); ok('partner confirms together', r[0]?.rider_ids?.length === 2, r);
r = await as(U.a, `select count(*)::int n from ride_edits`); ok('edits logged', r[0]?.n === 2, r);
const split = (a, b) => JSON.stringify([{ user_id: U.a, amount: a }, { user_id: U.b, amount: b }]);
r = await as(U.a, `select * from add_fuel_purchase($1, 2, 210, $2, $3)`, [g.id, U.a, split(105, 100)]); ok('bad split rejected', String(r).includes('BAD_SPLIT'), r);
r = await as(U.a, `select * from add_fuel_purchase($1, 210, 2, $2, $3)`, [g.id, U.a, split(1, 1)]); ok('swapped litres/amount rejected', String(r).includes('BAD_AMOUNT'), r);
r = await as(U.a, `select * from add_fuel_purchase($1, 2, 210, $2, $3)`, [g.id, U.a, JSON.stringify([{ user_id: U.c, amount: 210 }])]); ok('outsider contribution rejected', String(r).includes('BAD_SPLIT'), r);
r = await as(U.a, `select * from add_fuel_purchase($1, 2, 210, $2, $3, 'HP Sector 21')`, [g.id, U.a, split(105, 105)]); ok('valid purchase', r[0]?.amount == 210, r);
r = await as(U.b, `select * from record_payment($1, $2, $3, 50)`, [g.id, U.b, U.a]); ok('payment recorded', r[0]?.amount == 50, r);
r = await as(U.b, `select * from start_ride($1, true)`, [g.id]); const r2 = r[0]; ok('together ride start', r2?.rider_ids?.length === 2, r);
r = await as(U.a, `select * from release_stale_ride($1)`, [g.id]); ok('fresh ride not releasable', String(r).includes('NOT_STALE'), r);
await db.exec(`update rides set started_at = now() - interval '2 hours' where id = '${r2.id}'`);
r = await as(U.a, `select * from release_stale_ride($1)`, [g.id]); ok('stale ride released by partner', r[0]?.status === 'completed', r);
r = await as(U.c, `select * from profiles`); ok('outsider sees only self', r.length === 1, r);
r = await as(U.a, `select display_name from profiles order by display_name`); ok('partner profile visible', r.map(x=>x.display_name).join() === 'Arjun,Uday', r);
// race: two concurrent start attempts cannot both succeed (unique index)
r = await as(U.a, `insert into rides (group_id, started_by, rider_ids) values ($1,$2,array[$2]::uuid[])`, [g.id, U.a]);
await db.exec(`reset role; insert into rides (group_id, started_by, rider_ids) values ('${g.id}','${U.a}',array['${U.a}']::uuid[])`);
try { await db.exec(`insert into rides (group_id, started_by, rider_ids) values ('${g.id}','${U.b}',array['${U.b}']::uuid[])`); ok('index blocks second active ride', false); } catch (e) { ok('index blocks second active ride', /unique/.test(e.message)); }
// 4: full tank + service
r = await as(U.a, `select * from add_fuel_purchase(p_group => $1, p_litres => 3, p_amount => 315, p_paid_by => $2, p_contributions => $3, p_full => true)`, [g.id, U.a, split(157.5, 157.5)]); ok('full-tank purchase (named args)', r[0]?.full_tank === true, r);
r = await as(U.a, `select * from add_fuel_purchase(p_group => $1, p_litres => 1, p_amount => 105, p_paid_by => $2, p_contributions => $3)`, [g.id, U.a, split(52.5, 52.5)]); ok('purchase without full flag', r[0]?.full_tank === false, r);
r = await as(U.c, `select * from set_service($1, 4000, true)`, [g.id]); ok('outsider cannot set service', String(r).includes('NOT_MEMBER'), r);
r = await as(U.b, `select * from set_service($1, 4000, true)`, [g.id]); ok('partner sets service interval', r[0]?.service_interval_km === 4000, r);
r = await as(U.b, `select * from set_service($1, 100)`, [g.id]); ok('silly interval rejected', String(r).includes('BAD_AMOUNT'), r);
r = await as(U.a, `update bike_groups set last_service_at = now() where id = $1`, [g.id]); ok('direct service update denied', String(r).startsWith('ERR'), r);
// 5: rides by hand, edits with reasons, history, owner controls
await db.exec(`reset role; update rides set status = 'discarded', ended_at = coalesce(ended_at, now()) where status = 'active'`);
const iso = (minAgo) => new Date(Date.now() - minAgo * 60000).toISOString();
r = await as(U.c, `select * from add_past_ride($1, $2, $3, 7, $4)`, [g.id, iso(600), iso(570), [U.c]]); ok('outsider cannot add past ride', String(r).includes('NOT_MEMBER'), r);
r = await as(U.a, `select * from add_past_ride($1, $2, $3, 7, $4)`, [g.id, iso(600), iso(570), [U.c]]); ok('past ride rider must be a member', String(r).includes('BAD_RIDERS'), r);
r = await as(U.a, `select * from add_past_ride($1, $2, $3, 90, $4)`, [g.id, iso(600), iso(570), [U.a]]); ok('past ride too fast rejected', String(r).includes('BAD_DISTANCE'), r);
r = await as(U.a, `select * from add_past_ride($1, $2, $3, 7, $4)`, [g.id, iso(-60), iso(-90), [U.a]]); ok('future / reversed time rejected', String(r).includes('BAD_TIME'), r);
r = await as(U.a, `select * from add_past_ride($1, $2, $3, 7, $4)`, [g.id, iso(200 * 24 * 60), iso(200 * 24 * 60 - 30), [U.a]]); ok('very old ride rejected', String(r).includes('TOO_OLD'), r);
r = await as(U.a, `select * from add_past_ride($1, $2, $3, 7, $4, 'Forgot phone')`, [g.id, iso(600), iso(570), [U.a]]); const past = r[0];
ok('past ride added', past?.source === 'entered' && past?.status === 'completed' && Number(past.km_per_litre) === 40, r);
r = await as(U.b, `select * from add_past_ride($1, $2, $3, 3, $4)`, [g.id, iso(590), iso(580), [U.b]]); ok('overlapping ride rejected', String(r).includes('RIDE_OVERLAP'), r);
r = await as(U.b, `select * from edit_ride($1, '', 8)`, [past.id]); ok('edit needs a reason', String(r).includes('REASON_REQUIRED'), r);
r = await as(U.b, `select * from edit_ride($1, 'Odometer says 8', 8)`, [past.id]); ok('partner edits ride with reason', Number(r[0]?.distance_km) === 8, r);
r = await as(U.a, `select kind, actor_name, before, after, reason from activity_log where target_id = $1 order by id`, [past.id]);
ok('ride history kept', r.length === 2 && r[0].kind === 'ride_added' && r[1].kind === 'ride_edited' && r[1].actor_name === 'Arjun'
  && Number(r[1].before.distance_km) === 7 && Number(r[1].after.distance_km) === 8 && r[1].reason === 'Odometer says 8', r);
r = await as(U.a, `delete from activity_log`); ok('history cannot be deleted', String(r).startsWith('ERR'), r);
r = await as(U.a, `update activity_log set reason = 'x'`); ok('history cannot be edited', String(r).startsWith('ERR'), r);
r = await as(U.c, `select * from activity_log`); ok('outsider sees no history', Array.isArray(r) && r.length === 0, r);
r = await as(U.b, `select * from discard_ride($1)`, [past.id]); ok("deleting partner's ride needs reason", String(r).includes('REASON_REQUIRED'), r);
r = await as(U.b, `select * from discard_ride($1, 'Double entry')`, [past.id]); ok('partner deletes with reason', r[0]?.status === 'discarded', r);
r = await as(U.a, `select kind, reason from activity_log where target_id = $1 and kind = 'ride_deleted'`, [past.id]); ok('delete logged', r[0]?.reason === 'Double entry', r);
r = await as(U.a, `select * from add_fuel_purchase($1, 2, 210, $2, $3)`, [g.id, U.a, split(105, 105)]); const fp = r[0];
r = await as(U.b, `select * from edit_fuel_purchase($1, 'Bill said 220', 2, 220, $2, $3)`, [fp.id, U.a, split(110, 100)]); ok('fuel edit split must match', String(r).includes('BAD_SPLIT'), r);
r = await as(U.b, `select * from edit_fuel_purchase($1, '', 2, 220, $2, $3)`, [fp.id, U.a, split(110, 110)]); ok('fuel edit needs reason', String(r).includes('REASON_REQUIRED'), r);
r = await as(U.b, `select * from edit_fuel_purchase($1, 'Bill said 220', 2, 220, $2, $3)`, [fp.id, U.a, JSON.stringify([{ user_id: U.a, amount: 220 }])]); ok('fuel edited', Number(r[0]?.amount) === 220, r);
r = await as(U.a, `select user_id, amount from fuel_contributions where purchase_id = $1`, [fp.id]); ok('split replaced', r.length === 1 && Number(r[0].amount) === 220, r);
r = await as(U.a, `select kind, before, after from activity_log where target_id = $1 order by id`, [fp.id]);
ok('fuel history: added + edited with old split', r.length === 2 && r[0].kind === 'fuel_added' && Number(r[1].before.amount) === 210 && r[1].before.split.length === 2 && r[1].after.split.length === 1, r);
r = await as(U.a, `select * from void_fuel_purchase($1)`, [fp.id]); ok('fuel delete needs reason', String(r).includes('REASON_REQUIRED'), r);
r = await as(U.a, `select * from void_fuel_purchase($1, 'Added twice')`, [fp.id]); ok('fuel deleted with reason', r[0]?.voided_at != null, r);
r = await as(U.a, `select count(*)::int n from activity_log where target_id = $1 and kind = 'fuel_deleted'`, [fp.id]); ok('fuel delete logged', r[0]?.n === 1, r);
r = await as(U.a, `select array_agg(distinct kind order by kind) k from activity_log where kind in ('payment', 'member_joined', 'bike_edited', 'service', 'ride_edited')`);
ok('payments, joins, mileage, service and together-changes logged', JSON.stringify(r[0]?.k) === JSON.stringify(['bike_edited', 'member_joined', 'payment', 'ride_edited', 'service']), r);
r = await as(U.b, `select * from new_invite_code($1)`, [g.id]); ok('only owner changes code', String(r).includes('NOT_OWNER'), r);
r = await as(U.b, `select remove_member($1, $2)`, [g.id, U.a]); ok('partner cannot remove owner', String(r).includes('NOT_OWNER'), r);
r = await as(U.a, `select remove_member($1, $2)`, [g.id, U.a]); ok('owner cannot remove self', String(r).includes('CANNOT_REMOVE_OWNER'), r);
r = await as(U.a, `select * from new_invite_code($1)`, [g.id]); ok('owner gets a new code', r[0]?.invite_code && r[0].invite_code !== g.invite_code, r);
r = await as(U.c, `select * from join_bike($1)`, [g.invite_code]); ok('old code stops working', String(r).includes('BAD_CODE'), r);
r = await as(U.a, `select remove_member($1, $2)`, [g.id, U.b]); ok('owner removes partner', !String(r).startsWith('ERR'), r);
r = await as(U.b, `select * from rides`); ok('removed rider loses access', Array.isArray(r) && r.length === 0, r);
r = await as(U.a, `select kind, before ->> 'name' as name from activity_log where kind in ('member_removed', 'code_changed') order by id`);
ok('removal and code change logged', r.length === 2 && r[0].kind === 'code_changed' && r[1].name === 'Arjun', r);
r = await as(U.a, `select log_activity($1, 'payment', null, null, null)`, [g.id]); ok('app cannot write history directly', String(r).startsWith('ERR'), r);
// 6: approval, flags, together detection, places, expenses, odometer, files
const V = { d: '44444444-4444-4444-4444-444444444444', e: '55555555-5555-5555-5555-555555555555' };
await db.exec(`reset role; insert into auth.users values ('${V.d}', '{"display_name":"Riya"}'), ('${V.e}', '{"display_name":"Kabir"}')`);
r = await as(V.d, `select * from create_bike('Activa')`); const h = r[0];
await as(V.e, `select * from join_bike($1)`, [h.invite_code]);
r = await as(V.d, `select * from add_past_ride($1, $2, $3, 5, $4)`, [h.id, iso(300), iso(280), [V.d]]); ok('own solo ride needs no approval', r[0]?.pending_for === null, r);
r = await as(V.d, `select * from add_past_ride($1, $2, $3, 6, $4)`, [h.id, iso(260), iso(240), [V.d, V.e]]); const tg = r[0];
ok('together ride added by hand waits for partner', tg?.pending_for === V.e, r);
r = await as(V.d, `select * from add_past_ride($1, $2, $3, 4, $4)`, [h.id, iso(230), iso(220), [V.e]]); const forE = r[0];
ok("ride put on partner waits for partner", forE?.pending_for === V.e, r);
r = await as(V.d, `select * from approve_ride($1)`, [tg.id]); ok('adder cannot approve own entry', String(r).includes('NOTHING_TO_APPROVE'), r);
r = await as(V.e, `select * from approve_ride($1)`, [tg.id]); ok('partner approves', r[0]?.pending_for === null && r[0]?.approved_by === V.e, r);
r = await as(V.d, `select * from edit_ride($1, 'only me after all', p_rider_ids => $2)`, [tg.id, [V.d]]); ok('lowering partner share needs no approval', r[0]?.pending_for === null, r);
r = await as(V.d, `select * from edit_ride($1, 'longer than I thought', 9)`, [forE.id]); ok('raising partner km keeps it pending', r[0]?.pending_for === V.e, r);
r = await as(V.e, `select * from edit_ride($1, 'it was 7', 7)`, [forE.id]); ok("partner's own correction settles it", r[0]?.pending_for === null, r);
r = await as(V.e, `select * from flag_ride($1, '')`, [tg.id]); ok('flag needs a reason', String(r).includes('REASON_REQUIRED'), r);
r = await as(V.e, `select * from flag_ride($1, 'I was in college then')`, [tg.id]); ok('partner flags a ride', r[0]?.flagged_by === V.e, r);
r = await as(V.d, `select * from clear_flag($1)`, [tg.id]); ok('only the flagger clears it', String(r).includes('NOT_YOUR_FLAG'), r);
r = await as(V.e, `select * from clear_flag($1)`, [tg.id]); ok('flagger clears it', r[0]?.flagged_by === null, r);
r = await as(V.d, `select array_agg(kind order by id) k from activity_log where target_id = $1`, [tg.id]);
ok('approval and flags logged', JSON.stringify(r[0]?.k) === JSON.stringify(['ride_added', 'ride_approved', 'ride_edited', 'ride_flagged', 'flag_cleared']), r);
r = await as(V.d, `update rides set pending_for = null where id = $1`, [forE.id]); ok('approval cannot be faked directly', String(r).startsWith('ERR'), r);
// live ride marked together by the rider waits; partner joining by GPS does not
r = await as(V.d, `select * from start_ride($1, true)`, [h.id]); const lr = r[0];
await db.exec(`reset role; update rides set started_at = now() - interval '5 minutes' where id = '${lr.id}'`);
r = await as(V.d, `select * from end_ride($1, 1)`, [lr.id]); ok('together ride started by rider waits for partner', r[0]?.pending_for === V.e, r);
r = await as(V.e, `select * from set_ride_together($1, true)`, [lr.id]); ok('partner confirming together approves', r[0]?.pending_for === null, r);
r = await as(V.d, `select * from start_ride($1)`, [h.id]); const ar = r[0];
const now = Date.now();
const track = Array.from({ length: 30 }, (_, i) => ({ seq: i, lat: 19.07 + i * 0.0003, lng: 72.87, accuracy: 5, speed: 9, t: now - 58000 + i * 2000 }));
await as(V.d, `select add_ride_points($1, $2)`, [ar.id, JSON.stringify(track)]);
const near = [0, 10, 20, 29].map((i) => ({ lat: track[i].lat + 0.0002, lng: 72.87, t: track[i].t + 1000 }));
const far = near.map((p) => ({ ...p, lat: p.lat + 0.01 }));
r = await as(V.e, `select * from auto_join_ride($1, $2)`, [h.id, JSON.stringify(near.slice(0, 2))]); ok('join needs enough samples', String(r).includes('BAD_POINTS'), r);
r = await as(V.e, `select * from auto_join_ride($1, $2)`, [h.id, JSON.stringify(far)]); ok('phone 1 km away does not join', String(r).includes('NOT_TOGETHER'), r);
r = await as(V.e, `select * from auto_join_ride($1, $2)`, [h.id, JSON.stringify(near)]); ok('phone moving with the bike joins', r[0]?.rider_ids?.length === 2 && r[0]?.partner_ok === true, r);
await db.exec(`reset role; update rides set started_at = now() - interval '5 minutes' where id = '${ar.id}'`);
// places name the ride when it ends
r = await as(V.d, `select * from save_place($1, 'Flat', 19.07, 72.87)`, [h.id]); ok('place saved', r[0]?.name === 'Flat', r);
await as(V.e, `select * from save_place($1, 'College', $2, 72.87)`, [h.id, track[29].lat]);
r = await as(V.d, `select * from end_ride($1, 0.9)`, [ar.id]); ok('ride labelled from places, auto-joined needs no approval', r[0]?.from_label === 'Flat' && r[0]?.to_label === 'College' && r[0]?.pending_for === null, r);
r = await as(U.a, `select * from save_place($1, 'Hack', 1, 1)`, [h.id]); ok('outsider cannot save place', String(r).includes('NOT_MEMBER'), r);
// expenses
r = await as(V.e, `select * from add_expense($1, 'wash', 120, $2)`, [h.id, V.e]); const ex = r[0]; ok('expense added', Number(ex?.amount) === 120 && ex.split === 'equal', r);
r = await as(V.e, `select * from add_expense($1, 'rocket', 120, $2)`, [h.id, V.e]); ok('unknown category rejected', String(r).includes('BAD_CATEGORY'), r);
r = await as(V.e, `select * from add_expense($1, 'wash', 120, $2)`, [h.id, U.a]); ok('payer must be a rider', String(r).includes('NOT_MEMBER'), r);
r = await as(V.d, `select * from edit_expense($1, '', 'wash', 150, $2, 'equal')`, [ex.id, V.e]); ok('expense edit needs reason', String(r).includes('REASON_REQUIRED'), r);
r = await as(V.d, `select * from edit_expense($1, 'Bill was 150', 'wash', 150, $2, 'equal')`, [ex.id, V.e]); ok('expense edited', Number(r[0]?.amount) === 150, r);
r = await as(V.d, `select * from void_expense($1, 'Duplicate')`, [ex.id]); ok('expense deleted', r[0]?.voided_at != null, r);
r = await as(V.d, `select array_agg(kind order by id) k, max(reason) rs from activity_log where target_id = $1`, [ex.id]);
ok('expense history', JSON.stringify(r[0]?.k) === JSON.stringify(['expense_added', 'expense_edited', 'expense_deleted']), r);
r = await as(V.d, `insert into expenses (group_id, category, amount, paid_by, created_by) values ($1, 'wash', 1, $2, $2)`, [h.id, V.d]); ok('direct expense insert denied', String(r).startsWith('ERR'), r);
// odometer
r = await as(V.d, `select * from add_odometer($1, 12000.4)`, [h.id]); ok('odometer reading', Number(r[0]?.reading_km) === 12000.4, r);
r = await as(V.e, `select * from add_odometer($1, 11990)`, [h.id]); ok('odometer cannot go back', String(r).includes('BAD_READING'), r);
r = await as(V.e, `select * from add_odometer($1, 12042)`, [h.id]); const od = r[0]; ok('later reading', Number(od?.reading_km) === 12042, r);
r = await as(V.d, `select * from void_odometer($1, 'Typo')`, [od.id]); ok('reading removed with reason', r[0]?.voided_at != null, r);
// files
r = await as(V.d, `select can_use_file($1) a, can_use_file($2) b, can_use_file($3) c, can_use_file($4) d2`,
  [`${h.id}/bills/x.jpg`, `${h.id}/private/${V.e}/dl.jpg`, `${g.id}/bills/x.jpg`, `${h.id}/private/${V.d}/dl.jpg`]);
ok('file paths: own bike yes, partner private no, other bike no', r[0]?.a === true && r[0]?.b === false && r[0]?.c === false && r[0]?.d2 === true, r);
r = await as(V.d, `select * from add_fuel_purchase($1, 2, 210, $2, $3)`, [h.id, V.d, JSON.stringify([{ user_id: V.d, amount: 210 }])]); const hp = r[0];
r = await as(V.e, `select * from set_fuel_bill($1, $2)`, [hp.id, `${g.id}/bills/x.jpg`]); ok('bill path from another bike rejected', String(r).includes('BAD_FILE'), r);
r = await as(V.e, `select * from set_fuel_bill($1, $2)`, [hp.id, `${h.id}/bills/${hp.id}.jpg`]); ok('bill attached', r[0]?.bill_path?.endsWith('.jpg'), r);
r = await as(V.d, `select * from save_document($1, null, 'rc', 'RC', 'MH01AB1234', null, false, $2, 'image/jpeg')`, [h.id, `${h.id}/docs/rc.jpg`]); ok('shared document saved', r[0]?.owner_id === null, r);
r = await as(V.e, `select * from save_document($1, null, 'licence', 'My DL', 'DL-123', '2030-01-01', true, $2, 'image/jpeg')`, [h.id, `${h.id}/private/${V.e}/dl.jpg`]); const dl = r[0]; ok('private licence saved', dl?.owner_id === V.e, r);
r = await as(V.d, `select title from documents order by title`); ok("partner's licence stays private", r.map((x) => x.title).join() === 'RC', r);
r = await as(V.d, `select * from delete_document($1)`, [dl.id]); ok("cannot delete partner's private doc", String(r).includes('NOT_FOUND'), r);
r = await as(V.d, `select * from save_document($1, null, 'licence', 'DL', null, null, true, $2, 'image/jpeg')`, [h.id, `${h.id}/private/${V.e}/dl.jpg`]); ok("cannot point at partner's private file", String(r).includes('BAD_FILE'), r);
r = await as(V.d, `select count(*)::int n from activity_log where kind = 'document_saved' and group_id = $1`, [h.id]); ok('private doc not in shared history', r[0]?.n === 1, r);

// ---------------------------------------------------------------- 7: push + fuel status
const W = { f: '66666666-6666-6666-6666-666666666666', g: '77777777-7777-7777-7777-777777777777' };
const su = async (sql, p) => { await db.exec('reset role'); return (await db.query(sql, p)).rows; };
await db.exec(`reset role; insert into auth.users values ('${W.f}', '{"display_name":"Meera"}'), ('${W.g}', '{"display_name":"Dev"}')`);
r = await as(W.f, `select * from create_bike('Splendor')`); const k = r[0];
await as(W.g, `select * from join_bike($1)`, [k.invite_code]);
r = await as(W.f, `select save_push_token($1)`, ['f-token-aaaaaaaaaaaaaaaaaaaaaaa']); ok('token saved', !String(r).startsWith('ERR'), r);
await as(W.g, `select save_push_token($1)`, ['g-token-bbbbbbbbbbbbbbbbbbbbbbb']);
r = await as(W.g, `select save_push_token('short')`); ok('bad token rejected', String(r).includes('BAD_TOKEN'), r);
r = await as(W.f, `select * from push_tokens`); ok('tokens are not readable', String(r).startsWith('ERR') || r.length === 0, r);
r = await as(W.f, `select * from private.push_outbox`); ok('outbox is not readable', String(r).startsWith('ERR'), r);
const outbox = async () => su(`select user_id, title, body from private.push_outbox order by id`);
const ago = (h) => new Date(Date.now() - h * 3600_000).toISOString();
await as(W.f, `select * from add_fuel_purchase($1, 2, 200, $2, $3, null, $4)`, [k.id, W.f, JSON.stringify([{ user_id: W.f, amount: 200 }]), ago(5)]);
let ob = await outbox(); ok('petrol push goes to the other rider only', ob.length === 1 && ob[0].user_id === W.g && ob[0].title === 'Meera added petrol' && ob[0].body.startsWith('₹200 · 2'), ob);
await as(W.f, `select * from add_past_ride($1, $2, $3, 66, $4)`, [k.id, ago(3), ago(2), [W.f]]);
ob = await outbox(); const low = ob.filter((x) => x.title === 'Low fuel');
ok('low fuel push to both riders', low.length === 2 && low.some((x) => x.user_id === W.f) && low.some((x) => x.user_id === W.g) && low[0].body.includes('4 km left'), ob);
r = await as(W.g, `select fuel_status($1) s`, [k.id]); ok('fuel status for the widget', Math.abs(Number(r[0]?.s?.km) - 4) < 0.1 && r[0]?.s?.bike === 'Splendor', r);
r = await as(U.a, `select fuel_status($1) s`, [k.id]); ok('outsider gets no fuel status', String(r).includes('NOT_MEMBER'), r);
await as(W.f, `select * from add_past_ride($1, $2, $3, 1, $4)`, [k.id, ago(1.5), ago(1.4), [W.f]]);
ob = await outbox(); ok('low fuel only once per refill', ob.filter((x) => x.title === 'Low fuel').length === 2, ob);
await as(W.f, `select * from add_past_ride($1, $2, $3, 2, $4)`, [k.id, ago(1.2), ago(1.1), [W.f, W.g]]);
ob = await outbox(); ok('ride needing approval pushes the partner', ob.at(-1)?.user_id === W.g && ob.at(-1)?.title === 'Meera added a ride with you', ob.at(-1));
await as(W.g, `select * from add_fuel_purchase($1, 5, 500, $2, $3)`, [k.id, W.g, JSON.stringify([{ user_id: W.g, amount: 500 }])]);
r = await as(W.f, `select id from rides where group_id = $1 order by started_at limit 1`, [k.id]);
await as(W.g, `select * from flag_ride($1, 'I was not riding')`, [r[0].id]);
ob = await outbox(); ok('objection pushes the other rider', ob.at(-1)?.user_id === W.f && ob.at(-1)?.body === 'I was not riding', ob.at(-1));
r = await su(`select fuel_left($1) l`, [k.id]); ok('fuel left matches the app rules', Math.abs(Number(r[0].l) - (5 + 0 - 0)) < 0.2, r);
r = await as(W.f, `select set_push_url('https://x.test/push')`); ok('riders cannot set the push address', String(r).startsWith('ERR'), r);
await su(`select set_push_url('https://x.test/push')`);
r = await su(`select length(secret) n, url from private.push_config`); ok('push secret is made by the database', r[0]?.n === 64 && r[0]?.url === 'https://x.test/push', r);
const sec = r.length ? (await su(`select secret from private.push_config`))[0].secret : '';
r = await su(`select push_secret_ok($1) a, push_secret_ok('wrong') b`, [sec]); ok('push secret check', r[0]?.a === true && r[0]?.b === false, r);
r = await as(W.f, `select push_secret_ok($1)`, [sec]); ok('riders cannot test the secret', String(r).startsWith('ERR'), r);

// ---------------------------------------------------------------- 8: account recovery
const R = { old: 'a0000000-0000-0000-0000-000000000001', fresh: 'a0000000-0000-0000-0000-000000000002', mate: 'a0000000-0000-0000-0000-000000000003', back: 'a0000000-0000-0000-0000-000000000004', back2: 'a0000000-0000-0000-0000-000000000005', x: 'a0000000-0000-0000-0000-000000000006' };
await db.exec(`reset role; insert into auth.users values ('${R.old}', '{"display_name":"Uday"}'), ('${R.fresh}', '{"display_name":"Uday Chhirolya"}'), ('${R.mate}', '{"display_name":"Ravi"}'), ('${R.back}', '{"display_name":"Kabir"}'), ('${R.back2}', '{"display_name":"Kabir 2"}'), ('${R.x}', '{"display_name":"Stranger"}')`);
// Solo owner with a ride and a refill, who reinstalls and joins his own bike again.
r = await as(R.old, `select * from create_bike('Pulsar 180')`); const s = r[0];
await as(R.old, `select * from add_fuel_purchase($1, 3, 300, $2, $3)`, [s.id, R.old, JSON.stringify([{ user_id: R.old, amount: 300 }])]);
await as(R.old, `select * from add_past_ride($1, $2, $3, 12, $4)`, [s.id, ago(4), ago(3.5), [R.old]]);
r = await as(R.old, `select make_recovery_code() c`); const code = r[0]?.c;
ok('recovery code made', /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/.test(code ?? ''), r);
r = await su(`select code_hash from private.recovery_codes where user_id = $1`, [R.old]); ok('only the hash is stored', r[0] && !r[0].code_hash.includes(code.slice(0, 4)) && r[0].code_hash.length === 64, r);
r = await as(R.old, `select has_recovery_code() h`); ok('has recovery code', r[0]?.h === true, r);
await as(R.fresh, `select * from join_bike($1)`, [s.invite_code]);
r = await as(R.fresh, `select recover_account('0000-0000-0000-0000') j`); ok('wrong recovery code', r[0]?.j?.error === 'BAD_RECOVERY_CODE', r);
r = await as(R.fresh, `select recover_account($1) j`, [code.toLowerCase().replace(/-/g, ' ')]); ok('recovery code brings the account back', r[0]?.j?.name === 'Uday', r);
r = await as(R.fresh, `select display_name from profiles where id = $1`, [R.fresh]); ok('new phone keeps the old name', r[0]?.display_name === 'Uday', r);
r = await su(`select created_by from bike_groups where id = $1`, [s.id]); ok('new phone is the bike owner', r[0]?.created_by === R.fresh, r);
r = await su(`select user_id from group_members where group_id = $1`, [s.id]); ok('one seat, no duplicate rider', r.length === 1 && r[0].user_id === R.fresh, r);
r = await su(`select rider_ids, started_by from rides where group_id = $1`, [s.id]); ok('old rides belong to the new phone', r.length === 1 && r[0].rider_ids[0] === R.fresh && r[0].started_by === R.fresh, r);
r = await su(`select paid_by from fuel_purchases where group_id = $1`, [s.id]); ok('old refills belong to the new phone', r[0]?.paid_by === R.fresh, r);
r = await su(`select user_id from fuel_contributions c join fuel_purchases p on p.id = c.purchase_id where p.group_id = $1`, [s.id]); ok('old payments belong to the new phone', r[0]?.user_id === R.fresh, r);
r = await su(`select count(*)::int n from profiles where id = $1`, [R.old]); ok('old account removed', r[0]?.n === 0, r);
r = await su(`select kind from activity_log where group_id = $1 order by id`, [s.id]); ok('history notes the restore, no fake leave', r.some((x) => x.kind === 'rider_restored') && !r.some((x) => x.kind === 'member_removed' || x.kind === 'ride_edited'), r);
r = await as(R.fresh, `select fuel_status($1) s`, [s.id]); ok('fuel status works after restore', Number(r[0]?.s?.litres) > 0, r);
r = await as(R.fresh, `select recover_account($1) j`, [code]); ok('same code again is harmless', r[0]?.j?.name === 'Uday', r);
for (let i = 0; i < 5; i++) await as(R.x, `select recover_account('AAAA-BBBB-CCCC-DDD${i}')`);
r = await as(R.x, `select recover_account($1) j`, [code]); ok('guessing is limited', r[0]?.j?.error === 'TOO_MANY_TRIES', r);
r = await as(R.x, `select private.merge_user($1, $2)`, [R.mate, R.x]); ok('merge cannot be called by riders', String(r).startsWith('ERR'), r);
// Two riders; one reinstalls (bike is full) and asks the partner.
r = await as(R.mate, `select * from create_bike('Activa')`); const t = r[0];
await as(R.back, `select * from join_bike($1)`, [t.invite_code]);
await as(R.back, `select * from add_past_ride($1, $2, $3, 5, $4)`, [t.id, ago(2), ago(1.8), [R.back]]);
r = await as(R.back2, `select * from join_bike($1)`, [t.invite_code]); ok('reinstalled rider cannot join a full bike', String(r).includes('BIKE_FULL'), r);
r = await as(R.back2, `select * from bike_riders_for_code($1)`, [t.invite_code]); ok('returning rider sees the names', r.length === 2 && r.some((x) => x.name === 'Kabir'), r);
await as(R.mate, `select save_push_token($1)`, ['mate-token-cccccccccccccccccccccc']);
r = await as(R.back2, `select request_reclaim($1, $2) id`, [t.invite_code, R.back]); const req = r[0]?.id; ok('restore request made', !!req, r);
r = await su(`select user_id, title from private.push_outbox order by id desc limit 1`); ok('partner gets a push to approve', r[0]?.user_id === R.mate && r[0]?.title.includes('Kabir'), r);
r = await as(R.back2, `select reclaim_status($1) s`, [req]); ok('new phone waits', r[0]?.s === 'waiting', r);
r = await as(R.back, `select * from pending_reclaims($1)`, [t.id]); ok('the old account cannot approve itself', Array.isArray(r) && r.length === 0, r);
r = await as(R.x, `select answer_reclaim($1, true)`, [req]); ok('outsider cannot approve', String(r).includes('NOT_MEMBER'), r);
r = await as(R.mate, `select * from pending_reclaims($1)`, [t.id]); ok('partner sees the request', r.length === 1 && r[0].name === 'Kabir', r);
r = await as(R.mate, `select answer_reclaim($1, true)`, [req]); ok('partner approves', !String(r).startsWith('ERR'), r);
r = await as(R.back2, `select reclaim_status($1) s`, [req]); ok('request finished', r[0]?.s === 'gone', r);
r = await as(R.back2, `select rider_ids from rides where group_id = $1`, [t.id]); ok('restored rider sees his rides', r.length === 1 && r[0].rider_ids[0] === R.back2, r);
r = await su(`select count(*)::int n from group_members where group_id = $1`, [t.id]); ok('still two riders', r[0]?.n === 2, r);
r = await as(R.mate, `select request_reclaim($1, $2)`, [s.invite_code, R.fresh]); ok('solo bike needs the recovery code', String(r).includes('NO_ONE_TO_APPROVE'), r);

// ---------------------------------------------------------------- 9-10: ride pushes stay private, parking, photo
r = await su(`select count(*)::int n from private.push_outbox`); const before9 = r[0].n;
r = await as(R.back2, `select * from start_ride($1, false, 'manual')`, [t.id]); const live9 = r[0];
await su(`update rides set started_at = now() - interval '25 minutes' where id = $1`, [live9.id]);
r = await as(R.back2, `select * from end_ride($1, 6.4)`, [live9.id]); ok('ride 9 ended', r[0]?.status === 'completed', r);
r = await su(`select title from private.push_outbox where id > 0 order by id offset $1`, [before9]); ok('a solo ride does not notify the partner', !r.some((x) => /started a ride|finished a ride/.test(x.title)), r);
r = await su(`select count(*)::int n from information_schema.columns where table_name = 'profiles' and column_name = 'upi_id'`); ok('UPI ID is gone', r[0]?.n === 0, r);
r = await as(R.back2, `select * from set_parking($1, 28.57, 77.32, 'Basement B2')`, [t.id]); ok('parking saved', r[0]?.note === 'Basement B2', r);
r = await as(R.mate, `select lat, note from parking where group_id = $1`, [t.id]); ok('partner sees where the bike is', r[0]?.note === 'Basement B2', r);
r = await as(R.x, `select * from parking where group_id = $1`, [t.id]); ok('strangers do not', Array.isArray(r) && r.length === 0, r);
r = await as(R.x, `select * from set_parking($1, 1, 1)`, [t.id]); ok('strangers cannot move it', String(r).includes('NOT_MEMBER'), r);
r = await as(R.mate, `select * from set_parking($1, 28.57001, 77.32001)`, [t.id]); ok('same spot keeps the note', r[0]?.note === 'Basement B2', r);
r = await as(R.mate, `select * from set_parking($1, 28.60, 77.40)`, [t.id]); ok('new spot drops the old note', r[0]?.note === null, r);
r = await as(R.mate, `select * from set_parking($1, 95, 77)`, [t.id]); ok('bad location refused', String(r).startsWith('ERR'), r);
r = await as(R.mate, `select set_avatar($1)`, [`${t.id}/avatars/${R.mate}-x1.jpg`]); ok('photo set', !String(r).startsWith('ERR'), r);
r = await as(R.back2, `select avatar_path from profiles where id = $1`, [R.mate]); ok('partner sees the photo path', r[0]?.avatar_path?.endsWith('x1.jpg'), r);
r = await as(R.mate, `select set_avatar($1)`, [`${t.id}/avatars/${R.back2}-x1.jpg`]); ok('cannot use someone else\'s photo name', String(r).includes('BAD_FILE'), r);
r = await as(R.x, `select set_avatar($1)`, [`${t.id}/avatars/${R.x}-x1.jpg`]); ok('cannot use another bike\'s folder', String(r).includes('BAD_FILE'), r);
r = await as(R.back2, `select can_use_file($1) a`, [`${t.id}/avatars/${R.mate}-x1.jpg`]); ok('riders of the bike can read photos', r[0]?.a === true, r);
r = await as(R.mate, `select set_avatar(null)`); r = await su(`select avatar_path from profiles where id = $1`, [R.mate]); ok('photo removed', r[0]?.avatar_path === null, r);

// ---------------------------------------------------------------- 11: delete my account
const D = { solo: 'b0000000-0000-0000-0000-000000000001', a: 'b0000000-0000-0000-0000-000000000002', b: 'b0000000-0000-0000-0000-000000000003' };
await db.exec(`reset role; insert into auth.users values ('${D.solo}', '{"display_name":"Solo"}'), ('${D.a}', '{"display_name":"Asha"}'), ('${D.b}', '{"display_name":"Bilal"}')`);
r = await as(D.solo, `select * from create_bike('Splendor')`); const sb = r[0];
await as(D.solo, `select * from add_past_ride($1, $2, $3, 4, $4)`, [sb.id, ago(3), ago(2.8), [D.solo]]);
await as(D.solo, `select * from set_parking($1, 28.5, 77.3, 'Gate 2')`, [sb.id]);
await as(D.solo, `select save_push_token($1)`, ['solo-token-aaaaaaaaaaaaaaaaaaaaaaaaa']);
r = await as(D.solo, `select delete_my_account() r`); ok('solo rider: account deleted', r[0]?.r === 'deleted', r);
r = await su(`select (select count(*)::int from bike_groups where id = $1) g, (select count(*)::int from rides where group_id = $1) rd, (select count(*)::int from auth.users where id = $2) u, (select count(*)::int from push_tokens where user_id = $2) t`, [sb.id, D.solo]);
ok('solo bike, rides, sign-in and tokens are gone', r[0]?.g === 0 && r[0]?.rd === 0 && r[0]?.u === 0 && r[0]?.t === 0, r);

r = await as(D.a, `select * from create_bike('Shine')`); const pb = r[0];
await as(D.b, `select * from join_bike($1)`, [pb.invite_code]);
await as(D.a, `select * from add_past_ride($1, $2, $3, 6, $4)`, [pb.id, ago(5), ago(4.8), [D.a]]);
await as(D.b, `select * from add_past_ride($1, $2, $3, 3, $4)`, [pb.id, ago(4), ago(3.8), [D.b]]);
await as(D.a, `select set_avatar($1)`, [`${pb.id}/avatars/${D.a}-p.jpg`]);
r = await as(D.a, `select * from start_ride($1, false, 'manual')`, [pb.id]); const liveA = r[0];
r = await as(D.a, `select delete_my_account() r`); ok('shared bike: account anonymised', r[0]?.r === 'anonymised', r);
r = await su(`select display_name, avatar_path from profiles where id = $1`, [D.a]); ok('name and photo removed', r[0]?.display_name === 'Former rider' && r[0]?.avatar_path === null, r);
r = await su(`select created_by from bike_groups where id = $1`, [pb.id]); ok('partner now owns the bike', r[0]?.created_by === D.b, r);
r = await su(`select status from rides where id = $1`, [liveA.id]); ok('the unfinished ride is dropped', r[0]?.status === 'discarded', r);
r = await as(D.b, `select count(*)::int n from rides where group_id = $1 and status = 'completed'`, [pb.id]); ok('partner keeps the shared history', r[0]?.n === 2, r);
r = await as(D.a, `select count(*)::int n from rides where group_id = $1`, [pb.id]); ok('deleted rider no longer sees the bike', r[0]?.n === 0, r);
r = await su(`select count(*)::int n from group_members where group_id = $1`, [pb.id]); ok('one rider left on the bike', r[0]?.n === 1, r);
r = await as(null, `select delete_my_account()`); ok('signed-out call refused', String(r).startsWith('ERR'), r);

// 12: app usage time + admin panel
{
  const AD = 'ad000000-0000-0000-0000-000000000001';
  await su(`insert into auth.users (id, email, email_confirmed_at, is_anonymous) values ($1, 'admin@example.com', now(), false)`, [AD]);
  const now = Date.now();
  const sess = (minAgo, sec) => ({ started_at: new Date(now - minAgo * 60000).toISOString(), seconds: sec, app_version: '1.9.0', platform: 'android' });
  r = await as(U.a, `select log_app_sessions($1)`, [JSON.stringify([sess(30, 120), sess(10, 60), sess(10, 60), { started_at: 'x', seconds: 5 }, sess(-60, 10), sess(60 * 24 * 40, 10)])]);
  ok('sessions logged, bad and repeated ones skipped', r[0]?.log_app_sessions === 2, r);
  r = await as(U.a, `select log_app_sessions($1)`, [JSON.stringify([{ started_at: new Date(now - 60000).toISOString(), seconds: 999999 }])]);
  r = await su(`select max(seconds)::int s from app_sessions where user_id = $1`, [U.a]); ok('session length capped by clock', r[0]?.s <= 400, r);
  r = await as(null, `select log_app_sessions('[]')`); ok('signed-out session refused', String(r).startsWith('ERR'), r);
  r = await as(U.b, `select * from app_sessions`); ok('riders cannot read sessions table', String(r).startsWith('ERR'), r);
  for (const fn of ['admin_overview()', 'admin_users()', `admin_user('${U.a}')`, 'admin_rides()', 'admin_bikes()', 'admin_storage()', 'admin_activity()', 'admin_audit_log()']) {
    r = await as(U.a, `select ${fn}`); ok(`non-admin blocked: ${fn}`, String(r).includes('NOT_ADMIN'), r);
  }
  r = await as(AD, `select admin_overview()`); ok('email account is not admin until added', String(r).includes('NOT_ADMIN'), r);
  r = await as(U.a, `insert into private.admins values ($1)`, [U.a]); ok('rider cannot make self admin', String(r).startsWith('ERR'), r);
  r = await as(U.a, `select private.is_admin()`); ok('private helpers not callable', String(r).startsWith('ERR'), r);
  r = await as(U.a, `select admin_whoami() w`); ok('whoami says not admin', r[0]?.w?.is_admin === false, r);
  await su(`insert into private.admins (user_id) values ($1)`, [AD]);
  r = await as(AD, `select admin_whoami() w`); ok('whoami says admin', r[0]?.w?.is_admin === true, r);
  r = await as(AD, `select admin_overview() o`); const o = r[0]?.o;
  ok('overview counts riders, not the admin', o && o.users >= 3 && o.days?.length === 30 && o.app_seconds > 0 && o.dau >= 1, r);
  r = await as(AD, `select admin_users() u`); const us = r[0]?.u ?? [];
  const ua = us.find((x) => x.id === U.a);
  ok('users list has usage, rides, bytes', ua && ua.sessions >= 2 && ua.rides > 0 && ua.db_bytes > 0 && !us.some((x) => x.id === AD), ua ?? r);
  r = await as(AD, `select admin_user($1) u`, [U.a]); ok('user detail', r[0]?.u?.rides?.length > 0 && r[0].u.usage_days.length === 30, r);
  r = await as(AD, `select admin_rides('completed') x`); const rid = r[0]?.x?.[0]?.id; ok('ride list', !!rid, r);
  r = await as(AD, `select admin_ride($1) x`, [ride.id]); ok('ride route', r[0]?.x?.points?.length === 50, r);
  r = await as(AD, `select admin_bikes() x`); ok('bike list', r[0]?.x?.length >= 1, r);
  r = await as(AD, `select admin_storage() x`); ok('storage report', r[0]?.x?.tables?.some((t) => t.name === 'public.ride_points'), r);
  r = await as(AD, `select admin_activity() x`); ok('activity feed', Array.isArray(r[0]?.x), r);
  r = await as(AD, `select admin_audit_log() x`); ok('views are audited', r[0]?.x?.filter((a) => a.action.startsWith('view_')).length === 2, r);
}

// 13: tester activity (India days)
{
  const AD = 'ad000000-0000-0000-0000-000000000001';
  for (const fn of ['admin_testers()', 'admin_daily()', `admin_user_days('${U.a}')`]) {
    r = await as(U.a, `select ${fn}`); ok(`non-admin blocked: ${fn}`, String(r).includes('NOT_ADMIN'), r);
  }
  r = await as(AD, `select admin_testers(14) t`); const t = r[0]?.t;
  const ta = t?.users?.find((x) => x.id === U.a);
  ok('testers: 14 days, admin left out', t?.days?.length === 14 && t.users.every((x) => x.seconds.length === 14) && !t.users.some((x) => x.id === AD), r);
  ok('testers: today time and last use for Uday', ta && ta.today_seconds > 0 && ta.today_visits >= 1 && ta.last_used && ta.seconds[13] === ta.today_seconds, ta ?? r);
  const tc = t?.users?.find((x) => x.id === U.c);
  ok('testers: idle rider shows zero and no last use', tc && tc.today_seconds === 0 && tc.last_used === null, tc ?? r);
  r = await as(AD, `select admin_daily(30) d`); ok('daily: 30 India days with app time', r[0]?.d?.length === 30 && r[0].d.some((x) => x.seconds > 0), r);
  r = await as(AD, `select admin_user_days($1, 30) d`, [U.a]); ok('user days: rides and time', r[0]?.d?.length === 30 && r[0].d.reduce((a, x) => a + x.rides, 0) >= 1, r);
  r = await as(AD, `select admin_testers(9999) t`); ok('testers: days capped', r[0]?.t?.days?.length === 60, r);
}

// 14: several bikes; moving a ride to the bike it was really on
{
  const D = 'dd000000-0000-0000-0000-00000000000d', E = 'ee000000-0000-0000-0000-00000000000e', F = 'ff000000-0000-0000-0000-00000000000f';
  await db.exec(`insert into auth.users (id, raw_user_meta_data) values ('${D}', '{"display_name":"Dev"}'), ('${E}', '{"display_name":"Esha"}'), ('${F}', '{"display_name":"Farid"}')`);
  const b1 = (await as(D, `select * from create_bike('Pulsar', null)`))[0];
  await as(E, `select * from join_bike($1)`, [b1.invite_code]);
  const b2 = (await as(F, `select * from create_bike('Activa', null)`))[0];
  r = await as(D, `select * from join_bike($1)`, [b2.invite_code]); ok('a rider can be on two bikes', r[0]?.id === b2.id, r);
  r = await as(D, `select count(*)::int n from group_members where user_id = $1`, [D]); ok('both memberships kept', r[0]?.n === 2, r);

  const solo = (await as(D, `select * from add_past_ride($1, $2, $3, 6, $4)`, [b1.id, iso(3000), iso(2980), [D]]))[0];
  const both = (await as(D, `select * from add_past_ride($1, $2, $3, 8, $4)`, [b1.id, iso(2900), iso(2870), [D, E]]))[0];
  const esha = (await as(E, `select * from add_past_ride($1, $2, $3, 5, $4)`, [b1.id, iso(2800), iso(2780), [E]]))[0];

  r = await as(E, `select * from move_ride($1, $2)`, [esha.id, b2.id]); ok('cannot move to a bike you are not on', String(r).includes('NOT_MEMBER'), r);
  r = await as(E, `select * from move_ride($1, $2)`, [solo.id, b1.id]); ok('moving to the same bike changes nothing', r[0]?.group_id === b1.id, r);
  r = await as(F, `select * from move_ride($1, $2)`, [solo.id, b2.id]); ok('outsider cannot move a ride', String(r).includes('NOT_MEMBER'), r);
  await as(E, `select * from join_bike($1)`, [b2.invite_code]).then(() => undefined); // b2 is full (Farid + Dev): Esha stays out
  r = await as(D, `select * from move_ride($1, $2, 'Took the Activa')`, [solo.id, b2.id]);
  ok('rider moves their ride', r[0]?.group_id === b2.id && r[0]?.rider_ids?.length === 1 && r[0]?.rider_ids[0] === D, r);
  r = await as(E, `select count(*)::int n from rides where id = $1`, [solo.id]); ok('old partner no longer sees the moved ride', r[0]?.n === 0, r);
  r = await as(F, `select kind, reason from activity_log where group_id = $1 and target_id = $2`, [b2.id, solo.id]);
  ok('new bike history shows the move', Array.isArray(r) && r.some((x) => x.kind === 'ride_added' && x.reason?.includes('Took the Activa')), r);
  r = await as(E, `select kind, reason from activity_log where group_id = $1 and target_id = $2`, [b1.id, solo.id]);
  ok('old bike history shows it left', Array.isArray(r) && r.some((x) => x.kind === 'ride_deleted' && x.reason?.includes('Activa')), r);

  r = await as(D, `select * from move_ride($1, $2)`, [both.id, b2.id]);
  ok('ride together stays together with the new partner', r[0]?.rider_ids?.length === 2 && r[0].rider_ids.includes(F) && r[0].pending_for === F, r);
  r = await as(D, `select * from add_past_ride($1, $2, $3, 4, $4)`, [b1.id, iso(3000), iso(2985), [D]]); const clash = r[0];
  r = await as(D, `select * from move_ride($1, $2)`, [clash?.id, b2.id]); ok('overlap on the new bike is refused', String(r).includes('RIDE_OVERLAP'), r);
  r = await as(E, `select * from move_ride($1, $2)`, [esha.id, b1.id]); ok('only the recorder can move it', r[0]?.group_id === b1.id, r);
  r = await as(D, `select * from move_ride($1, $2)`, [esha.id, b2.id]); ok('cannot move someone else\'s ride', String(r).includes('NOT_YOUR_RIDE'), r);
  r = await db.query(`select has_function_privilege('anon', 'public.move_ride(uuid, uuid, text)', 'execute') a`); ok('anon cannot call move_ride', r.rows[0]?.a === false, r.rows);
}

// ---------------------------------------------------------------- 15: live share, join rides, guest, notes, care
{
  const P = 'f1500000-0000-0000-0000-000000000001', Q = 'f1500000-0000-0000-0000-000000000002', X = 'f1500000-0000-0000-0000-000000000003';
  await db.exec(`reset role; insert into auth.users (id, raw_user_meta_data) values ('${P}', '{"display_name":"Pia"}'), ('${Q}', '{"display_name":"Qadir"}'), ('${X}', '{"display_name":"Xen"}')`);
  const anon = async (sql, params) => {
    await db.exec(`reset role; set request.jwt.claim.sub = ''; set role anon;`);
    try { return (await db.query(sql, params)).rows; } catch (e) { return 'ERR ' + e.message; } finally { await db.exec('reset role'); }
  };
  const bk = (await as(P, `select * from create_bike('Shine', null)`))[0];
  await as(Q, `select * from join_bike($1)`, [bk.invite_code]);
  await as(X, `select * from create_bike('Other', null)`);

  // live share
  const rd = (await as(P, `select * from start_ride($1)`, [bk.id]))[0];
  const t1 = new Date(rd.started_at).getTime();
  await as(P, `select add_ride_points($1, $2)`, [rd.id, JSON.stringify(Array.from({ length: 20 }, (_, i) => ({ seq: i, lat: 26.9 + i * 0.0003, lng: 75.8, accuracy: 6, speed: 9, t: t1 + i * 2000 })))]);
  let r = await as(Q, `select * from start_live_share($1)`, [rd.id]); ok('partner cannot share someone else\'s ride', String(r).includes('NOT_YOUR_RIDE'), r);
  r = await as(X, `select * from start_live_share($1)`, [rd.id]); ok('outsider cannot share a ride', String(r).includes('NOT_MEMBER'), r);
  r = await as(P, `select * from start_live_share($1, 'Home', 26.95, 75.81, 99)`, [rd.id]); const sh = r[0];
  ok('rider starts a live share', sh?.token?.length === 64 && new Date(sh.expires_at) - Date.now() < 8.1 * 3600_000, r);
  r = await anon(`select live_view($1) v`, [sh.token]); let v = r[0]?.v;
  ok('web viewer sees the live ride', v?.status === 'live' && v.points.length === 20 && v.name === 'Pia' && v.dest?.name === 'Home', r);
  r = await anon(`select live_view($1) v`, ['x'.repeat(64)]); ok('wrong token sees nothing', r[0]?.v?.status === 'gone', r);
  r = await anon(`select * from live_shares`); ok('anon cannot read shares', String(r).startsWith('ERR') || r.length === 0, r);
  r = await anon(`select * from ride_points`); ok('anon cannot read points directly', String(r).startsWith('ERR') || r.length === 0, r);
  r = await anon(`select * from start_live_share($1)`, [rd.id]); ok('anon cannot start a share', String(r).startsWith('ERR'), r);
  r = await anon(`select live_viewer_ping($1, 26.96, 75.82, 'Meera') ok`, [sh.token]); ok('viewer shares location', r[0]?.ok === true, r);
  r = await as(P, `select viewer_lat, viewer_name from live_shares where token = $1`, [sh.token]); ok('rider sees the viewer', Number(r[0]?.viewer_lat) === 26.96 && r[0].viewer_name === 'Meera', r);
  r = await as(Q, `select count(*)::int n from live_shares`); ok('partner does not see the share', r[0]?.n === 0, r);
  r = await anon(`select live_viewer_ping($1, 200, 75.82) ok`, [sh.token]); ok('bad viewer location ignored', r[0]?.ok === false, r);
  const sh2 = (await as(P, `select * from start_live_share($1)`, [rd.id]))[0];
  r = await anon(`select live_view($1) v`, [sh.token]); ok('a new link ends the old one', r[0]?.v?.status === 'ended', r);
  r = await as(P, `select viewer_lat from live_shares where token = $1`, [sh.token]); ok('old viewer location wiped', r[0]?.viewer_lat === null, r);
  await db.exec(`update rides set started_at = now() - interval '10 minutes' where id = '${rd.id}'`);
  await as(P, `select * from end_ride($1, 0.6)`, [rd.id]);
  r = await anon(`select live_view($1) v`, [sh2.token]); v = r[0]?.v;
  ok('ride ended: no more location', v?.status === 'ended' && !('points' in v), r);
  r = await anon(`select live_viewer_ping($1, 26.96, 75.82) ok`, [sh2.token]); ok('no viewer location after the ride', r[0]?.ok === false, r);
  await as(P, `select live_share_reached($1, 'Home')`, [sh2.token]);
  r = await anon(`select live_view($1) v`, [sh2.token]); ok('viewer sees reached', r[0]?.v?.reached === 'Home', r);
  r = await as(Q, `select live_share_reached($1, 'Fake')`, [sh2.token]); r = await anon(`select live_view($1) v`, [sh2.token]); ok('only the sharer marks reached', r[0]?.v?.reached === 'Home', r);
  r = await db.query(`select has_function_privilege('anon', 'public.merge_rides(uuid, uuid)', 'execute') a`); ok('anon cannot merge rides', r.rows[0]?.a === false, r.rows);

  // join two rides
  const a1 = (await as(P, `select * from add_past_ride($1, $2, $3, 3, $4)`, [bk.id, iso(300), iso(290), [P]]))[0];
  const a2 = (await as(P, `select * from add_past_ride($1, $2, $3, 2, $4)`, [bk.id, iso(285), iso(280), [P]]))[0];
  const far = (await as(P, `select * from add_past_ride($1, $2, $3, 2, $4)`, [bk.id, iso(200), iso(190), [P]]))[0];
  const qr = (await as(Q, `select * from add_past_ride($1, $2, $3, 2, $4)`, [bk.id, iso(275), iso(270), [Q]]))[0];
  r = await as(Q, `select * from merge_rides($1, $2)`, [a1.id, a2.id]); ok('cannot join someone else\'s rides', String(r).includes('NOT_YOUR_RIDE'), r);
  r = await as(P, `select * from merge_rides($1, $2)`, [a2.id, far.id]); ok('rides far apart are not joined', String(r).includes('BAD_MERGE_RIDES'), r);
  r = await as(P, `select * from merge_rides($1, $2)`, [a2.id, a1.id]);
  ok('rides joined (any order)', r[0]?.id === a1.id && Number(r[0].distance_km) === 5 && new Date(r[0].ended_at).getTime() === new Date(a2.ended_at).getTime(), r);
  r = await as(Q, `select status from rides where id = $1`, [a2.id]); ok('second ride removed', r[0]?.status === 'discarded', r);
  r = await as(Q, `select reason from activity_log where target_id = $1 and kind = 'ride_deleted'`, [a2.id]); ok('history explains the join', r[0]?.reason?.includes('Joined'), r);

  // purpose + guest
  r = await as(P, `select * from set_ride_purpose($1, 'office')`, [a1.id]); ok('rider tags purpose', r[0]?.purpose === 'office', r);
  r = await as(Q, `select * from set_ride_purpose($1, 'office')`, [a1.id]); ok('non-rider cannot tag', String(r).includes('NOT_YOUR_RIDE'), r);
  r = await as(P, `select * from set_ride_purpose($1, 'party')`, [a1.id]); ok('unknown purpose refused', String(r).includes('BAD_CATEGORY'), r);
  r = await as(P, `select * from set_ride_guest($1, '  Ravi ')`, [a1.id]); ok('friend rode it', r[0]?.guest_name === 'Ravi' && r[0].rider_ids.length === 1, r);
  r = await as(Q, `select * from set_ride_guest($1, 'Me')`, [a1.id]); ok('partner cannot set a guest on my ride', String(r).includes('NOT_YOUR_RIDE'), r);
  r = await as(P, `select * from set_guest_paid($1, true)`, [a1.id]); ok('friend paid', !!r[0]?.guest_paid_at, r);
  r = await as(P, `select * from set_ride_guest($1, null)`, [a1.id]); ok('guest cleared', r[0]?.guest_name === null && r[0].guest_paid_at === null, r);
  r = await as(P, `select * from set_ride_guest($1, '   ')`, [a1.id]); ok('blank guest name refused', String(r).includes('BAD_NAME'), r);

  // bike notes
  const n = (await as(P, `select * from add_bike_note($1, 'Brake feels loose')`, [bk.id]))[0]; ok('note added', n?.body === 'Brake feels loose', n);
  r = await as(Q, `select body from bike_notes`); ok('partner sees note', r.length === 1, r);
  r = await as(X, `select body from bike_notes`); ok('outsider sees no notes', Array.isArray(r) && r.length === 0, r);
  r = await as(X, `select * from add_bike_note($1, 'spam')`, [bk.id]); ok('outsider cannot add notes', String(r).includes('NOT_MEMBER'), r);
  r = await as(Q, `select * from set_bike_note_done($1, true)`, [n.id]); ok('partner marks fixed', !!r[0]?.done_at && r[0].done_by === Q, r);
  r = await as(Q, `select delete_bike_note($1)`, [n.id]); ok('only the writer deletes', String(r).includes('NOT_YOUR_NOTE'), r);
  r = await as(P, `select delete_bike_note($1)`, [n.id]); r = await as(P, `select count(*)::int c from bike_notes`); ok('writer deletes note', r[0]?.c === 0, r);
  r = await as(P, `insert into bike_notes (group_id, body) values ($1, 'x')`, [bk.id]); ok('direct note insert denied', String(r).startsWith('ERR'), r);

  // care log
  r = await as(Q, `select * from log_care($1, 'chain_lube')`, [bk.id]); ok('care logged', r[0]?.item === 'chain_lube', r);
  r = await as(Q, `select * from log_care($1, 'DROP TABLE')`, [bk.id]); ok('bad care item refused', String(r).includes('BAD_CATEGORY'), r);
  r = await as(X, `select * from log_care($1, 'chain_lube')`, [bk.id]); ok('outsider cannot log care', String(r).includes('NOT_MEMBER'), r);
  r = await as(P, `select item from care_log`); ok('partner sees care log', r.length === 1, r);

  // explore lines
  r = await as(P, `select ride_id, jsonb_array_length(pts) n from my_ride_lines($1)`, [bk.id]);
  ok('explore lines for my rides', Array.isArray(r) && r.some((x) => x.ride_id === rd.id && x.n === 20) && !r.some((x) => x.ride_id === qr.id), r);
  r = await as(X, `select * from my_ride_lines($1)`, [bk.id]); ok('outsider gets no lines', String(r).includes('NOT_MEMBER'), r);
  r = await as(P, `select live_share_url() u`); ok('viewer url configured', String(r[0]?.u).startsWith('https://'), r);
}

// ---------------------------------------------------------------- 16: auto live share (permanent live links)
{
  const P = 'f1600000-0000-0000-0000-000000000001', Q = 'f1600000-0000-0000-0000-000000000002';
  await db.exec(`reset role; insert into auth.users (id, raw_user_meta_data) values ('${P}', '{"display_name":"Ria"}'), ('${Q}', '{"display_name":"Sam"}')`);
  const anon = async (sql, params) => {
    await db.exec(`reset role; set request.jwt.claim.sub = ''; set role anon;`);
    try { return (await db.query(sql, params)).rows; } catch (e) { return 'ERR ' + e.message; } finally { await db.exec('reset role'); }
  };
  const view = async (t) => (await anon(`select live_view($1) v`, [t]))[0]?.v;
  const bk = (await as(P, `select * from create_bike('Splendor', null)`))[0];
  await as(Q, `select * from join_bike($1)`, [bk.invite_code]);

  let r = await as(P, `select * from add_live_link('  Meera ')`); const L = r[0];
  ok('live link made', L?.name === 'Meera' && L.token.length === 64, r);
  r = await as(P, `select * from add_live_link('   ')`); ok('blank link name refused', String(r).includes('BAD_NAME'), r);
  r = await anon(`select * from add_live_link('x')`); ok('anon cannot make links', String(r).startsWith('ERR'), r);
  r = await as(Q, `select token from live_links`); ok('partner cannot see my links', Array.isArray(r) && r.length === 0, r);
  let v = await view(L.token); ok('not riding: link says idle, no location', v?.status === 'idle' && !v.points && v.name === 'Ria', v);

  // partner rides: my link shows nothing
  const qr = (await as(Q, `select * from start_ride($1)`, [bk.id]))[0];
  v = await view(L.token); ok('partner ride is not on my link', v?.status === 'idle', v);
  r = await as(Q, `select * from end_ride($1, 0)`, [qr.id]); ok('partner ride ended', r[0]?.status === 'completed', r);

  // I ride: shown by itself
  const rd = (await as(P, `select * from start_ride($1)`, [bk.id]))[0];
  const t1 = new Date(rd.started_at).getTime();
  await as(P, `select add_ride_points($1, $2)`, [rd.id, JSON.stringify(Array.from({ length: 5 }, (_, i) => ({ seq: i, lat: 26.9 + i * 0.0003, lng: 75.8, accuracy: 6, speed: 9, t: t1 + i * 2000 })))]);
  v = await view(L.token); ok('my ride shows on the link by itself', v?.status === 'live' && v.points.length === 5, v);
  r = await anon(`select live_viewer_ping($1, 26.91, 75.81, 'Meera') ok`, [L.token]); ok('viewer can share location on a link', r[0]?.ok === true, r);
  r = await as(P, `select viewer_name from live_shares where link_token = $1 and stopped_at is null`, [L.token]); ok('rider sees who is watching', r[0]?.viewer_name === 'Meera', r);
  // a one-off share does not stop the auto one
  await as(P, `select * from start_live_share($1)`, [rd.id]);
  v = await view(L.token); ok('one-off share leaves the link live', v?.status === 'live', v);
  // pause, resume
  await as(P, `select * from set_live_link_paused($1, true)`, [L.token]);
  v = await view(L.token); ok('paused link shows nothing', v?.status === 'idle' && v.paused === true && !v.points, v);
  r = await anon(`select live_viewer_ping($1, 26.91, 75.81) ok`, [L.token]); ok('no viewer ping while paused', r[0]?.ok === false, r);
  await as(P, `select * from set_live_link_paused($1, false)`, [L.token]);
  v = await view(L.token); ok('resumed link is live again mid-ride', v?.status === 'live', v);
  r = await as(Q, `select * from set_live_link_paused($1, true)`, [L.token]); ok('partner cannot pause my link', String(r).includes('NOT_FOUND'), r);
  // this ride only
  await as(P, `select stop_ride_auto_share($1)`, [rd.id]);
  v = await view(L.token); ok('stopped for this ride', v?.status === 'idle', v);
  await as(P, `select * from set_live_link_paused($1, false)`, [L.token]);
  // ride ends: reached
  await as(P, `select live_ride_reached($1, 'College')`, [rd.id]);
  r = await as(P, `select * from end_ride($1, 0)`, [rd.id]); ok('my ride ended', r[0]?.status === 'completed', r);
  v = await view(L.token); ok('after the ride: idle with reached, no location', v?.status === 'idle' && v.last?.reached === 'College' && !v.points, v);
  r = await anon(`select live_viewer_ping($1, 26.91, 75.81) ok`, [L.token]); ok('no viewer ping after the ride', r[0]?.ok === false, r);
  r = await as(P, `select count(*)::int c from live_shares where link_token = $1 and viewer_lat is not null`, [L.token]); ok('viewer location wiped', r[0]?.c === 0, r);
  // next ride picks up again
  const rd2 = (await as(P, `select * from start_ride($1)`, [bk.id]))[0];
  v = await view(L.token); ok('next ride shows on its own', v?.status === 'live', v);
  // delete the link
  r = await as(Q, `select revoke_live_link($1)`, [L.token]); v = await view(L.token); ok('partner cannot delete my link', v?.status === 'live', v);
  await as(P, `select revoke_live_link($1)`, [L.token]);
  v = await view(L.token); ok('deleted link is gone', v?.status === 'gone', v);
  r = await anon(`select live_viewer_ping($1, 26.91, 75.81) ok`, [L.token]); ok('no ping on a deleted link', r[0]?.ok === false, r);
  await as(P, `select * from end_ride($1, 0)`, [rd2.id]);
  r = await as(P, `select token from live_links`); ok('rider still sees own links', r.length === 1, r);
  r = await anon(`select token from live_links`); ok('anon cannot read links', String(r).startsWith('ERR') || r.length === 0, r);
}
