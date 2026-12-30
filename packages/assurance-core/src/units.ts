/**
 * Unit normalisation for comparing measurements (Phase 5, brief §7). Only unit arithmetic: SI
 * definitions and exact conversion factors, never an engineering value. Units of different
 * dimensions are never converted. A unit not in the table is comparable only with the same unit.
 *
 * Temperatures are converted as absolute values (°F -> °C uses the offset). A temperature
 * DIFFERENCE must be written as `K` or `delta_degC`, which convert by factor only.
 */

interface UnitDef { dimension: string; /** value in the base unit = value * factor + offset */ factor: number; offset?: number; base: string }

const U: Record<string, UnitDef> = {};
const def = (names: string[], d: UnitDef) => names.forEach((n) => (U[n.toLowerCase()] = d));

// temperature (absolute), base °C
def(['°C', 'degC', 'C', 'celsius'], { dimension: 'temperature', factor: 1, base: '°C' });
def(['°F', 'degF', 'F', 'fahrenheit'], { dimension: 'temperature', factor: 5 / 9, offset: -32 * 5 / 9, base: '°C' });
def(['K', 'kelvin'], { dimension: 'temperature_difference', factor: 1, base: 'K' });
def(['delta_degC'], { dimension: 'temperature_difference', factor: 1, base: 'K' });
def(['delta_degF'], { dimension: 'temperature_difference', factor: 5 / 9, base: 'K' });
// pressure, base Pa
def(['Pa'], { dimension: 'pressure', factor: 1, base: 'Pa' });
def(['kPa'], { dimension: 'pressure', factor: 1000, base: 'Pa' });
def(['MPa'], { dimension: 'pressure', factor: 1e6, base: 'Pa' });
def(['hPa', 'mbar'], { dimension: 'pressure', factor: 100, base: 'Pa' });
def(['bar'], { dimension: 'pressure', factor: 1e5, base: 'Pa' });
def(['psi'], { dimension: 'pressure', factor: 6894.757293168, base: 'Pa' });
def(['inH2O', 'in_wc', 'inwc'], { dimension: 'pressure', factor: 249.08891, base: 'Pa' });
def(['mmH2O', 'mm_wc'], { dimension: 'pressure', factor: 9.80665, base: 'Pa' });
// vibration velocity, base mm/s
def(['mm/s'], { dimension: 'velocity', factor: 1, base: 'mm/s' });
def(['in/s', 'ips'], { dimension: 'velocity', factor: 25.4, base: 'mm/s' });
def(['m/s'], { dimension: 'velocity', factor: 1000, base: 'mm/s' });
// acceleration
def(['m/s2', 'm/s²'], { dimension: 'acceleration', factor: 1, base: 'm/s²' });
def(['g'], { dimension: 'acceleration', factor: 9.80665, base: 'm/s²' });
// electric current, voltage, power
def(['A'], { dimension: 'current', factor: 1, base: 'A' });
def(['mA'], { dimension: 'current', factor: 0.001, base: 'A' });
def(['V'], { dimension: 'voltage', factor: 1, base: 'V' });
def(['kV'], { dimension: 'voltage', factor: 1000, base: 'V' });
def(['W'], { dimension: 'power', factor: 1, base: 'W' });
def(['kW'], { dimension: 'power', factor: 1000, base: 'W' });
// volume flow, base m³/h
def(['m3/h', 'm³/h'], { dimension: 'volume_flow', factor: 1, base: 'm³/h' });
def(['m3/s', 'm³/s'], { dimension: 'volume_flow', factor: 3600, base: 'm³/h' });
def(['L/s', 'l/s'], { dimension: 'volume_flow', factor: 3.6, base: 'm³/h' });
def(['L/min', 'l/min'], { dimension: 'volume_flow', factor: 0.06, base: 'm³/h' });
def(['gpm'], { dimension: 'volume_flow', factor: 0.227124707, base: 'm³/h' });
def(['cfm'], { dimension: 'volume_flow', factor: 1.699010796, base: 'm³/h' });
// rotation, frequency, ratios
def(['Hz'], { dimension: 'frequency', factor: 1, base: 'Hz' });
def(['rpm', 'r/min'], { dimension: 'rotational_speed', factor: 1, base: 'rpm' });
def(['%'], { dimension: 'ratio', factor: 1, base: '%' });
def(['%RH', '%rh'], { dimension: 'relative_humidity', factor: 1, base: '%RH' });
def(['s'], { dimension: 'time', factor: 1, base: 's' });
def(['min'], { dimension: 'time', factor: 60, base: 's' });
def(['h'], { dimension: 'time', factor: 3600, base: 's' });

export const unitDefinition = (unit: string): UnitDef | null => U[unit.trim().toLowerCase()] ?? null;

export type Conversion = { ok: true; value: number; converted: boolean } | { ok: false; reason: string };

/** Converts an absolute value. Same spelling is always fine, even for units not in the table. */
export function convertValue(value: number, from: string, to: string): Conversion {
  if (from.trim() === to.trim()) return { ok: true, value, converted: false };
  const a = unitDefinition(from);
  const b = unitDefinition(to);
  if (!a || !b) return { ok: false, reason: `No conversion between ${from} and ${to} (${!a ? from : to} is not a known unit)` };
  if (a.dimension !== b.dimension) return { ok: false, reason: `${from} (${a.dimension}) and ${to} (${b.dimension}) measure different quantities` };
  const base = value * a.factor + (a.offset ?? 0);
  return { ok: true, value: (base - (b.offset ?? 0)) / b.factor, converted: true };
}

/** Converts a difference or an uncertainty (no offset). */
export function convertSpan(span: number, from: string, to: string): Conversion {
  if (from.trim() === to.trim()) return { ok: true, value: span, converted: false };
  const a = unitDefinition(from);
  const b = unitDefinition(to);
  if (!a || !b || a.dimension !== b.dimension) return { ok: false, reason: `No conversion between ${from} and ${to}` };
  return { ok: true, value: (span * a.factor) / b.factor, converted: true };
}
