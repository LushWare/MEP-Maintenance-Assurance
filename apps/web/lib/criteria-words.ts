/**
 * Plain-language descriptions of acceptance criteria (hvactor.assurance.acceptance-criteria/v1).
 * Criteria hold references to the asset's approved limits and settings, never numbers, so the
 * words name those references ("the approved high warning limit").
 */

export interface Selector { parameterKey: string; phase: string }
export interface CriterionDoc {
  criterionKey: string;
  label: string;
  description?: string;
  mandatory: boolean;
  kind: string;
  componentTypes?: string[];
  measurement?: Selector;
  preMeasurement?: Selector;
  postMeasurement?: Selector;
  limit?: { parameterKey: string; level: string; op: string };
  range?: { parameterKey: string; lowLevel: string; highLevel: string };
  target?: { targetSetting: string; toleranceSetting: string };
  improvement?: { direction: string; minChangeSetting?: string };
  baseline?: { parameterKey: string; toleranceSetting: string };
  telemetry?: { parameterKey: string; limitLevelHigh?: string; limitLevelLow?: string };
  trend?: { parameterKey: string; maxRateSetting: string; direction?: string };
  requiredOperatingState?: string[];
  stepKeys?: string[];
  explanation?: string;
}
export interface CriteriaSetDoc {
  setKey: string;
  title: string;
  description?: string;
  applicability?: { equipmentTypes?: string[]; componentTypes?: string[]; procedureKeys?: string[] };
  criteria?: CriterionDoc[];
  sourceReferenceKeys?: string[];
  notes?: string;
}

export const KIND_LABEL: Record<string, string> = {
  WITHIN_LIMIT: 'Limit', WITHIN_RANGE: 'Range', TARGET_TOLERANCE: 'Target', IMPROVEMENT: 'Improvement',
  BASELINE_TOLERANCE: 'Baseline', TELEMETRY_STABLE: 'Live readings', TREND_STABLE: 'Trend',
  STEPS_COMPLETED: 'Steps', EVIDENCE_PRESENT: 'Evidence', NO_OPEN_DEFECT: 'Defects',
};

/** What each kind of criterion can check, for the glossary. */
export const KIND_HELP: [string, string][] = [
  ['WITHIN_LIMIT', 'A reading is below or above one of the asset\'s approved limits.'],
  ['WITHIN_RANGE', 'A reading is between two approved limits.'],
  ['TARGET_TOLERANCE', 'A reading is close enough to an approved target.'],
  ['IMPROVEMENT', 'A reading got better (or no worse) from before to after the work.'],
  ['BASELINE_TOLERANCE', 'A reading is close to what is normal for this asset.'],
  ['TELEMETRY_STABLE', 'Live readings stay inside approved limits for a while after the work.'],
  ['TREND_STABLE', 'Live readings do not drift faster than an approved rate.'],
  ['STEPS_COMPLETED', 'The technician completed the listed procedure steps.'],
  ['EVIDENCE_PRESENT', 'Required photos, documents or signatures are attached.'],
  ['NO_OPEN_DEFECT', 'No defect found during the work is left open.'],
];

const ABBR: Record<string, string> = { dp: 'DP', de: 'DE', nde: 'NDE', vfd: 'VFD', chw: 'CHW', chwp: 'CHWP', ahu: 'AHU', rpm: 'RPM', kw: 'kW', min: 'minimum', max: 'maximum' };
const MEASURES = new Set(['vibration', 'temperature', 'bearing_temperature', 'pressure', 'current', 'dp', 'speed', 'flow']);
const words = (s: string) => s.split(/[._]+/).filter(Boolean).map((w) => ABBR[w.toLowerCase()] ?? w.toLowerCase()).join(' ');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** ahu.final_filter.dp → "final filter DP" (the equipment prefix is dropped). */
export function paramWords(key: string | undefined): string {
  if (!key) return 'the reading';
  const parts = key.split('.');
  const rest = parts.length > 1 ? parts.slice(1) : parts;
  // chwp.vibration.pump_bearing → "pump bearing vibration": the measured quantity reads last.
  const i = rest.findIndex((p) => MEASURES.has(p));
  if (i >= 0 && i < rest.length - 1) rest.push(...rest.splice(i, 1));
  return words(rest.join('.'));
}

/** A setting reference: verification.fan_current.baseline_tolerance_percent → "fan current baseline tolerance percent" setting. */
export const settingWords = (key: string | undefined) => (key ? `"${words(key.split('.').slice(key.includes('.') ? 1 : 0).join('.'))}" setting` : 'setting');

const LEVEL: Record<string, string> = {
  design: 'design value', expected_min: 'expected minimum', expected_max: 'expected maximum',
  warning_low: 'low warning limit', warning_high: 'high warning limit', critical_low: 'low critical limit', critical_high: 'high critical limit',
};
export const levelWords = (l: string | undefined) => (l ? LEVEL[l] ?? words(l) : 'limit');

const PHASE: Record<string, string> = { PRE: 'before the work', DURING: 'during the work', POST: 'after the work', FOLLOW_UP: 'at the follow-up' };
const phaseWords = (s?: Selector) => (s ? PHASE[s.phase] ?? s.phase.toLowerCase() : 'after the work');
const OP: Record<string, string> = { lt: 'below', lte: 'at or below', gt: 'above', gte: 'at or above' };
const DIRECTION: Record<string, string> = { DECREASE: 'go down', INCREASE: 'go up', NOT_INCREASE: 'not go up', NOT_DECREASE: 'not go down' };

/** One sentence saying how a criterion is checked. */
export function describeCriterion(c: CriterionDoc): string {
  const m = c.measurement ?? c.postMeasurement ?? c.preMeasurement;
  let s: string;
  switch (c.kind) {
    case 'WITHIN_LIMIT':
      s = `${cap(paramWords(m?.parameterKey ?? c.limit?.parameterKey))} measured ${phaseWords(m)} must be ${OP[c.limit?.op ?? ''] ?? 'within'} the approved ${levelWords(c.limit?.level)}.`;
      break;
    case 'WITHIN_RANGE':
      s = `${cap(paramWords(m?.parameterKey ?? c.range?.parameterKey))} measured ${phaseWords(m)} must be between the approved ${levelWords(c.range?.lowLevel)} and ${levelWords(c.range?.highLevel)}.`;
      break;
    case 'TARGET_TOLERANCE':
      s = `${cap(paramWords(m?.parameterKey))} measured ${phaseWords(m)} must be within the approved ${settingWords(c.target?.toleranceSetting)} of the target in the ${settingWords(c.target?.targetSetting)}.`;
      break;
    case 'IMPROVEMENT':
      s = `${cap(paramWords((c.postMeasurement ?? c.preMeasurement ?? m)?.parameterKey))} must ${DIRECTION[c.improvement?.direction ?? ''] ?? 'improve'} from before to after the work${c.improvement?.minChangeSetting ? `, by at least the approved ${settingWords(c.improvement.minChangeSetting)}` : ''}.`;
      break;
    case 'BASELINE_TOLERANCE':
      s = `${cap(paramWords(m?.parameterKey ?? c.baseline?.parameterKey))} measured ${phaseWords(m)} must stay within the approved ${settingWords(c.baseline?.toleranceSetting)} of this asset's normal value.`;
      break;
    case 'TELEMETRY_STABLE': {
      const t = c.telemetry;
      const bounds = [t?.limitLevelHigh && `below the approved ${levelWords(t.limitLevelHigh)}`, t?.limitLevelLow && `above the approved ${levelWords(t.limitLevelLow)}`].filter(Boolean).join(' and ');
      s = `Live readings of ${paramWords(t?.parameterKey)} must stay ${bounds || 'steady'} through the observation period after the work.`;
      break;
    }
    case 'TREND_STABLE': {
      const verb = c.trend?.direction === 'INCREASE' ? 'rise' : c.trend?.direction === 'DECREASE' ? 'fall' : 'change';
      s = `${cap(paramWords(c.trend?.parameterKey))} must not ${verb} faster per hour than the approved ${settingWords(c.trend?.maxRateSetting)} after the work.`;
      break;
    }
    case 'STEPS_COMPLETED': {
      const n = c.stepKeys?.length ?? 0;
      s = n ? `The technician must complete ${n} listed procedure step${n === 1 ? '' : 's'}.` : 'The technician must complete the listed procedure steps.';
      break;
    }
    case 'EVIDENCE_PRESENT': s = 'The required photos, documents or signatures must be attached.'; break;
    case 'NO_OPEN_DEFECT': s = 'No defect found during the work may be left open.'; break;
    default: s = `Checked as ${words(c.kind)}.`;
  }
  if (c.requiredOperatingState?.length) s += ` Counts only while the equipment is ${c.requiredOperatingState.map((x) => x.toLowerCase()).join(' or ')}.`;
  if (c.componentTypes?.length) s += ` Applies to: ${c.componentTypes.map(words).join(', ')}.`;
  return s;
}

/** AHU.PROC.FILTER_INSPECT_REPLACE → "AHU filter inspect replace". */
export const procedureWords = (key: string) => {
  const parts = key.split('.');
  return words([parts[0], ...parts.slice(2)].join('.')).replace(/^\w+/, (w) => w.toUpperCase());
};

/** Any key in words: maintenance.filter_inspection.interval_days → "Filter inspection interval days" (the first segment is dropped when asked). */
export const keyWords = (key: string, dropPrefix = true) => {
  const parts = key.split('.');
  return cap(words((dropPrefix && parts.length > 1 ? parts.slice(1) : parts).join('.')));
};

const UNIT: Record<string, string> = { d: 'days', h: 'hours', min: 'minutes', s: 'seconds', degC: '°C', 'mm/s/h': 'mm/s per hour' };
/** Units as people write them. */
export const unitWords = (u: string | null | undefined) => (u ? UNIT[u] ?? u : '');
