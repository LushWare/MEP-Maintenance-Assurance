// TEST FIXTURES FOR THE SCENARIO SCRIPTS. These numbers are NOT engineering values and are not
// guidance for any equipment. They exist only so the scenarios can run the full workflow in a
// LOCAL tenant: the platform content stays DRAFT and illustrative (ADR-019) and never carries
// limits, so a demonstration needs values that two engineers "approve" in the local tenant.
// Every value is entered through the API with this label as its rationale and is approved by a
// second engineer, exactly as real values would be. Never copy them into content or a real tenant.

export const FIXTURE_LABEL = 'SCENARIO TEST VALUE: local test data, not engineering guidance.';

const LIMITS = {
  // AHU (AHU.CHW.DRAW_THROUGH.SINGLE_FAN)
  'ahu.final_filter.dp': { unit: 'Pa', values: { warning_high: 250 } },
  'ahu.prefilter.dp': { unit: 'Pa', values: { warning_high: 150 } },
  'ahu.supply_fan.motor_current': { unit: 'A', values: { design: 12, expected_min: 5, expected_max: 20 } },
  'ahu.supply_fan.vibration.fan_bearing': { unit: 'mm/s', values: { warning_high: 4.5 } },
  'ahu.supply_fan.vibration.motor': { unit: 'mm/s', values: { warning_high: 4.5 } },
  'ahu.supply_fan.bearing_temperature': { unit: 'degC', values: { warning_high: 70 } },
  // Chilled-water pump (CHW_PUMP.END_SUCTION.FRAME_MOUNTED)
  'chwp.vibration.pump_bearing': { unit: 'mm/s', values: { warning_high: 4.5 } },
  'chwp.vibration.motor_de': { unit: 'mm/s', values: { warning_high: 4.5 } },
  'chwp.bearing_temperature.pump': { unit: 'degC', values: { warning_high: 70 } },
  'chwp.motor.current': { unit: 'A', values: { expected_max: 30 } },
};

const SETTINGS = {
  'assessment.filter_dp.min_fan_frequency': { value: 20, unit: 'Hz' },
  'assessment.operating_point.frequency_tolerance': { value: 2, unit: 'Hz' },
  'assessment.vibration.frequency_tolerance': { value: 2, unit: 'Hz' },
  'maintenance.filter_inspection.interval_days': { value: 90, unit: 'd' },
  'verification.filter_dp.min_reduction_percent': { value: 20, unit: '%' },
  'verification.fan_current.baseline_tolerance_percent': { value: 15, unit: '%' },
  'verification.vibration.min_reduction_percent': { value: 20, unit: '%' },
  // Short, so the observation window of a scenario record closes while the run is still going.
  'verification.post_telemetry_window_seconds': { value: 60, unit: 's' },
  // Phase 4 (live telemetry): short, so a unit counts as running seconds after its run status turns true.
  'assessment.start_up_settle_seconds': { value: 10, unit: 's' },
  // Phase 4: the scenario compresses a week of deterioration into a minute, so this "per hour" value is large.
  'assessment.vibration.max_trend_per_hour': { value: 6, unit: 'mm/s/h' },
};

const SPECS = {
  final_filter_recommended_final_dp: { value: 300, unit: 'Pa' },
  prefilter_recommended_final_dp: { value: 200, unit: 'Pa' },
  final_filter_classification: { value: 'TEST-FINAL-FILTER-CLASS' },
  prefilter_classification: { value: 'TEST-PREFILTER-CLASS' },
  belt_tension_specification: { value: 'TEST: see scenario test source' },
  pulley_alignment_tolerance: { value: 'TEST: see scenario test source' },
  fan_bearing_lubricant: { value: 'TEST-LUBRICANT' },
  fan_bearing_relubrication_quantity: { value: 'TEST: see scenario test source' },
  vfd_dc_bus_discharge_time: { value: 5, unit: 'min' },
  pump_bearing_lubricant: { value: 'TEST-LUBRICANT' },
  pump_bearing_lubrication_quantity: { value: 'TEST: see scenario test source' },
  post_relubrication_run_in_period: { value: 'TEST: see scenario test source' },
  coupling_alignment_tolerance: { value: 'TEST: see scenario test source' },
  seal_permitted_leakage: { value: 'TEST: see scenario test source' },
};

/** Default readings the technician enters when a scenario does not give one: inside the fixtures above. */
const READINGS = {
  'ahu.supply_fan.output_frequency': { value: 45 },
  'ahu.prefilter.dp': { value: 90 },
  'ahu.final_filter.dp': { value: 140 },
  'ahu.supply_fan.motor_current': { value: 12 },
  'ahu.supply_fan.vibration.fan_bearing': { value: 2 },
  'ahu.supply_fan.vibration.motor': { value: 2 },
  'ahu.supply_fan.bearing_temperature': { value: 40 },
  'chwp.output_frequency': { value: 48 },
  'chwp.motor.current': { value: 20 },
  'chwp.vibration.pump_bearing': { value: 2 },
  'chwp.vibration.motor_de': { value: 2 },
  'chwp.bearing_temperature.pump': { value: 45 },
};

const TABLES = { limit: LIMITS, setting: SETTINGS, spec: SPECS, reading: READINGS };

export function fixtureFor(kind, key) {
  const f = TABLES[kind][key];
  if (!f) throw new Error(`No scenario test fixture for ${kind} ${key}: add one to scripts/scenarios/fixtures.mjs`);
  return f;
}
