import type { OperatingState } from '@tscrm/assurance-contracts';

/**
 * Operating mode determination. Rules are scoped to modes, so a unit that is off,
 * starting, or under maintenance never raises condition anomalies.
 * Mode keys match the template operatingModes.
 */
export interface OperatingModeInput {
  now: string;
  command: boolean | null;
  runStatus: boolean | null;
  /** When run status last changed to true. */
  runningSince: string | null;
  /** Approved assessment.start_up_settle_seconds; null = unconfigured. */
  settleSeconds: number | null;
  /** An inspection is open on the asset, or the BMS reports hand/override. */
  maintenanceOverride: boolean;
  /** From the served area's operating schedule; only used by equipment with occupancy modes. */
  occupancy?: 'OCCUPIED' | 'UNOCCUPIED' | null;
}

/**
 * mode: the template operating mode that rules and limit sets are scoped to (unchanged since Phase 1).
 * state: the coarser operating state (Phase 4), reported next to the mode and never changing it.
 * UNKNOWN means run status is missing or stale; it is never reported as STOPPED, and rules
 * restricted to operating modes are then NOT_EVALUABLE rather than NOT_APPLICABLE.
 * STANDBY is not derived: there is no standby signal yet (duty/standby designation is future work).
 */
export type ModeResult = { mode: string; reason: string; state: OperatingState };

export function determineOperatingMode(equipmentType: string, i: OperatingModeInput): ModeResult {
  const m = modeOf(equipmentType, i);
  return { ...m, state: operatingStateOf(i, m.mode) };
}

function operatingStateOf(i: OperatingModeInput, mode: string): OperatingState {
  if (i.maintenanceOverride) return 'MAINTENANCE';
  if (i.runStatus === null) return 'UNKNOWN';
  if (i.runStatus === false) return i.command === true ? 'STARTING' : 'STOPPED';
  if (i.command === false) return 'STOPPING';
  return mode === 'start_up' ? 'STARTING' : 'RUNNING';
}

function modeOf(equipmentType: string, i: OperatingModeInput): { mode: string; reason: string } {
  if (i.maintenanceOverride) return { mode: 'maintenance', reason: 'open inspection or hand override' };
  if (i.runStatus !== true) return { mode: 'off', reason: i.runStatus === null ? 'run status unknown (missing or stale): condition rules suppressed' : i.command === true ? 'commanded on, not proven running' : 'not proven running' };
  if (i.settleSeconds === null) return { mode: 'start_up', reason: 'start-up settle time unconfigured: unit treated as in start-up, condition rules suppressed' };
  if (!i.runningSince || Date.parse(i.now) - Date.parse(i.runningSince) < i.settleSeconds * 1000) {
    return { mode: 'start_up', reason: 'within approved settle time' };
  }
  if (equipmentType === 'AHU') {
    if (i.occupancy === 'OCCUPIED') return { mode: 'running_occupied', reason: 'running, schedule occupied' };
    return { mode: 'running_unoccupied', reason: i.occupancy === 'UNOCCUPIED' ? 'running, schedule unoccupied' : 'running, occupancy unknown (treated as unoccupied)' };
  }
  return { mode: 'running', reason: 'running past settle time' };
}

/**
 * Run status, command and running-since at `now`, from the run-status and command samples, as the
 * live evaluation reads them: the newest GOOD boolean no older than maxAgeSeconds, and the start of
 * the trailing run of GOOD `true` run-status samples within the look-back. Only samples at or before
 * `now` count, so the same function serves the live evaluation and replays over history.
 */
export function modeInputsFromSamples(
  samples: Record<string, { measuredAt: string; value: unknown; quality: string }[]>,
  opts: { runKey?: string | null; cmdKey?: string | null; now: string; maxAgeSeconds: number; lookbackSeconds: number },
): { runStatus: boolean | null; command: boolean | null; runningSince: string | null } {
  const nowMs = Date.parse(opts.now);
  const since = nowMs - opts.lookbackSeconds * 1000;
  const good = (key?: string | null) =>
    key
      ? (samples[key] ?? [])
          .filter((s) => s.quality === 'GOOD' && typeof s.value === 'boolean' && Date.parse(s.measuredAt) <= nowMs && Date.parse(s.measuredAt) > since)
          .sort((a, b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt))
      : [];
  const latest = (key?: string | null): boolean | null => {
    const g = good(key);
    const last = g[g.length - 1];
    if (!last || nowMs - Date.parse(last.measuredAt) > opts.maxAgeSeconds * 1000) return null;
    return last.value as boolean;
  };
  const runStatus = latest(opts.runKey);
  let runningSince: string | null = null;
  if (runStatus === true) {
    const g = good(opts.runKey);
    for (let i = g.length - 1; i >= 0 && g[i]!.value === true; i--) runningSince = g[i]!.measuredAt;
  }
  return { runStatus, command: latest(opts.cmdKey), runningSince };
}
