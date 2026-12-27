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

export type ModeResult = { mode: string; reason: string };

export function determineOperatingMode(equipmentType: string, i: OperatingModeInput): ModeResult {
  if (i.maintenanceOverride) return { mode: 'maintenance', reason: 'open inspection or hand override' };
  if (i.runStatus !== true) return { mode: 'off', reason: i.runStatus === null ? 'run status unknown (treated as off: rules suppressed)' : 'not proven running' };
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
