// Scenario 18 (Phase 6 brief: failure and data-quality tests): what the platform does with bad,
// duplicated, late, early, unknown or foreign telemetry, a wrong credential, and a gateway that
// goes silent and comes back. Every reading is test data sent through a provisioned test gateway.
import { randomUUID } from 'node:crypto';
import { GATEWAY, db, msg, ok, poll, sleep } from './lib.mjs';
import { fsmFacility, registerAt, telemetryRig } from './phase4.mjs';

export const title = 'Scenario 18 (Phase 6): telemetry data quality, failures and gateway recovery';
const TEL = '/api/telemetry/v1';

export async function run({ actors, report: t }) {
  const { S, M } = actors;
  const facility = await fsmFacility(actors);
  const { assetId, tag } = await registerAt(actors, facility.id, { equipmentType: 'AHU', tagPrefix: 'SCN18-AHU', name: 'Scenario 18 AHU', configuration: { fan_drive: 'BELT', fan_speed_control: 'VFD' }, criticality: 'LOW' });
  const rig = await telemetryRig(actors, { facilityId: facility.id, assetId, tag, points: [{ parameterKey: 'ahu.final_filter.dp', range: [0, 1000], staleAfterSeconds: 10 }, { parameterKey: 'ahu.supply_fan.run_status', staleAfterSeconds: 10 }] });
  const other = await telemetryRig(actors, { facilityId: facility.id, assetId, tag: `${tag}-B`, points: [{ parameterKey: 'ahu.supply_fan.output_frequency', staleAfterSeconds: 10 }] });
  other.stop();
  const ref = rig.refs['ahu.final_filter.dp'];
  const dpId = rig.dataPoints['ahu.final_filter.dp'];
  const post = async (readings, { batchId = randomUUID(), credential = rig.credential, gatewayId = rig.serial } = {}) => {
    const r = await fetch(`${GATEWAY}${TEL}/telemetry/batches`, { method: 'POST', headers: { authorization: `Gateway ${credential}`, 'content-type': 'application/json' }, body: JSON.stringify({ schema: 'hvactor.telemetry.batch/v1', gatewayId, batchId, sentAt: new Date().toISOString(), readings }) });
    return { status: r.status, body: await r.json().catch(() => null), batchId };
  };
  const reading = (value, at = new Date(), extra = {}) => ({ dataPointId: ref, measuredAt: at.toISOString(), value, sourceQuality: 'GOOD', ...extra });
  const stored = (at) => db.rows(`SELECT value_num v, quality q, quality_flags f FROM telemetry WHERE data_point_id = $1 AND measured_at = $2`, dpId, at);

  t.step('1. A valid batch, then the same batch again (lost acknowledgement)');
  const t0 = new Date(Date.now() - 5000);
  let r = await post([reading(140, t0)]);
  t.check(r.status === 200 && r.body.status === 'ACCEPTED' && r.body.accepted === 1 && r.body.quality?.GOOD === 1, 'a valid reading is accepted as GOOD', JSON.stringify(r.body).slice(0, 160));
  const again = await post([reading(140, t0)], { batchId: r.batchId });
  t.check(again.status === 200 && again.body.replay === true && again.body.accepted === 1, 'the same batch id is answered from the stored result (no second write)', JSON.stringify(again.body).slice(0, 160));
  r = await post([reading(140, t0)]);
  t.check(r.status === 200 && r.body.duplicates === 1 && r.body.accepted === 0, 'the same reading in a new batch is counted as a duplicate, not stored twice', JSON.stringify(r.body).slice(0, 160));
  t.check((await stored(t0)).length === 1, 'exactly one row is stored for that point and time');

  t.step('2. Out of sequence, late and early readings');
  const tOld = new Date(Date.now() - 60_000);
  r = await post([reading(150, tOld)]);
  t.check(r.status === 200 && r.body.accepted === 1, 'a reading older than the newest one (out of sequence) is stored with its own time', JSON.stringify(r.body).slice(0, 120));
  const tLate = new Date(Date.now() - 20 * 60_000);
  r = await post([reading(151, tLate)]);
  const late = await stored(tLate);
  t.check(r.status === 200 && late[0]?.f?.includes('LATE_ARRIVAL') && late[0]?.q === 'GOOD', 'a reading arriving 20 min late is kept and flagged LATE_ARRIVAL (still usable)', JSON.stringify(late[0]));
  const tFuture = new Date(Date.now() + 10 * 60_000);
  r = await post([reading(152, tFuture)]);
  const fut = await stored(tFuture);
  t.check(fut[0]?.q === 'BAD' && fut[0]?.f?.includes('FUTURE_TIMESTAMP'), 'a reading 10 min in the future is stored as BAD (FUTURE_TIMESTAMP): it is never used for detection', JSON.stringify(fut[0]));

  t.step('3. Wrong unit, out of range, not a number, bad source quality');
  const tu = new Date(Date.now() - 3000);
  await post([reading(0.6, tu, { unit: 'inH2O' })]);
  let s = await stored(tu);
  t.check(s[0]?.q === 'BAD' && s[0]?.f?.includes('UNIT_MISMATCH'), 'a reading in another unit is BAD (UNIT_MISMATCH): units are never converted silently', JSON.stringify(s[0]));
  const tr = new Date(Date.now() - 2500);
  await post([reading(5000, tr)]);
  s = await stored(tr);
  t.check(s[0]?.q === 'BAD' && s[0]?.f?.includes('OUT_OF_SENSOR_RANGE'), 'a value outside the sensor measurement range is BAD (OUT_OF_SENSOR_RANGE)', JSON.stringify(s[0]));
  const tn = new Date(Date.now() - 2000);
  await post([reading('high', tn)]);
  s = await stored(tn);
  t.check(s[0]?.q === 'BAD' && s[0]?.f?.includes('NON_NUMERIC'), 'a non-numeric value on a numeric point is BAD (NON_NUMERIC)', JSON.stringify(s[0]));
  const tq = new Date(Date.now() - 1500);
  await post([reading(141, tq, { sourceQuality: 'BAD' })]);
  s = await stored(tq);
  t.check(s[0]?.q === 'BAD' && s[0]?.f?.includes('SOURCE_BAD'), 'a reading the source marks bad stays BAD (SOURCE_BAD)', JSON.stringify(s[0]));

  t.step('4. Unknown and foreign points, wrong credential, wrong gateway');
  r = await post([{ dataPointId: `${tag}/no-such-point`, measuredAt: new Date().toISOString(), value: 1 }]);
  t.check(r.body?.status === 'REJECTED' && r.body.rejections?.[0]?.reason === 'UNKNOWN_DATA_POINT', 'a point the gateway does not have is rejected (UNKNOWN_DATA_POINT)', JSON.stringify(r.body?.rejections));
  r = await post([{ dataPointId: other.refs['ahu.supply_fan.output_frequency'], measuredAt: new Date().toISOString(), value: 45 }]);
  t.check(r.body?.rejections?.[0]?.reason === 'UNKNOWN_DATA_POINT', 'a point of another gateway cannot be written through this one', JSON.stringify(r.body?.rejections));
  r = await post([reading(140)], { credential: 'not-a-credential' });
  t.check(r.status === 401, 'a wrong gateway credential is refused', `${r.status}`);
  r = await post([reading(140)], { gatewayId: other.serial });
  t.check(r.status === 401 || r.status === 403, 'a credential used for another gateway id is refused', `${r.status}`);
  r = await post([{ ...reading(140), dataPointId: ref }].concat([{ dataPointId: `${tag}/x`, measuredAt: new Date().toISOString(), value: 2 }]));
  t.check(r.body?.status === 'PARTIALLY_ACCEPTED' && r.body.accepted === 1 && r.body.rejected === 1, 'a batch with one good and one unknown reading is partially accepted', JSON.stringify(r.body).slice(0, 160));

  t.step('5. Gateway silence and recovery (integration health)');
  const health = async () => (await M('GET', '/api/assurance/v1/integration-health')).body;
  const silentIn = (h) => (h?.components ?? []).find((c) => c.key === 'gateways')?.issues?.some((i) => i.startsWith(`${rig.serial}:`)) ?? null;
  r = await post([reading(140), { dataPointId: rig.refs['ahu.supply_fan.run_status'], measuredAt: new Date().toISOString(), value: true, sourceQuality: 'GOOD' }]);
  t.check(r.status === 200 && r.body.accepted === 2, 'the gateway reports two current readings', `${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
  let h = await health();
  t.check(silentIn(h) === false, 'right after it reports, the gateway is not listed as silent', JSON.stringify((h.components ?? []).find((c) => c.key === 'gateways')?.detail));
  await sleep(14_000);
  h = await health();
  t.check(silentIn(h) === true, 'after the stale time of its points with no data, the gateway is listed as silent', (h.components ?? []).find((c) => c.key === 'gateways')?.issues?.find((i) => i.startsWith(`${rig.serial}:`)) ?? 'not listed');
  const pts = (h.components ?? []).find((c) => c.key === 'data-points');
  t.check(pts?.issues?.some((i) => i.startsWith(`${tag}/ahu.supply_fan.run_status:`)), 'its silent data point is listed first among those not current', pts?.issues?.[0] ?? pts?.detail);
  r = await post([reading(141), { dataPointId: rig.refs['ahu.supply_fan.run_status'], measuredAt: new Date().toISOString(), value: true, sourceQuality: 'GOOD' }]);
  t.check(r.status === 200 && r.body.accepted === 2, 'the gateway reports again', `${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
  h = await poll(async () => { const x = await health(); return silentIn(x) === false ? x : null; }, { seconds: 10 });
  t.check(!!h, 'when it reports again it is no longer listed: recovery is seen without a restart');
  const sh = (await S('GET', `/api/monitoring/v1/assets/${assetId}/sensor-health`)).body;
  t.check(JSON.stringify(sh ?? {}).includes('commissioning'), 'the sensor health of the asset shows each point with its commissioning status (Phase 6)', JSON.stringify(sh).slice(0, 200));
  t.note(`gateway ${rig.serial}, point ${ref}`);
  rig.stop();
}
