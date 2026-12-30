import { canonicalJson } from '@tscrm/assurance-contracts';
import { sha256Hex } from './records';
import { convertSpan, convertValue } from './units';

/**
 * Sensor commissioning (Phase 6, ADR-094/095). Before a data point's readings are trusted for a
 * pilot, a person checks that the sensor is identified, configured, mapped, calibrated,
 * communicating, and that its readings agree with a reference instrument. This module decides
 * each check from the facts given; it never supplies a tolerance. The allowed difference in the
 * reference check is the sensor's STATED accuracy plus the reference instrument's STATED
 * uncertainty, both entered by people from datasheets and certificates. Missing facts give
 * MISSING, never PASS.
 */

export type CommissioningCheckKey =
  | 'DEVICE_IDENTIFIED' | 'MEASUREMENT_TYPE' | 'MEASUREMENT_RANGE' | 'UNIT_MATCHES_PARAMETER' | 'ACCURACY_STATED'
  | 'INSTALLATION_LOCATION' | 'MAPPED_TO_EQUIPMENT' | 'GATEWAY_ASSOCIATED' | 'COMMUNICATION_CONFIGURED'
  | 'CALIBRATION_VALID' | 'COMMUNICATING' | 'READINGS_USABLE' | 'REFERENCE_CHECK' | 'VERIFICATION_EVIDENCE';

export type CheckStatus = 'PASS' | 'FAIL' | 'MISSING' | 'NOT_APPLICABLE';

export interface CommissioningCheck {
  key: CommissioningCheckKey;
  status: CheckStatus;
  detail: string;
}

/** How a datasheet states accuracy. PERCENT_OF_SPAN needs the measurement range. */
export interface StatedAccuracy {
  value: number;
  basis: 'ABSOLUTE' | 'PERCENT_OF_READING' | 'PERCENT_OF_SPAN';
  /** For ABSOLUTE: the unit the value is in (defaults to the data point unit). */
  unit?: string | null;
  /** Where it was read, e.g. "datasheet rev C, table 2". */
  source?: string | null;
}

export interface ReferenceReading {
  value: number;
  unit: string;
  measuredAt: string;
  instrument: { kind: string; serialNumber: string; calibrationValidUntil: string | null; uncertainty: number | null; uncertaintyUnit?: string | null };
}

export interface CommissioningInput {
  at: string;
  dataPoint: {
    id: string; externalRef: string; source: 'SENSOR' | 'BMS' | 'VFD' | 'METER' | 'DERIVED'; valueType: string; unit: string;
    measurementType: string | null; measurementRangeMin: number | null; measurementRangeMax: number | null;
    staleAfterSeconds: number; status: string; installationLocation: string | null;
  };
  device: { id: string; manufacturer: string | null; model: string | null; serialNumber: string | null; protocol: string; address: string | null; accuracy: StatedAccuracy | null } | null;
  gateway: { id: string; serialNumber: string; status: string; lastSeenAt: string | null } | null;
  mapping: { id: string; assetId: string; parameterKey: string; parameterUnit: string; componentId: string | null } | null;
  calibration: { id: string; calibratedAt: string; dueAt: string | null; result: 'PASS' | 'ADJUSTED' | 'FAIL' } | null;
  /** Readings of this point in the check window (normally its stale-after time before `at`). */
  window: { from: string; to: string; good: number; uncertain: number; bad: number; goodMean: number | null; flags: Record<string, number> };
  reference: ReferenceReading | null;
  evidence: { kind: string; ref: string }[];
}

export interface CommissioningAssessment {
  result: 'PASSED' | 'FAILED';
  checks: CommissioningCheck[];
  referenceComparison: null | {
    telemetryMean: number; referenceValue: number; unit: string; difference: number;
    allowed: number | null; sensorAllowance: number | null; instrumentAllowance: number | null; within: boolean | null;
  };
  /** What still blocks a PASSED result, in check order. */
  blocking: CommissioningCheckKey[];
}

/**
 * How far a reference reading's time may be after the end of the telemetry window: the device
 * clock tolerance used for offline inspection capture (5 min). Clock handling, not an engineering
 * tolerance; the comparison itself still uses only the stated accuracies.
 */
export const REFERENCE_CLOCK_TOLERANCE_MS = 5 * 60_000;

/** Sources whose calibration belongs to another system (BMS, drive, derived value): checked by reference instead. */
const CALIBRATION_ELSEWHERE = new Set(['BMS', 'VFD', 'DERIVED']);

const nonEmpty = (s: string | null | undefined): boolean => typeof s === 'string' && s.trim().length > 0;

/** The sensor's own allowance at a reading, in the data point unit. Null when it cannot be stated. */
export function sensorAllowance(acc: StatedAccuracy | null, reading: number, dp: { unit: string; measurementRangeMin: number | null; measurementRangeMax: number | null }): { value: number | null; reason?: string } {
  if (!acc) return { value: null, reason: 'no stated accuracy' };
  if (!(acc.value >= 0) || !Number.isFinite(acc.value)) return { value: null, reason: 'stated accuracy is not a non-negative number' };
  if (acc.basis === 'PERCENT_OF_READING') return { value: (Math.abs(reading) * acc.value) / 100 };
  if (acc.basis === 'PERCENT_OF_SPAN') {
    if (dp.measurementRangeMin === null || dp.measurementRangeMax === null) return { value: null, reason: 'percent-of-span accuracy needs the measurement range' };
    return { value: ((dp.measurementRangeMax - dp.measurementRangeMin) * acc.value) / 100 };
  }
  const c = convertSpan(acc.value, acc.unit ?? dp.unit, dp.unit);
  return c.ok ? { value: c.value } : { value: null, reason: c.reason };
}

export function assessCommissioning(i: CommissioningInput): CommissioningAssessment {
  const checks: CommissioningCheck[] = [];
  const add = (key: CommissioningCheckKey, status: CheckStatus, detail: string) => checks.push({ key, status, detail });
  const dp = i.dataPoint;
  const now = Date.parse(i.at);

  // Identification and configuration
  const physical = dp.source === 'SENSOR' || dp.source === 'METER';
  if (!i.device) add('DEVICE_IDENTIFIED', physical ? 'MISSING' : 'NOT_APPLICABLE', physical ? 'no field device is linked to this data point' : `${dp.source} point: the value comes from an existing system`);
  else {
    const missing = (['manufacturer', 'model', 'serialNumber'] as const).filter((k) => !nonEmpty(i.device![k]));
    add('DEVICE_IDENTIFIED', missing.length ? 'MISSING' : 'PASS', missing.length ? `device has no ${missing.join(', ')}` : `${i.device.manufacturer} ${i.device.model}, serial ${i.device.serialNumber}`);
  }
  add('MEASUREMENT_TYPE', nonEmpty(dp.measurementType) ? 'PASS' : 'MISSING', nonEmpty(dp.measurementType) ? dp.measurementType! : 'measurement type not stated');
  if (dp.valueType !== 'NUMBER') add('MEASUREMENT_RANGE', 'NOT_APPLICABLE', `${dp.valueType} point`);
  else if (dp.measurementRangeMin === null || dp.measurementRangeMax === null) add('MEASUREMENT_RANGE', 'MISSING', 'measurement range (from the datasheet) not stated');
  else add('MEASUREMENT_RANGE', 'PASS', `${dp.measurementRangeMin} to ${dp.measurementRangeMax} ${dp.unit}`);

  if (!i.mapping) add('UNIT_MATCHES_PARAMETER', 'MISSING', 'not mapped, so there is no parameter unit to compare');
  else if (i.mapping.parameterUnit.trim() === dp.unit.trim()) add('UNIT_MATCHES_PARAMETER', 'PASS', `${dp.unit}`);
  else add('UNIT_MATCHES_PARAMETER', 'FAIL', `data point sends ${dp.unit}, parameter ${i.mapping.parameterKey} expects ${i.mapping.parameterUnit}`);

  if (dp.valueType !== 'NUMBER') add('ACCURACY_STATED', 'NOT_APPLICABLE', `${dp.valueType} point`);
  else if (!i.device?.accuracy) add('ACCURACY_STATED', 'MISSING', 'no stated accuracy for this sensor');
  else {
    const a = i.device.accuracy;
    // Any reading will do to see whether the statement is usable at all (percent of reading always is).
    const usableStatement = sensorAllowance(a, 0, dp);
    const txt = `±${a.value}${a.basis === 'ABSOLUTE' ? ` ${a.unit ?? dp.unit}` : a.basis === 'PERCENT_OF_READING' ? '% of reading' : '% of span'}${a.source ? ` (${a.source})` : ''}`;
    add('ACCURACY_STATED', usableStatement.value === null ? 'FAIL' : 'PASS', usableStatement.value === null ? `stated accuracy ${txt} cannot be used: ${usableStatement.reason}` : txt);
  }
  add('INSTALLATION_LOCATION', nonEmpty(dp.installationLocation) ? 'PASS' : 'MISSING', nonEmpty(dp.installationLocation) ? dp.installationLocation! : 'installation location not recorded');
  add('MAPPED_TO_EQUIPMENT', i.mapping ? 'PASS' : 'MISSING', i.mapping ? `asset ${i.mapping.assetId}, ${i.mapping.parameterKey}${i.mapping.componentId ? `, component ${i.mapping.componentId}` : ''}` : 'no current mapping to an asset parameter');
  add('GATEWAY_ASSOCIATED', i.gateway ? 'PASS' : 'MISSING', i.gateway ? `gateway ${i.gateway.serialNumber} (${i.gateway.status})` : 'no gateway');
  if (!i.device) add('COMMUNICATION_CONFIGURED', i.gateway ? 'PASS' : 'MISSING', i.gateway ? `channel ${dp.externalRef} on the gateway` : 'no gateway');
  else add('COMMUNICATION_CONFIGURED', nonEmpty(i.device.address) ? 'PASS' : 'MISSING', nonEmpty(i.device.address) ? `${i.device.protocol} ${i.device.address}` : `${i.device.protocol}: no field address recorded`);

  // Calibration
  if (CALIBRATION_ELSEWHERE.has(dp.source)) add('CALIBRATION_VALID', 'NOT_APPLICABLE', `${dp.source} point: calibration belongs to the source system; agreement is checked by the reference check`);
  else if (!i.calibration) add('CALIBRATION_VALID', 'MISSING', 'no calibration record');
  else if (i.calibration.result === 'FAIL') add('CALIBRATION_VALID', 'FAIL', `last calibration ${i.calibration.calibratedAt} failed`);
  else if (i.calibration.dueAt && Date.parse(i.calibration.dueAt) < now) add('CALIBRATION_VALID', 'FAIL', `calibration was due ${i.calibration.dueAt}`);
  else if (!i.calibration.dueAt) add('CALIBRATION_VALID', 'MISSING', `calibrated ${i.calibration.calibratedAt} but no due date recorded`);
  else add('CALIBRATION_VALID', 'PASS', `calibrated ${i.calibration.calibratedAt} (${i.calibration.result}), due ${i.calibration.dueAt}`);

  // Communication and readings
  const w = i.window;
  const usable = w.good + w.uncertain;
  if (dp.status !== 'ACTIVE') add('COMMUNICATING', 'FAIL', `data point is ${dp.status}`);
  else if (usable + w.bad === 0) add('COMMUNICATING', 'FAIL', `no reading between ${w.from} and ${w.to}`);
  else add('COMMUNICATING', 'PASS', `${usable + w.bad} reading(s) between ${w.from} and ${w.to}`);
  if (usable + w.bad === 0) add('READINGS_USABLE', 'MISSING', 'no readings to judge');
  else if (w.bad > 0) {
    const flags = Object.entries(w.flags).filter(([, n]) => n > 0).map(([f, n]) => `${f}×${n}`).sort();
    add('READINGS_USABLE', 'FAIL', `${w.bad} unusable reading(s) in the window${flags.length ? ` (${flags.join(', ')})` : ''}`);
  } else if (w.good === 0) add('READINGS_USABLE', 'FAIL', `${w.uncertain} reading(s), all UNCERTAIN`);
  else add('READINGS_USABLE', 'PASS', `${w.good} GOOD${w.uncertain ? `, ${w.uncertain} UNCERTAIN` : ''}`);

  // Reference check
  let referenceComparison: CommissioningAssessment['referenceComparison'] = null;
  const ref = i.reference;
  if (dp.valueType !== 'NUMBER') add('REFERENCE_CHECK', 'NOT_APPLICABLE', `${dp.valueType} point`);
  else if (!ref) add('REFERENCE_CHECK', 'MISSING', 'no reference reading taken');
  else if (w.goodMean === null) add('REFERENCE_CHECK', 'MISSING', 'no GOOD telemetry in the window to compare with the reference');
  else {
    const conv = convertValue(ref.value, ref.unit, dp.unit);
    const instrumentValid = ref.instrument.calibrationValidUntil !== null && Date.parse(ref.instrument.calibrationValidUntil) >= Date.parse(ref.measuredAt);
    const refAt = Date.parse(ref.measuredAt);
    // The window ends when the commissioning is submitted; a reference taken just before that, by a
    // device whose clock runs slightly ahead, is still in the window (DEF-006).
    if (!(refAt >= Date.parse(w.from) && refAt <= Date.parse(w.to) + REFERENCE_CLOCK_TOLERANCE_MS)) add('REFERENCE_CHECK', 'FAIL', `reference taken at ${ref.measuredAt}, outside the telemetry window ${w.from} to ${w.to}`);
    else if (!conv.ok) add('REFERENCE_CHECK', 'FAIL', `reference unit: ${conv.reason}`);
    else if (!instrumentValid) add('REFERENCE_CHECK', 'FAIL', ref.instrument.calibrationValidUntil ? `reference instrument ${ref.instrument.serialNumber} calibration expired ${ref.instrument.calibrationValidUntil}` : `reference instrument ${ref.instrument.serialNumber} has no calibration validity date`);
    else {
      const difference = w.goodMean - conv.value;
      const sensor = sensorAllowance(i.device?.accuracy ?? null, conv.value, dp);
      const inst = ref.instrument.uncertainty === null ? null : convertSpan(ref.instrument.uncertainty, ref.instrument.uncertaintyUnit ?? ref.unit, dp.unit);
      const instrumentAllowance = inst && inst.ok ? inst.value : null;
      const allowed = sensor.value !== null && instrumentAllowance !== null ? sensor.value + instrumentAllowance : null;
      const within = allowed === null ? null : Math.abs(difference) <= allowed + 1e-12;
      referenceComparison = { telemetryMean: w.goodMean, referenceValue: conv.value, unit: dp.unit, difference, allowed, sensorAllowance: sensor.value, instrumentAllowance, within };
      const diffTxt = `telemetry ${round(w.goodMean)} vs reference ${round(conv.value)} ${dp.unit} (difference ${round(difference)})`;
      if (allowed === null) add('REFERENCE_CHECK', 'MISSING', `${diffTxt}; no allowed difference: ${sensor.value === null ? sensor.reason : 'instrument uncertainty not stated'}`);
      else add('REFERENCE_CHECK', within ? 'PASS' : 'FAIL', `${diffTxt}, allowed ±${round(allowed)} (sensor ${round(sensor.value!)} + instrument ${round(instrumentAllowance!)})`);
    }
  }
  add('VERIFICATION_EVIDENCE', i.evidence.length ? 'PASS' : 'MISSING', i.evidence.length ? i.evidence.map((e) => `${e.kind}: ${e.ref}`).join('; ') : 'no installation or verification evidence referenced');

  const blocking = checks.filter((c) => c.status === 'FAIL' || c.status === 'MISSING').map((c) => c.key);
  return { result: blocking.length ? 'FAILED' : 'PASSED', checks, referenceComparison, blocking };
}

const round = (x: number): number => Math.round(x * 1e6) / 1e6;

/**
 * What a commissioning record checked, hashed. A change to the device, the data point's
 * configuration, the mapping or the calibration changes the hash, and the point needs
 * commissioning again.
 */
export function commissioningSnapshot(i: Pick<CommissioningInput, 'dataPoint' | 'device' | 'mapping' | 'calibration' | 'gateway'>): { snapshot: Record<string, unknown>; sha256: string } {
  const snapshot = {
    dataPoint: { id: i.dataPoint.id, externalRef: i.dataPoint.externalRef, source: i.dataPoint.source, valueType: i.dataPoint.valueType, unit: i.dataPoint.unit, measurementType: i.dataPoint.measurementType, measurementRangeMin: i.dataPoint.measurementRangeMin, measurementRangeMax: i.dataPoint.measurementRangeMax, installationLocation: i.dataPoint.installationLocation },
    device: i.device ? { id: i.device.id, manufacturer: i.device.manufacturer, model: i.device.model, serialNumber: i.device.serialNumber, protocol: i.device.protocol, address: i.device.address, accuracy: i.device.accuracy } : null,
    gatewayId: i.gateway?.id ?? null,
    mapping: i.mapping ? { id: i.mapping.id, assetId: i.mapping.assetId, parameterKey: i.mapping.parameterKey } : null,
    calibration: i.calibration ? { id: i.calibration.id, dueAt: i.calibration.dueAt, result: i.calibration.result } : null,
  };
  return { snapshot, sha256: sha256Hex(canonicalJson(snapshot)) };
}

export type CommissioningStatus = 'NOT_COMMISSIONED' | 'AWAITING_VERIFICATION' | 'COMMISSIONED' | 'FAILED' | 'RECOMMISSIONING_REQUIRED';

/** A data point's commissioning status from its newest record and the hash of its configuration now. */
export function commissioningStatus(
  latest: { result: 'PASSED' | 'FAILED'; snapshotSha256: string; verificationDecision: 'ACCEPTED' | 'REJECTED' | null } | null,
  currentSha256: string,
): { status: CommissioningStatus; reason: string } {
  if (!latest) return { status: 'NOT_COMMISSIONED', reason: 'never commissioned' };
  if (latest.result === 'FAILED') return { status: 'FAILED', reason: 'the newest commissioning failed' };
  if (latest.verificationDecision === 'REJECTED') return { status: 'FAILED', reason: 'the newest commissioning was rejected at verification' };
  if (latest.snapshotSha256 !== currentSha256) return { status: 'RECOMMISSIONING_REQUIRED', reason: 'the device, configuration, mapping or calibration changed after commissioning' };
  if (latest.verificationDecision === null) return { status: 'AWAITING_VERIFICATION', reason: 'passed; waiting for a second person to verify' };
  return { status: 'COMMISSIONED', reason: 'passed and verified; configuration unchanged since' };
}
