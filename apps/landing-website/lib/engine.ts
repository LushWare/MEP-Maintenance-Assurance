/**
 * Content for /assurance-engine: the technical architecture of the HVACtor Maintenance Assurance
 * Engine, organised by the engine diagram (four intelligence pillars, a hybrid decision layer,
 * the assurance workflow and continuous assurance) and the ten intelligence layers behind it.
 *
 * Every layer separates what is built in the repository today (packages/assurance-core and the
 * NestJS services, tested on sample data) from planned R&D. Keep "built" honest: if it is not in
 * the code and covered by tests, it belongs under "planned". No accuracy, price or performance
 * claims anywhere on this page.
 */

export type Status = 'built' | 'partly' | 'planned';

export const STATUS_LABEL: Record<Status, string> = {
  built: 'Built',
  partly: 'Partly built',
  planned: 'Planned R&D',
};

/* ------------------------------------------------------------------------------------------ */
/* The engine diagram                                                                          */
/* ------------------------------------------------------------------------------------------ */

export type BlockId = 'knowledge' | 'operational' | 'condition' | 'visual' | 'decision' | 'workflow' | 'continuous';

export type Block = { id: BlockId; title: string; text: string; layers: number[] };

export const PILLARS: Block[] = [
  { id: 'knowledge', title: 'Engineering Knowledge', text: 'Specifications, standards, manuals, requirements', layers: [1] },
  { id: 'operational', title: 'Operational Intelligence', text: 'Manufacturing, storage, occupancy, environment', layers: [2] },
  { id: 'condition', title: 'Condition Intelligence', text: 'IoT, BMS, sensors, equipment performance', layers: [3, 4] },
  { id: 'visual', title: 'Visual Intelligence', text: 'Computer vision, thermal imaging, inspection', layers: [5] },
];

export const DECISION_BLOCK: Block = {
  id: 'decision',
  title: 'Hybrid Intelligence & Decision Layer',
  text: 'Engineering rules + ML + Physics-informed AI + Knowledge graphs + Digital twins',
  layers: [6, 9],
};

export const WORKFLOW_BLOCK: Block = {
  id: 'workflow',
  title: 'Maintenance Assurance Workflow',
  text: 'Determine → Execute → Verify → Assure',
  layers: [7, 8],
};

export const CONTINUOUS_BLOCK: Block = {
  id: 'continuous',
  title: 'Continuous Engineering Assurance',
  text: 'Verified maintenance outcomes · Equipment reliability · Operational compliance · Performance assurance',
  layers: [10],
};

export const ALL_BLOCKS: Block[] = [...PILLARS, DECISION_BLOCK, WORKFLOW_BLOCK, CONTINUOUS_BLOCK];

/* ------------------------------------------------------------------------------------------ */
/* The gap and the lifecycle                                                                   */
/* ------------------------------------------------------------------------------------------ */

export const GAP: Array<{ system: string; does: string; misses: string }> = [
  { system: 'BMS / BAS', does: 'Monitors and controls equipment', misses: 'Does not know what maintenance is required, or whether it worked' },
  { system: 'CMMS / FSM', does: 'Plans work and records that it was done', misses: 'Closes a job on the technician’s word' },
  { system: 'Predictive maintenance', does: 'Predicts which asset may fail', misses: 'Stops at the prediction; never checks the fix' },
  { system: 'HVACtor', does: 'Knows the requirement, decides the work, guides it and verifies the outcome', misses: 'Built on top of the systems above, not instead of them' },
];

export const LIFECYCLE: Array<{ step: string; text: string; layers: number[] }> = [
  { step: 'Understand', text: 'The equipment, its specifications, its purpose and the spaces it serves.', layers: [1, 2] },
  { step: 'Establish requirements', text: 'What each asset and space must maintain, from approved sources.', layers: [1, 6] },
  { step: 'Monitor', text: 'Live and historical readings from sensors, BMS and controllers.', layers: [3] },
  { step: 'Analyse', text: 'Rules, statistics, ML and physics find deviations and degradation.', layers: [4, 5] },
  { step: 'Determine maintenance', text: 'Whether, what, why, when, and to what acceptance criteria.', layers: [6] },
  { step: 'Execute', text: 'The approved procedure, guided step by step, with evidence.', layers: [7] },
  { step: 'Verify', text: 'Before, after and sustained performance against the criteria.', layers: [8] },
  { step: 'Learn', text: 'Verified outcomes improve rules, baselines and models.', layers: [10] },
  { step: 'Assure', text: 'A standing answer: is the facility within its requirements?', layers: [8, 10] },
];

/* ------------------------------------------------------------------------------------------ */
/* The ten intelligence layers                                                                 */
/* ------------------------------------------------------------------------------------------ */

export type Layer = {
  n: number;
  block: BlockId;
  title: string;
  status: Status;
  objective: string;
  data: string[];
  built: string[];
  planned: string[];
  tech: string[];
  guardrail: string;
};

export const LAYERS: Layer[] = [
  {
    n: 1,
    block: 'knowledge',
    title: 'Engineering Knowledge and Asset Intelligence',
    status: 'partly',
    objective: 'A computational model of every asset and the engineering requirements it must meet, each traced to the document it came from.',
    data: ['Asset identity and hierarchy', 'Rated capacity, airflow, pressure, power', 'Component specifications', 'Datasheets and O&M manuals', 'Drawings, P&IDs, schedules', 'Commissioning reports', 'Maintenance history'],
    built: [
      'Asset register: organization, site, building, area, equipment and components, with configuration options per equipment template',
      'Limits, settings and specifications per asset, each proposed by one engineer with its source and approved by a second',
      'Engineering knowledge library and source documents, under the same four-eyes approval',
      'Questions answered only from approved passages, with every statement cited, or not answered at all',
    ],
    planned: [
      'OCR and table extraction from manuals and datasheets',
      'Language-model extraction of candidate limits and intervals, each with a confidence score and page reference, sent to engineering review',
      'An HVAC/MEP knowledge graph aligned with open building ontologies',
      'A model-level specification library shared across sites',
    ],
    tech: ['OCR', 'Document layout models', 'Retrieval-augmented generation', 'Knowledge graphs', 'Brick Schema', 'Project Haystack'],
    guardrail: 'A language model may propose a value, with its source page. It can never approve one: only a second qualified engineer can.',
  },
  {
    n: 2,
    block: 'operational',
    title: 'Operational and Environmental Intelligence',
    status: 'partly',
    objective: 'Know what each space is for and what is happening in it, so requirements and priorities follow the real use of the facility.',
    data: ['Space type and criticality', 'Products made or stored', 'Process and storage conditions', 'Occupancy and schedules', 'Production shifts and events', 'Temperature, humidity, CO₂, particulates, room pressure'],
    built: [
      'Areas with a type and an assessed criticality, linked to the equipment that serves them and to its backup',
      'Occupancy schedules and an "in use now" state for each area',
      'Context priority policy: severity and area criticality set the response priority, with safety rules no policy can override',
    ],
    planned: [
      'Integrations with production (MES), warehouse (WMS) and BMS schedules',
      'Environmental sensor zones linked to areas',
      'Anonymous people counting: counts only, never identities',
      'Requirements that depend on use, such as a pharmaceutical suite and an office served by the same type of AHU',
    ],
    tech: ['BMS schedules', 'MES and WMS APIs', 'Environmental sensors', 'Occupancy sensors', 'Zone models'],
    guardrail: 'Context changes the priority of the response. It never changes the technical severity of a fault, and a critical condition is never lowered.',
  },
  {
    n: 3,
    block: 'condition',
    title: 'IoT and Real-Time Condition Intelligence',
    status: 'partly',
    objective: 'Reliable, timestamped, quality-checked readings from equipment, using what the site already has before adding sensors.',
    data: ['Temperatures', 'Pressures and differential pressures', 'Air and water flow', 'Voltage, current and power', 'Vibration', 'Run status and alarms', 'Environmental readings'],
    built: [
      'Gateway uplink over MQTT with TLS, with one broker account per gateway, and over HTTPS',
      'Data points mapped to asset parameters, with units',
      'Quality flags on every reading: out of range, unit mismatch, non-numeric, source bad, stale',
      'Sensor health: no data, stale, communication lost, sensor fault, calibration overdue',
      'A gateway simulator for end-to-end tests',
    ],
    planned: [
      'Edge adapters for BACnet/IP, Modbus RTU/TCP and OPC UA',
      'Hardware kits A to C, described below',
      'Feature extraction at the edge, such as vibration RMS and frequency bands',
      'Drift detection by cross-checking redundant and physically related sensors',
    ],
    tech: ['MQTT', 'BACnet', 'Modbus', 'OPC UA', 'RS-485', 'LoRaWAN', 'ESP32 / STM32', 'Industrial gateways'],
    guardrail: 'A faulty sensor is reported as an instrumentation problem, not an equipment fault. Bad data makes a check "not evaluable": it never raises or clears an alarm.',
  },
  {
    n: 4,
    block: 'condition',
    title: 'Equipment Health Intelligence and Predictive Analytics',
    status: 'partly',
    objective: 'Know the real health of each asset and catch degradation early, with methods that work before any failure data exists.',
    data: ['Sensor time series', 'Operating mode and load', 'Baselines of normal running', 'Maintenance and failure history', 'Asset type, age and configuration'],
    built: [
      'Seven rule types, including trend rules (least-squares slope with a minimum sample count) and multi-parameter rules',
      'Persistence and hysteresis, so a problem is raised and cleared deliberately',
      'Approved baselines of normal running per asset, and deviation from them',
      'Replay of a rule against recorded history before it is approved',
    ],
    planned: [
      'Change-point detection and control charts on per-asset baselines',
      'Unsupervised anomaly detection per equipment class (Isolation Forest, autoencoders)',
      'Grey-box performance models: expected fan power, filter pressure drop against airflow, pump curves',
      'Survival and remaining-useful-life models, only once enough verified failure data exists',
    ],
    tech: ['Statistical process control', 'Change-point detection', 'Isolation Forest', 'Autoencoders', 'Gradient boosting', 'Grey-box models', 'Physics-informed neural networks'],
    guardrail: 'No failure predictions are claimed without validation data. Until then, models flag deviations for an engineer; they do not forecast failure dates.',
  },
  {
    n: 5,
    block: 'visual',
    title: 'Computer Vision and Visual Maintenance Intelligence',
    status: 'planned',
    objective: 'Turn the photos technicians already take into evidence: the right unit, the right component, and a visible change.',
    data: ['Before, during and after photos', 'Asset label photos', 'Thermal images', 'Engineer-labelled defects', 'Verified job outcomes'],
    built: [
      'Photo evidence required by procedure step, checked by file type and stored by SHA-256',
      'An asset-label scan step that refuses a code from another unit',
      'Before and after evidence linked to each acceptance criterion',
    ],
    planned: [
      'Component detection (filters, belts, motors, valves, panels), fine-tuned on engineer-labelled site photos',
      'Segmentation of fouling, corrosion, leaks and insulation damage',
      'Before and after state comparison for procedure verification',
      'Thermal hotspot detection on electrical panels and motors',
      'Blur, darkness and wrong-asset checks while the technician is still on site',
    ],
    tech: ['YOLO', 'RT-DETR', 'Mask R-CNN', 'Vision transformers', 'Image similarity', 'Infrared thermography', 'Vision-language models'],
    guardrail: 'A photo can show that a coil looks clean. It cannot prove the coil transfers heat again, so visual results sit alongside measurements, never instead of them.',
  },
  {
    n: 6,
    block: 'decision',
    title: 'Engineering Requirements and Maintenance Decision Intelligence',
    status: 'partly',
    objective: 'Decide whether maintenance is needed, what, why, when and how urgently, from requirements, condition and context together.',
    data: ['Approved limits and settings', 'Maintenance requirements and intervals', 'Rule results and problems found', 'Area criticality and context', 'Last assured completion'],
    built: [
      'A requirements framework: each requirement names its procedure and its post-maintenance acceptance criteria',
      'A deterministic rule engine with three-valued logic (example below)',
      'Suggested work with a priority from severity and the criticality of the areas affected',
      'Time and runtime intervals counted from the last assured completion, not the last job',
    ],
    planned: [
      'Fusion of rule results, ML anomaly scores and physics residuals into one ranked decision, with each part shown separately',
      'Risk-based scheduling across sites',
      'What-if comparison of maintenance options using the digital twin',
    ],
    tech: ['Rule engines', 'Three-valued logic', 'Risk matrices', 'Physics calculations', 'ML scores'],
    guardrail: 'Every decision shows which rule, limit, reading and context produced it. A supervisor approves before any work is sent.',
  },
  {
    n: 7,
    block: 'workflow',
    title: 'Intelligent Maintenance Execution',
    status: 'partly',
    objective: 'The right procedure, for the right unit, done the right way, with the readings needed to judge the result.',
    data: ['Approved procedures and versions', 'Asset configuration', 'Tools, parts and competency', 'Safety requirements', 'Acceptance criteria'],
    built: [
      'Procedure builder with steps, safety, tools and competency, and a preview of the technician’s form',
      'Procedures rendered for the asset’s configuration and pinned to the job by version and hash',
      'Required steps and evidence enforced on submit',
      'Offline capture with retry-safe syncing',
      'Work orders sent to and tracked in the field service system',
    ],
    planned: [
      'Language-model explanations of approved steps, in the technician’s language, without changing them',
      'Voice notes and hands-free step confirmation',
      'NFC or QR tags on every unit',
    ],
    tech: ['QR and NFC', 'Offline mobile sync', 'Retrieval-augmented generation', 'Speech recognition'],
    guardrail: 'Safety-critical procedures are written and approved by engineers. A language model may explain an approved step; it may not write one.',
  },
  {
    n: 8,
    block: 'workflow',
    title: 'Maintenance Assurance and Verification Intelligence',
    status: 'partly',
    objective: 'Independently establish that the work was done, done properly, restored the equipment, and stayed restored.',
    data: ['Before readings', 'Execution evidence', 'After readings', 'Operating point: load and speed', 'Measurement uncertainty', 'Post-work observation window'],
    built: [
      'Seven kinds of acceptance criteria: steps, evidence, open defects, within limit, improvement, baseline tolerance, telemetry stability',
      'An operating-point comparability check before any before-and-after comparison',
      'Improvement must exceed the combined measurement uncertainty and the approved minimum',
      'Conservative outcome classification, reviewed by someone who did not do the work',
      'Sealed, hash-chained assurance records',
    ],
    planned: [
      'Regression-based expected performance that normalises for load and weather',
      'Visual verification results as additional criteria',
      'Bayesian confidence for outcomes with sparse data',
      'Long-term tracking of whether performance was sustained',
    ],
    tech: ['Measurement and verification baselining', 'Statistical tests', 'Change-point detection', 'Regression models', 'Bayesian inference'],
    guardrail: 'No score overrides an acceptance criterion. The outcome comes from criteria an engineer approved; a score can only summarise them.',
  },
  {
    n: 9,
    block: 'decision',
    title: 'Digital Twin and Equipment Behaviour Modelling',
    status: 'partly',
    objective: 'Represent each asset and how it behaves, so expected performance can be calculated rather than assumed.',
    data: ['Asset and component model', 'Design and performance curves', 'Live readings', 'Weather', 'Drawings and zones'],
    built: [
      'Level 1: asset, components, configuration, documents and maintenance history',
      'Level 2, in part: live readings, operating mode and trends per asset',
    ],
    planned: [
      'Level 3: behavioural models, such as fan and pump curves, coil heat transfer, filter pressure drop against airflow',
      'Level 4: what-if analysis of maintenance options and simulated degradation',
      'Building-level simulation with EnergyPlus, OpenStudio or Modelica, as later R&D',
    ],
    tech: ['Python models', 'Modelica', 'EnergyPlus', 'OpenStudio', 'Grey-box models'],
    guardrail: 'A twin is used for decisions only after it reproduces the real unit’s measured behaviour within a stated tolerance.',
  },
  {
    n: 10,
    block: 'continuous',
    title: 'Continuous Learning and Intelligence Improvement',
    status: 'planned',
    objective: 'Improve from real operation and real outcomes, without learning from bad records.',
    data: ['Verified outcomes', 'Confirmed and ruled-out problems', 'Technician feedback', 'Failure events', 'Long-term trends'],
    built: [
      'Problems confirmed or ruled out by people, with their history',
      'Every engine run stored with a hash of its inputs and the engine version, so results can be reproduced',
      'Sealed records as a trustworthy source of outcomes',
    ],
    planned: [
      'Training sets built only from sealed, verified records; unverified or overridden outcomes are excluded or flagged',
      'Active learning: engineers label the cases models are least sure of',
      'A model registry with versioning and drift monitoring',
      'Federated learning where a customer’s data cannot leave its site',
    ],
    tech: ['MLflow', 'DVC', 'Active learning', 'Transfer learning', 'Federated learning', 'Drift detection'],
    guardrail: 'A model change is a new version, tested on held-out verified outcomes before use, like any engineering rule.',
  },
];

/* ------------------------------------------------------------------------------------------ */
/* Decision example                                                                            */
/* ------------------------------------------------------------------------------------------ */

export const DECISION_TRACE: Array<{ step: string; text: string; status: Status }> = [
  { step: 'Understand', text: 'AHU-02 supplies Packing Hall B, assessed High criticality because the process needs controlled temperature and humidity. Its design airflow and filter specification are approved values in the asset record.', status: 'built' },
  { step: 'Monitor', text: 'Final filter pressure drop rises, airflow falls and fan power rises. Every reading passes its quality checks.', status: 'built' },
  { step: 'Analyse', text: 'The filter rule is TRIGGERED at a comparable fan speed. An anomaly model and a fan-power physics model would add their own evidence, shown separately.', status: 'partly' },
  { step: 'Requirement', text: 'Airflow below the approved minimum maps to the requirement "AHU filter inspection and replacement", with its procedure and acceptance criteria.', status: 'built' },
  { step: 'Decide', text: 'Suggested work: inspect and replace the final filters. Priority High: a Warning on a High-criticality area. The justification lists each rule, limit, reading and context used.', status: 'built' },
  { step: 'Execute', text: 'A supervisor approves; a job is created in the field service system. The technician follows the pinned procedure and records pressure drop before and after at the same fan speed, with photos.', status: 'built' },
  { step: 'Verify', text: 'Pressure drop fell by more than the measurement uncertainty and the approved minimum, is below the warning limit, and stays stable through the observation window: Successful.', status: 'built' },
  { step: 'Assure', text: 'Someone who did not do the work reviews it, and the record is sealed with every value, version and approval behind it.', status: 'built' },
];

/** A real rule from content/engineering-rules/ahu.rules.json, shortened for the page. */
export const RULE_SNIPPET = `{
  "ruleKey": "AHU.FILTER_FINAL_DP_HIGH",
  "status": "DRAFT",
  "ruleType": "THRESHOLD",
  "applicability": {
    "equipmentTypes": ["AHU"],
    "operatingModes": ["running_occupied", "running_unoccupied"],
    "configuration": [{ "option": "fan_speed_control", "in": ["VFD"] }]
  },
  "inputs": [
    { "alias": "ffdp", "parameterKey": "ahu.final_filter.dp",
      "aggregation": "AVG", "windowSeconds": 900, "minSamples": 10 },
    { "alias": "freq", "parameterKey": "ahu.supply_fan.output_frequency",
      "aggregation": "MIN", "windowSeconds": 900, "minSamples": 10 }
  ],
  "condition": { "all": [
    { "compare": { "left": { "input": "freq" }, "op": "gte",
      "right": { "setting": "assessment.filter_dp.min_fan_frequency" } } },
    { "compare": { "left": { "input": "ffdp" }, "op": "gte",
      "right": { "limit": { "level": "warning_high" } } } }
  ] },
  "persistence": { "forSeconds": 1800 },
  "outcome": {
    "recommendedRequirementKeys": ["AHU.REQ.FILTER_INSPECT_REPLACE"],
    "createRecommendation": "AUTO_PROPOSE"
  }
}`;

export const DECISION_INPUTS: Array<{ name: string; role: string; status: Status }> = [
  { name: 'Deterministic engineering rules', role: 'Known requirements and operating limits', status: 'built' },
  { name: 'Contextual intelligence', role: 'Who and what depends on the asset now', status: 'built' },
  { name: 'Risk-based prioritisation', role: 'Severity and criticality set the urgency', status: 'built' },
  { name: 'ML-based detection', role: 'Anomalies and degradation that no rule describes', status: 'planned' },
  { name: 'Physics-based calculations', role: 'Expected performance and engineering constraints', status: 'planned' },
];

/* ------------------------------------------------------------------------------------------ */
/* Verification                                                                                */
/* ------------------------------------------------------------------------------------------ */

export const LADDER: Array<{ step: string; evidence: string }> = [
  { step: 'Assigned', evidence: 'A job exists in the field service system' },
  { step: 'Started', evidence: 'The technician opened the pinned procedure on site' },
  { step: 'Performed', evidence: 'Every required step was recorded' },
  { step: 'Evidence submitted', evidence: 'Photos, readings and sign-off are attached' },
  { step: 'Technically verified', evidence: 'A reviewer who did not do the work accepted it' },
  { step: 'Performance restored', evidence: 'After readings meet the acceptance criteria' },
  { step: 'Performance sustained', evidence: 'Readings stay within limits through the observation window' },
];

export const OUTCOMES: Array<{ name: string; engine: string; text: string; tone: 'ok' | 'part' | 'bad' | 'unk' }> = [
  { name: 'Verified', engine: 'SUCCESSFUL', text: 'Work completed and every primary acceptance criterion met.', tone: 'ok' },
  { name: 'Partially verified', engine: 'PARTIALLY_SUCCESSFUL', text: 'Primary criteria met; a secondary criterion failed or is unconfirmed.', tone: 'part' },
  { name: 'Failed verification', engine: 'UNSUCCESSFUL', text: 'The expected improvement or compliance was not achieved.', tone: 'bad' },
  { name: 'Inconclusive', engine: 'INCONCLUSIVE', text: 'Evidence is missing, unreliable or not comparable. An engineer resolves it in writing.', tone: 'unk' },
];

export const AGGREGATION: string[] = [
  'Any primary criterion failed: Unsuccessful.',
  'Else, any primary criterion still waiting: Pending measurement.',
  'Else, any primary criterion not measurable, or none measurable: Inconclusive.',
  'Else, any secondary criterion still waiting: Pending measurement.',
  'Else, any secondary criterion failed: Partially successful.',
  'Otherwise: Successful, with any unmeasured secondary criteria listed as caveats.',
];

export const SCORE_FACTORS = ['Procedure completion', 'Evidence completeness', 'Measurement validity', 'Engineering compliance', 'Visual verification', 'Post-maintenance performance', 'Sustained performance'];

/* ------------------------------------------------------------------------------------------ */
/* Hardware and IoT                                                                            */
/* ------------------------------------------------------------------------------------------ */

export const SENSOR_TABLE: Array<{ asset: string; essential: string; optional: string; comms: string }> = [
  { asset: 'AHU', essential: 'Filter ΔP, supply and return air temperature, fan run status, VFD frequency, fan motor current', optional: 'Airflow station, humidity, fan bearing vibration', comms: 'BMS over BACnet, or gateway over Modbus or analog inputs' },
  { asset: 'Chiller', essential: 'Chilled and condenser water temperatures, three-phase power, run status and alarms', optional: 'Refrigerant pressures (often from the chiller controller), chilled water flow', comms: 'Chiller controller over BACnet or Modbus' },
  { asset: 'Cooling tower', essential: 'Water in and out temperature, fan status and current, make-up water meter', optional: 'Conductivity for water treatment, fan gearbox vibration', comms: 'BMS, or gateway over Modbus' },
  { asset: 'Pumps', essential: 'Suction and discharge pressure, motor current or power, run status', optional: 'Bearing vibration (MEMS), clamp-on ultrasonic flow', comms: 'VFD over Modbus, or gateway' },
  { asset: 'Fans and ventilation', essential: 'Run status, motor current, static pressure', optional: 'Vibration, airflow', comms: 'BMS, or gateway' },
  { asset: 'FCUs', essential: 'Return air temperature, fan status, valve position', optional: 'Condensate leak detection', comms: 'BMS over BACnet' },
  { asset: 'Air compressors', essential: 'Discharge pressure, power, run and load hours, outlet temperature', optional: 'Dew point, ultrasonic leak survey', comms: 'Compressor controller over Modbus' },
  { asset: 'Electrical panels', essential: 'Three-phase current and power per main feeder', optional: 'Periodic thermal imaging, power quality', comms: 'Power meters over Modbus TCP' },
  { asset: 'Water distribution', essential: 'Pressure and flow at the main, leak detection in plant rooms', optional: 'Temperature on sensitive hot-water circuits', comms: 'Gateway over Modbus or LoRaWAN' },
];

export const KITS: Array<{ name: string; for: string; contents: string[]; intelligence: string }> = [
  {
    name: 'Kit A · Basic Monitoring',
    for: 'First pilots, where the BMS already has most points',
    contents: ['Gateway with Ethernet or Wi-Fi and RS-485', 'Differential pressure transmitters for filters', 'Clamp-on temperature sensors', 'Split-core current transformers', 'MQTT over TLS to HVACtor'],
    intelligence: 'Threshold, interval and trend rules; before-and-after verification for filter and coil work',
  },
  {
    name: 'Kit B · Advanced Condition Monitoring',
    for: 'Rotating equipment and energy-critical plant',
    contents: ['MEMS vibration sensors on bearings', 'Three-phase power meters', 'Pressure transmitters', 'Clamp-on ultrasonic flow meters', 'Modbus and BACnet integration'],
    intelligence: 'Vibration and energy baselines, pump and fan performance, multi-parameter rules',
  },
  {
    name: 'Kit C · Intelligent Edge',
    for: 'Critical sites, poor connectivity, local inference',
    contents: ['Industrial edge computer', 'OPC UA and PLC integration', 'Fixed thermal camera where justified', 'Cellular backup', 'Local storage for outages'],
    intelligence: 'Vibration feature extraction and anomaly scoring at the edge, local event detection when the link is down',
  },
];

export const HARDWARE_NOTES: Array<{ title: string; text: string }> = [
  { title: 'Integrate first', text: 'Most sites already measure much of this in their BMS or PLCs. A sensor is added only where a requirement cannot be checked without it.' },
  { title: 'Industrial build', text: 'Enclosures rated for plant rooms and outdoor units, electrically isolated inputs, and DIN-rail power from the panel.' },
  { title: 'Calibration on record', text: 'Each sensor is commissioned against a reference reading, verified by a second person, and flagged when calibration is overdue.' },
  { title: 'No list prices', text: 'No list prices are given: cost depends on point count, existing BMS coverage and installation effort at each site.' },
];

/* ------------------------------------------------------------------------------------------ */
/* Model catalogue                                                                             */
/* ------------------------------------------------------------------------------------------ */

export type Approach = 'Deterministic' | 'Integrate' | 'Fine-tune' | 'Build';

export const MODELS: Array<{ model: string; problem: string; inputs: string; approach: Approach; runs: string; status: Status }> = [
  { model: 'Requirement compliance', problem: 'Is the asset inside its approved limits?', inputs: 'Readings, approved limits and settings', approach: 'Deterministic', runs: 'Cloud', status: 'built' },
  { model: 'Filter loading', problem: 'Is the filter loaded, at a comparable airflow?', inputs: 'Filter ΔP, fan speed, airflow', approach: 'Deterministic', runs: 'Cloud', status: 'built' },
  { model: 'Sensor fault and data quality', problem: 'Is it the equipment or the sensor?', inputs: 'Reading flags, freshness, related sensors', approach: 'Deterministic', runs: 'Cloud and edge', status: 'partly' },
  { model: 'Maintenance verification', problem: 'Did the work restore the required condition?', inputs: 'Before and after readings, evidence, criteria', approach: 'Deterministic', runs: 'Cloud', status: 'built' },
  { model: 'Operational context', problem: 'Who depends on this asset right now?', inputs: 'Areas, criticality, schedules, counts', approach: 'Deterministic', runs: 'Cloud', status: 'partly' },
  { model: 'Equipment anomaly detection', problem: 'Behaviour no rule describes', inputs: 'Multivariate time series, operating mode', approach: 'Integrate', runs: 'Cloud', status: 'planned' },
  { model: 'Vibration anomaly', problem: 'Bearing and imbalance faults', inputs: 'Vibration RMS and frequency bands', approach: 'Build', runs: 'Edge', status: 'planned' },
  { model: 'Energy performance deviation', problem: 'More power than expected for the load', inputs: 'Power, load, weather, schedule', approach: 'Build', runs: 'Cloud', status: 'planned' },
  { model: 'Efficiency (COP / EER)', problem: 'Is cooling delivered efficiently?', inputs: 'Water temperatures, flow, power', approach: 'Deterministic', runs: 'Cloud', status: 'planned' },
  { model: 'Document specification extraction', problem: 'Turn manuals into candidate requirements', inputs: 'PDF manuals and datasheets', approach: 'Integrate', runs: 'Cloud', status: 'planned' },
  { model: 'Component recognition', problem: 'Right unit, right component in the photo', inputs: 'Technician photos', approach: 'Fine-tune', runs: 'Cloud or device', status: 'planned' },
  { model: 'Visual defect detection', problem: 'Fouling, corrosion, leaks, damage', inputs: 'Photos, thermal images', approach: 'Fine-tune', runs: 'Cloud', status: 'planned' },
  { model: 'Failure probability', problem: 'Which asset is most at risk', inputs: 'Features, history, verified failures', approach: 'Build', runs: 'Cloud', status: 'planned' },
  { model: 'Remaining useful life', problem: 'How long until intervention', inputs: 'Degradation trends, verified failures', approach: 'Build', runs: 'Cloud', status: 'planned' },
  { model: 'Maintenance action recognition', problem: 'Was a step physically performed?', inputs: 'Short video clips', approach: 'Build', runs: 'Cloud', status: 'planned' },
];

export const APPROACH_TEXT: Record<Approach, string> = {
  Deterministic: 'Engineering calculation or rule. Not ML.',
  Integrate: 'Open-source or existing method, configured for HVAC.',
  'Fine-tune': 'A pretrained model adapted on labelled site data.',
  Build: 'Original HVACtor model and dataset.',
};

/* ------------------------------------------------------------------------------------------ */
/* Digital twin, data architecture, R&D, roadmap, validation                                   */
/* ------------------------------------------------------------------------------------------ */

export const TWIN_LEVELS: Array<{ level: string; name: string; text: string; status: Status }> = [
  { level: '1', name: 'Digital asset', text: 'Specifications, components, documents and maintenance history.', status: 'built' },
  { level: '2', name: 'Operational twin', text: 'Live readings, operating status and trends.', status: 'partly' },
  { level: '3', name: 'Behavioural twin', text: 'Performance curves, heat transfer and flow models fitted to the unit.', status: 'planned' },
  { level: '4', name: 'Intelligent twin', text: 'Simulated degradation and what-if analysis of maintenance options.', status: 'planned' },
];

export const DATA_ARCH: Array<{ stage: string; items: Array<{ name: string; use: string; status: Status }> }> = [
  {
    stage: 'Ingest',
    items: [
      { name: 'MQTT over TLS and HTTPS', use: 'Readings from site gateways', status: 'built' },
      { name: 'Field service API', use: 'Jobs, statuses and technicians', status: 'built' },
      { name: 'Mobile app uploads', use: 'Answers, readings, photos, offline batches', status: 'built' },
      { name: 'BACnet, Modbus, OPC UA', use: 'Existing BMS, PLCs and meters, via the edge gateway', status: 'planned' },
    ],
  },
  {
    stage: 'Process',
    items: [
      { name: 'Transactional outbox and event queue', use: 'Events written in the same transaction as the change they describe', status: 'built' },
      { name: 'Rule evaluation per reading', use: 'Detection as data arrives', status: 'built' },
      { name: 'Feature pipelines', use: 'Windows, aggregates and features for ML', status: 'planned' },
    ],
  },
  {
    stage: 'Store',
    items: [
      { name: 'PostgreSQL', use: 'Assets, requirements, rules, records, with one owner service per table', status: 'built' },
      { name: 'Partitioned time-series tables', use: 'Sensor readings', status: 'built' },
      { name: 'Object storage', use: 'Evidence and documents (on local disk in development)', status: 'planned' },
      { name: 'Vector index', use: 'Passage retrieval for engineering documents', status: 'planned' },
      { name: 'Graph model', use: 'Asset, system and space relationships', status: 'planned' },
    ],
  },
  {
    stage: 'Learn',
    items: [
      { name: 'Python ML stack', use: 'scikit-learn, PyTorch, XGBoost, OpenCV', status: 'planned' },
      { name: 'Experiment and data versioning', use: 'MLflow and DVC', status: 'planned' },
      { name: 'Portable inference', use: 'ONNX models for cloud and edge', status: 'planned' },
    ],
  },
];

export const RND: Array<{ title: string; foundation: string; gap: string; hvactor: string; data: string }> = [
  {
    title: 'Automated maintenance acceptance verification',
    foundation: 'Measurement-and-verification baselining, statistical testing, computer vision.',
    gap: 'Proving that one job restored performance while load, weather and occupancy keep changing.',
    hvactor: 'Comparability-checked before-and-after evaluation with measurement uncertainty, combined with visual evidence, into an engineer-auditable verdict.',
    data: 'Paired before and after jobs with verified outcomes.',
  },
  {
    title: 'Engineering-constrained degradation models',
    foundation: 'Grey-box models and physics-informed neural networks.',
    gap: 'Very few labelled failures, and every site is different.',
    hvactor: 'Degradation models bounded by the asset’s approved specifications and by physics, so they stay plausible with little data.',
    data: 'Sensor histories, approved specifications, confirmed faults.',
  },
  {
    title: 'Context-aware maintenance requirements',
    foundation: 'Building ontologies and rule engines.',
    gap: 'Linking what a facility makes, stores or hosts to what its HVAC must maintain.',
    hvactor: 'Requirements derived from approved sources and the use of each space, changing the work and its urgency.',
    data: 'Area use, process conditions, approved requirements, outcomes.',
  },
  {
    title: 'Equipment fault versus sensor fault',
    foundation: 'Sensor validation and analytical redundancy.',
    gap: 'Telling a drifting sensor from a degrading machine automatically.',
    hvactor: 'Physics consistency checks across related sensors, so drift is caught before it triggers or hides a maintenance decision.',
    data: 'Commissioning references, calibration records, multi-sensor histories.',
  },
];

export const ROADMAP: Array<{ stage: string; title: string; state: string; built: string[]; next: string[]; needs: string }> = [
  {
    stage: 'Stage 1',
    title: 'Intelligent engineering foundation',
    state: 'Largely built',
    built: ['Asset intelligence and structured requirements', 'Two-engineer approval with source traceability', 'Rule-based detection and maintenance triggers', 'IoT uplink and data quality', 'Live and historical condition monitoring'],
    next: ['Engineering document extraction', 'BMS protocol adapters'],
    needs: 'HVAC engineers, backend and data engineers. Validated on sample data; next on pilot equipment.',
  },
  {
    stage: 'Stage 2',
    title: 'First AI and assurance capabilities',
    state: 'In progress',
    built: ['Before-and-after comparison with uncertainty', 'Verification and outcome classification', 'Sensor data-quality intelligence'],
    next: ['Equipment-specific anomaly detection', 'AI-assisted explanation of approved instructions'],
    needs: 'ML engineers and months of pilot data per asset class.',
  },
  {
    stage: 'Stage 3',
    title: 'Advanced deep-tech intelligence',
    state: 'Planned',
    built: [],
    next: ['Predictive maintenance models', 'Visual defect detection and visual verification', 'Physics-informed performance models', 'Operational context integrations'],
    needs: 'Computer vision and modelling specialists, labelled photos and verified outcomes from pilots.',
  },
  {
    stage: 'Stage 4',
    title: 'Behavioural twins and continuous learning',
    state: 'Research',
    built: [],
    next: ['Behavioural digital twins', 'Cross-equipment learning', 'Remaining useful life', 'Continuous learning from verified outcomes'],
    needs: 'Research partnerships and long-term multi-site datasets.',
  },
];

export const VALIDATION: Array<{ scenario: string; signals: string; decision: string; verification: string; tested: string }> = [
  { scenario: 'Normal operation', signals: 'All readings within approved limits', decision: 'No alert, no work', verification: 'Rules report not triggered', tested: 'Engine unit tests' },
  { scenario: 'Gradual degradation', signals: 'Vibration rising slowly, inside the absolute limit', decision: 'Trend and baseline deviation raise a problem', verification: 'Deviation clears after the work', tested: 'Scenario 8' },
  { scenario: 'Filter clogging', signals: 'Filter ΔP rising at comparable fan speed', decision: 'Filter inspection and replacement', verification: 'ΔP reduction beyond uncertainty', tested: 'Scenarios 1 and 6' },
  { scenario: 'Increased vibration', signals: 'Vibration and bearing temperature rise together', decision: 'One combined bearing problem, high priority', verification: 'Bearing inspection with evidence', tested: 'Scenario 7' },
  { scenario: 'Abnormal temperature', signals: 'Supply air deviates while the valve is saturated', decision: 'Capacity problem in occupied hours', verification: 'Supply air back within limit', tested: 'Rule written; pilot test' },
  { scenario: 'Abnormal energy use', signals: 'Fan current outside the expected range', decision: 'Fan and drive inspection', verification: 'Current back within range', tested: 'Rule written; pilot test' },
  { scenario: 'Sensor disconnection', signals: 'No data, or communication lost', decision: 'Instrumentation alert, not equipment work', verification: 'Readings resume and pass checks', tested: 'Scenarios 9 and 18' },
  { scenario: 'Sensor drift', signals: 'Slow offset against related sensors', decision: 'Calibration check', verification: 'Reading matches a reference', tested: 'Planned: cross-sensor checks' },
  { scenario: 'Incorrect execution', signals: 'A measurement fails a criterion', decision: 'Rework, keeping every record', verification: 'Criterion passes on rework', tested: 'Scenario 4' },
  { scenario: 'Done, but not restored', signals: 'ΔP barely changes after the work', decision: 'Outcome Unsuccessful, not assured', verification: 'Engineer review', tested: 'Scenarios 10 and 14' },
  { scenario: 'Readings not comparable', signals: 'Before and after taken differently', decision: 'Outcome Inconclusive', verification: 'Engineer resolves in writing', tested: 'Scenario 15' },
  { scenario: 'Successful recovery', signals: 'ΔP falls and stays down', decision: 'Outcome Successful, record sealed', verification: 'Observation window passes', tested: 'Scenario 12' },
];

export const METRICS = ['Precision', 'Recall', 'F1-score', 'False positive rate', 'False negative rate', 'Detection latency', 'Prediction error', 'Calibration', 'Verification agreement with engineers'];

export const TESTING: Array<{ figure: string; label: string; text: string }> = [
  { figure: '400+', label: 'Engine unit tests', text: 'Rules, status changes, criteria, outcome classification and sealing, as pure functions.' },
  { figure: '21', label: 'End-to-end scenarios', text: 'Full cycles through the running services, from a reading to a sealed record.' },
  { figure: '580+', label: 'Database checks', text: 'Every migration replayed: constraints, triggers, immutability and limits.' },
];

export const REFERENCES: Array<{ ref: string; why: string }> = [
  { ref: 'ANSI/ASHRAE Standard 135, BACnet: A Data Communication Protocol for Building Automation and Control Networks', why: 'BMS integration' },
  { ref: 'Modbus Organization, Modbus Application Protocol Specification', why: 'Field device integration' },
  { ref: 'IEC 62541, OPC Unified Architecture', why: 'PLC and industrial integration' },
  { ref: 'OASIS, MQTT Version 5.0', why: 'Gateway uplink' },
  { ref: 'Brick Schema (brickschema.org) and Project Haystack (project-haystack.org)', why: 'Building data ontologies' },
  { ref: 'ASHRAE Guideline 36, High-Performance Sequences of Operation for HVAC Systems', why: 'Fault detection conventions for air handlers' },
  { ref: 'ASHRAE Guideline 14, Measurement of Energy, Demand, and Water Savings', why: 'Before-and-after baselining' },
  { ref: 'JCGM 100:2008, Guide to the Expression of Uncertainty in Measurement (GUM)', why: 'Combined measurement uncertainty' },
  { ref: 'ISO 17359, Condition monitoring and diagnostics of machines: General guidelines', why: 'Condition monitoring programme' },
  { ref: 'ISO 13374, Condition monitoring and diagnostics of machines: Data processing, communication and presentation', why: 'Monitoring data architecture' },
  { ref: 'ISO 20816, Mechanical vibration: Measurement and evaluation of machine vibration', why: 'Vibration evaluation' },
  { ref: 'ISO 14224, Collection and exchange of reliability and maintenance data for equipment', why: 'Failure and maintenance datasets' },
  { ref: 'F. T. Liu, K. M. Ting, Z.-H. Zhou, “Isolation Forest”, IEEE ICDM, 2008', why: 'Unsupervised anomaly detection' },
  { ref: 'M. Raissi, P. Perdikaris, G. E. Karniadakis, “Physics-informed neural networks”, Journal of Computational Physics, 2019', why: 'Physics-informed models' },
  { ref: 'P. Lewis et al., “Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks”, NeurIPS, 2020', why: 'Document retrieval with citations' },
  { ref: 'U.S. DOE EnergyPlus and the Modelica Association, Modelica Language Specification', why: 'Building and equipment simulation' },
];

/* ------------------------------------------------------------------------------------------ */
/* Sub-pages: the overview at /assurance-engine links to one page per part of the engine        */
/* ------------------------------------------------------------------------------------------ */

export type EnginePageSlug =
  | 'intelligence'
  | 'hardware'
  | 'decision'
  | 'verification'
  | 'models'
  | 'data-architecture'
  | 'research-roadmap'
  | 'validation';

export type EnginePage = {
  slug: EnginePageSlug;
  title: string;
  /** One line for the overview's buttons. */
  summary: string;
  /** Hero lead on the page itself. */
  lead: string;
  /** What the page covers, shown as chips on the overview and the page hero. */
  covers: string[];
  /** Layers described on this page, if any. */
  layers: number[];
};

export const ENGINE_PAGES: EnginePage[] = [
  {
    slug: 'intelligence',
    title: 'Intelligence Layers',
    summary: 'Engineering knowledge, operational, condition and visual intelligence: layers 1 to 5.',
    lead: 'The four pillars the engine draws on: what each asset and space must maintain, how the facility operates, what the equipment is actually doing, and what an inspection can see.',
    covers: ['Engineering Knowledge', 'Operational Intelligence', 'Condition Intelligence', 'Visual Intelligence'],
    layers: [1, 2, 3, 4, 5],
  },
  {
    slug: 'hardware',
    title: 'Sensors & Hardware Kits',
    summary: 'Which sensing each asset type needs, how it connects, and three planned hardware kits.',
    lead: 'Not every asset needs every sensor. This page lists the essential and optional points per asset type, how they usually connect, and the planned kits a site can start from.',
    covers: ['Sensor architecture', 'Kits A, B and C', 'Connection notes'],
    layers: [],
  },
  {
    slug: 'decision',
    title: 'Hybrid Decision Layer',
    summary: 'How rules, statistics, learned models and physics combine into one explained decision.',
    lead: 'The decision layer turns evidence into a maintenance decision an engineer can inspect: which inputs were used, which rule fired, and why. The digital twin grows alongside it.',
    covers: ['Five decision inputs', 'A decision, step by step', 'What a rule looks like', 'Digital twin levels'],
    layers: [6, 9],
  },
  {
    slug: 'verification',
    title: 'Assurance Workflow',
    summary: 'Determine, execute, verify and assure: from a work order to a sealed, verified record.',
    lead: 'A completed job is not proof that the job worked. The workflow tracks each claim separately, decides the outcome from approved criteria, seals the record, and keeps learning.',
    covers: ['From assigned to sustained', 'Four outcomes', 'The assurance score', 'Sealed records', 'Continuous assurance'],
    layers: [7, 8, 10],
  },
  {
    slug: 'models',
    title: 'Model Catalogue',
    summary: 'Every model named by the problem it solves, and whether we integrate, fine-tune or build it.',
    lead: 'Many maintenance problems need an engineering calculation, not machine learning. Each entry names the problem, its inputs, the approach and its status.',
    covers: ['Deterministic, integrate, fine-tune or build', 'Inputs and runtime', 'Status per model'],
    layers: [],
  },
  {
    slug: 'data-architecture',
    title: 'Data Architecture',
    summary: 'From the plant room to a verified record: collection, transport, services and storage.',
    lead: 'How readings travel from sensors and controllers to the services that own them, and how every change is recorded alongside the event that describes it.',
    covers: ['Field and edge', 'Transport', 'Services', 'Records and storage'],
    layers: [],
  },
  {
    slug: 'research-roadmap',
    title: 'R&D and Roadmap',
    summary: 'Four open research problems, and the four stages from a working foundation to research.',
    lead: 'What is genuinely unsolved, what HVACtor develops to address it, the data each problem needs, and the order in which the work is planned.',
    covers: ['Four research problems', 'Four development stages'],
    layers: [],
  },
  {
    slug: 'validation',
    title: 'Validation & References',
    summary: 'The pilot scenarios, how each is tested today, and the standards the engine builds on.',
    lead: 'The engine is judged against engineering acceptance, not only model metrics. This page maps each pilot scenario to its expected decision and verification, and lists the foundations it builds on.',
    covers: ['Pilot scenarios', 'Model metrics', 'Automated testing', 'References'],
    layers: [],
  },
];

export const enginePage = (slug: string) => ENGINE_PAGES.find((p) => p.slug === slug);
export const engineHref = (slug: EnginePageSlug, hash?: string) => `/assurance-engine/${slug}${hash ? `#${hash}` : ''}`;

/** The page that describes a given layer. */
export const layerHref = (n: number) => {
  const page = ENGINE_PAGES.find((p) => p.layers.includes(n));
  return page ? engineHref(page.slug, `layer-${n}`) : '/assurance-engine';
};

/** Where each diagram block on the overview leads. */
export const BLOCK_HREF: Record<BlockId, string> = {
  knowledge: engineHref('intelligence', 'knowledge'),
  operational: engineHref('intelligence', 'operational'),
  condition: engineHref('intelligence', 'condition'),
  visual: engineHref('intelligence', 'visual'),
  decision: engineHref('decision', 'decision'),
  workflow: engineHref('verification', 'workflow'),
  continuous: engineHref('verification', 'continuous'),
};
