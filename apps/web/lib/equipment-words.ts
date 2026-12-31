/**
 * Plain words for the equipment profile. The services explain themselves for engineers
 * ("condition: no approved warning_high for ahu.supply_air_temp…"); these helpers say the same
 * thing from the structured fields (kind, key) so the page reads like a person wrote it.
 */
import { paramWords } from './criteria-words';

const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
export const readingName = (k: string | null | undefined) => cap(paramWords(k ?? undefined));

export const LEVEL_WORDS: Record<string, string> = {
  design: 'design value', expected_min: 'normal minimum', expected_max: 'normal maximum',
  warning_low: 'low warning level', warning_high: 'high warning level', critical_low: 'low urgent level', critical_high: 'high urgent level',
};

export type FixArea = 'sensor' | 'limits' | 'settings' | 'nameplate' | 'normal' | 'approval';
export interface Gap { kind: string; key: string; blocking: boolean; detail?: string }
export interface Labels { setting?: (key: string) => string; spec?: (key: string) => { label: string; recorded: boolean } }

/** One gap as a sentence ("Needs …"), as a to-do ("Enter …"), and which part of the setup fixes it. */
export function gapWords(g: Gap, l: Labels = {}): { text: string; todo: string; fix: FixArea } {
  const dot = g.key.lastIndexOf('.');
  const [param, level] = dot > 0 ? [g.key.slice(0, dot), g.key.slice(dot + 1)] : [g.key, ''];
  const unnamed = param.startsWith('?');
  switch (g.kind) {
    case 'RULE_NOT_APPROVED': return { text: 'The check itself still needs an engineer’s approval', todo: 'Approve the check', fix: 'approval' };
    case 'PROCEDURE_NOT_APPROVED': return { text: 'The procedure itself still needs an engineer’s approval', todo: 'Approve the procedure', fix: 'approval' };
    case 'PARAMETER_MISSING': return { text: `Needs a ${paramWords(g.key)} reading this equipment doesn’t have`, todo: `Add a ${paramWords(g.key)} reading to this equipment`, fix: 'sensor' };
    case 'NO_SENSOR': return { text: `Needs a sensor for ${paramWords(g.key)}`, todo: `Link a sensor for ${paramWords(g.key)}`, fix: 'sensor' };
    case 'LIMIT': {
      const what = unnamed ? 'a limit' : `the ${LEVEL_WORDS[level] ?? 'limit'} for ${paramWords(param)}`;
      return { text: `Needs ${what}`, todo: `Enter ${what}`, fix: 'limits' };
    }
    case 'BASELINE': {
      const what = unnamed ? 'normal readings' : `normal readings for ${paramWords(param)}`;
      return { text: `Needs approved ${what}`, todo: `Work out ${what}`, fix: 'normal' };
    }
    case 'SETTING': {
      const name = l.setting?.(g.key) ?? g.key;
      return { text: `Needs a value for “${name}”`, todo: `Enter “${name}”`, fix: 'settings' };
    }
    case 'OEM_VALUE': {
      const s = l.spec?.(g.key);
      const label = s?.label ?? (g.detail?.replace(/ (not recorded|recorded but).*$/, '') || g.key);
      return s?.recorded
        ? { text: `The ${label} needs checking against its document`, todo: `Check the ${label} against its document`, fix: 'nameplate' }
        : { text: `Needs the ${label} from the nameplate`, todo: `Fill in the ${label}`, fix: 'nameplate' };
    }
    default: return { text: g.detail ?? g.key, todo: g.detail ?? g.key, fix: 'approval' };
  }
}

/** What to do for each kind of gap, in the order a person would do them. */
export const FIX: Record<FixArea, { title: string; who: string; anchor: string }> = {
  sensor: { title: 'Link sensors', who: 'Anyone who manages devices', anchor: '/devices' },
  nameplate: { title: 'Fill in nameplate details', who: 'A technician or engineer', anchor: '#nameplate' },
  limits: { title: 'Enter limits from the manufacturer', who: 'An HVAC engineer', anchor: '#limits' },
  settings: { title: 'Enter settings', who: 'An HVAC engineer', anchor: '#settings' },
  normal: { title: 'Work out normal readings', who: 'An HVAC engineer', anchor: 'baselines' },
  approval: { title: 'Approve checks and procedures', who: 'A senior HVAC engineer', anchor: '/engineering' },
};
export const FIX_ORDER: FixArea[] = ['sensor', 'nameplate', 'limits', 'settings', 'normal', 'approval'];

/** What a sensor problem means, without data point and gateway codes. */
export const SENSOR_TEXT: Record<string, string> = {
  INACTIVE: 'It is switched off in IoT Devices, so its readings are ignored.',
  NO_DATA: 'No reading has arrived from it yet.',
  STALE: 'Readings have stopped arriving.',
  COMMUNICATION_LOST: 'The connection to it has been lost.',
  SENSOR_FAULT: 'It is reporting a fault, so its readings can’t be trusted.',
  DATA_QUALITY: 'Its readings look unreliable.',
  CALIBRATION_OVERDUE: 'It is due for calibration.',
};

/** A reading value for people: sensible rounding, on/off for true/false. */
export function readingValue(v: unknown): string {
  if (typeof v === 'number') return Number.isFinite(v) ? v.toLocaleString(undefined, { maximumFractionDigits: Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2 }) : '—';
  if (typeof v === 'boolean') return v ? 'On' : 'Off';
  if (v === null || v === undefined || v === '') return '—';
  return String(v);
}

export const MODE_WORDS: Record<string, string> = {
  running: 'Running', running_occupied: 'Running while the building is in use', running_unoccupied: 'Running while the building is empty', start_up: 'Starting up', off: 'Switched off',
};
export const modeWords = (m: string) => MODE_WORDS[m] ?? cap(m.replaceAll('_', ' '));

export const OUTCOME_CLASS: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'muted' }> = {
  SUCCESSFUL: { label: 'Worked', tone: 'ok' }, PARTIALLY_SUCCESSFUL: { label: 'Partly worked', tone: 'warn' }, UNSUCCESSFUL: { label: 'Didn’t work', tone: 'bad' },
  INCONCLUSIVE: { label: 'Can’t tell', tone: 'muted' }, PENDING_MEASUREMENT: { label: 'Waiting for readings', tone: 'muted' }, PENDING_VERIFICATION: { label: 'Waiting for a check', tone: 'muted' },
};
