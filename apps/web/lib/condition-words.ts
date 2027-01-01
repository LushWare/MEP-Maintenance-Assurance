/**
 * Plain words for the values the monitoring and assurance services return, so pages say
 * "Sensor problem" rather than "SENSOR_FAULT". Unknown values fall back to lower-case words.
 */

const fallback = (v: string) => v.replaceAll('_', ' ').toLowerCase();
const pick = (map: Record<string, string>) => (v: string | null | undefined) => (v ? map[v] ?? fallback(v) : '');

export const categoryWords = pick({
  TEMPERATURE: 'Temperature', HUMIDITY: 'Humidity', PRESSURE: 'Pressure', DIFFERENTIAL_PRESSURE: 'Pressure difference', VIBRATION: 'Vibration',
  ELECTRICAL: 'Electrical', FLOW: 'Flow', PERFORMANCE_DEGRADATION: 'Performance dropping', OPERATING_BEHAVIOUR: 'Unusual running',
  MAINTENANCE_DUE: 'Maintenance due', EQUIPMENT_EVENT: 'Equipment event', SENSOR_FAULT: 'Sensor problem', COMMUNICATION_FAULT: 'Connection lost',
  DATA_QUALITY: 'Unreliable readings', UNKNOWN_CONDITION: 'Unknown condition',
});

export const detectionWords = pick({
  THRESHOLD: 'over a limit', TREND: 'changing too fast', BASELINE: 'unusual for this equipment', MULTI_PARAMETER: 'several readings together',
  STATISTICAL: 'statistically unusual', CONDITION: 'condition check', MAINTENANCE_SCHEDULE: 'time-based', EVENT: 'after equipment events', SENSOR_HEALTH: 'sensor check',
});

/** Alert kinds. */
export const alertKindWords = pick({ EQUIPMENT: 'Equipment', TREND: 'Trend', SENSOR: 'Sensor', COMMUNICATION: 'Connection', MAINTENANCE_DUE: 'Maintenance due' });

/** Alert stages. */
export const stageWords = pick({ NEW: 'New', ACKNOWLEDGED: 'Seen', ASSIGNED: 'Assigned', ESCALATED: 'Escalated', RESOLVED: 'Resolved', CLOSED: 'Closed' });

/** Alert statuses (filters). */
export const alertStatusWords = pick({ OPEN: 'Not yet seen', ACKNOWLEDGED: 'Seen', RESOLVED: 'Resolved', CLOSED: 'Closed', all: 'All' });

/** Anomaly statuses. */
export const anomalyStatusWords = pick({
  ACTIVE: 'Happening now', ACKNOWLEDGED: 'Seen', CLEARED: 'Cleared by itself', RESOLVED_BY_MAINTENANCE: 'Fixed by maintenance', DISMISSED: 'Dismissed',
});

export const reviewWords = pick({ UNREVIEWED: 'Not reviewed', CONFIRMED: 'Confirmed real', INCONCLUSIVE: 'Not sure', FALSE_POSITIVE: 'False alarm' });

export const confidenceWords = pick({ HIGH: 'Strong evidence', MEDIUM: 'Some evidence', LOW: 'Weak evidence' });

/** Recommendation outcomes: what the engine suggests doing. */
export const outcomeWords = pick({
  CONTINUE_MONITORING: 'Keep watching', MANUAL_INSPECTION: 'Inspect it', PLANNED_MAINTENANCE: 'Plan maintenance', URGENT_MAINTENANCE: 'Maintain urgently',
  ENGINEERING_REVIEW: 'Engineer to review', CRITICAL_ESCALATION: 'Escalate now',
});

export const recStatusWords = pick({ OPEN: 'Waiting for a decision', PROPOSED: 'Waiting for a decision', INSPECTION_REQUESTED: 'Waiting for an inspection', APPROVED: 'Approved', REJECTED: 'Turned down', SUPERSEDED: 'Replaced by a newer one', EXPIRED: 'Expired', ALL: 'All' });

export const priorityWords = pick({ EMERGENCY: 'Emergency', HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low', ROUTINE: 'Routine', CRITICAL: 'Critical' });

export const roleWords = pick({
  TECHNICIAN: 'Technicians', MAINTENANCE_SUPERVISOR: 'Maintenance supervisors', HVAC_ENGINEER: 'HVAC engineers', FACILITY_MANAGER: 'Facility managers', SYSTEM_ADMIN: 'System admins',
  ENGINEER: 'Engineers', SUPERVISOR: 'Supervisors', MANAGER: 'Managers',
});

export const occupancyWords = pick({ OCCUPIED: 'In use', UNOCCUPIED: 'Empty', SETBACK: 'Reduced use', UNKNOWN: 'Unknown' });

export const scheduleSourceWords = pick({ AREA: "the area's own", PARENT_AREA: "the parent area's", BUILDING: "the building's", FACILITY: "the facility's", NONE: 'no' });

export const operatingStateWords = pick({ RUNNING: 'Running', STOPPED: 'Stopped', STARTING: 'Starting up', STOPPING: 'Shutting down', STANDBY: 'On standby', MAINTENANCE: 'Under maintenance', UNKNOWN: 'State unknown' });

/** The overall condition of a piece of equipment. */
export const conditionWords: Record<string, { label: string; text: string }> = {
  NORMAL: { label: 'Looking good', text: 'Every check that can run is within its approved limits.' },
  GOOD: { label: 'Looking good', text: 'Every check that can run is within its approved limits.' },
  WARNING: { label: 'Needs attention', text: 'Something is outside its normal range.' },
  CRITICAL: { label: 'Needs urgent attention', text: 'Something is well outside its approved limits.' },
  WATCH: { label: 'Worth watching', text: 'A minor issue has been noticed.' },
  NOT_EVALUABLE: { label: 'Not checked yet', text: 'There are no approved limits or readings to check against yet.' },
  UNKNOWN: { label: 'Can’t tell yet', text: 'Some checks can’t run yet: limits not approved, no recent readings, or a sensor problem.' },
};

export const eventWords = pick({
  EQUIPMENT_FAULT: 'Equipment fault', ABNORMAL_SHUTDOWN: 'Unexpected shutdown', COMPONENT_REPLACED: 'Part replaced', COMMISSIONED: 'Commissioned',
  RECOMMISSIONED: 'Recommissioned', MAJOR_REPAIR: 'Major repair',
});

export const sensorHealthWords = pick({
  OK: 'Working', INACTIVE: 'Switched off', CALIBRATION_OVERDUE: 'Calibration overdue', STALE: 'No recent readings', FLATLINE: 'Stuck on one value',
  OUT_OF_RANGE: 'Reading out of range', NOISY: 'Jumpy readings', BAD_QUALITY: 'Poor quality readings', COMMUNICATION_LOST: 'Connection lost', NO_DATA: 'No readings', SENSOR_FAULT: 'Sensor fault', DATA_QUALITY: 'Unreliable readings',
});

export const limitStatusWords = pick({
  APPROVED: 'Limits approved', UNCONFIGURED: 'No limits yet', PENDING: 'Waiting for approval', PROPOSED: 'Waiting for approval', IN_REVIEW: 'Waiting for approval',
  NOT_REQUIRED: 'No limits needed', DRAFT: 'Draft',
});

export const qualityWords = pick({ GOOD: 'Good', UNCERTAIN: 'Uncertain', BAD: 'Bad' });

export const criticalityWords = pick({ LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', CRITICAL: 'Critical' });
