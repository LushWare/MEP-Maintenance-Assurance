/**
 * Content for the detail pages: one page per assurance function (/assurance/[slug]) and one per
 * deep technology (/technology/[slug]). The home page cards link here.
 *
 * Tone rules, same as the rest of the site: plain words, short sentences, and no performance
 * claims. Only the service software is in pilot; everything else is described as planned.
 */

export type Img = { src: string; w: number; h: number; alt: string };
export type Step = { title: string; text: string };
export type Moment = { when: string; text: string };

export type AssuranceSlug =
  | 'context-awareness'
  | 'compliance-assurance'
  | 'quality-verification'
  | 'reliability-intelligence';

export type TechnologySlug = 'service-software' | 'machine-vision' | 'iot-sensors' | 'deep-neural-systems' | 'digital-twin';

export type AssurancePage = {
  slug: AssuranceSlug;
  title: string;
  /** The one question this function answers for the facility manager. */
  question: string;
  /** Card text on the home page. */
  summary: string;
  headline: string;
  lead: string;
  img: Img;
  today: { title: string; points: string[] };
  steps: Step[];
  inputs: string[];
  outputs: string[];
  example: { title: string; moments: Moment[] };
  /** The technologies that do the work, with what each one adds here. */
  poweredBy: Array<{ slug: TechnologySlug; role: string }>;
};

export type TechnologyPage = {
  slug: TechnologySlug;
  title: string;
  /** Card text on the home page. */
  does: string;
  hard: string;
  status?: string;
  headline: string;
  lead: string;
  img: Img;
  how: Step[];
  /** What this technology adds to each assurance function. */
  contributes: Array<{ slug: AssuranceSlug; text: string }>;
  challenges: Step[];
  data: string[];
  /** Where the technology stands today, in plain words. */
  stage: string;
};

export const ASSURANCE: AssurancePage[] = [
  {
    slug: 'context-awareness',
    title: 'Context Awareness',
    question: 'What is this equipment for, right now?',
    summary: 'Knows what each space needs right now, from an operating room on surgery day to a vaccine cold store.',
    headline: 'The same fault means different things in different rooms.',
    lead: 'A warm office is a complaint. A warm operating room on surgery day is a cancelled operation. HVACtor links every piece of equipment to the spaces it serves and to what happens in them, so each alarm, job and check is judged by what is at stake.',
    img: { src: '/illustrations/cold-room.png', w: 415, h: 415, alt: 'A cold store with a temperature display' },
    today: {
      title: 'Today, every work order looks the same.',
      points: [
        'Maintenance systems list assets by tag number, not by what they keep running.',
        'A filter change in a storeroom and one in an isolation ward sit side by side in the same queue.',
        'Schedules, occupancy and critical events live in other systems that the maintenance team never sees.',
        'So urgent work is found by memory and phone calls, and it depends on who is on shift.',
      ],
    },
    steps: [
      {
        title: 'Map each asset to the spaces it serves',
        text: 'An air handler is linked to the rooms it supplies, a chiller to the loops it cools. One unit can serve a corridor and an operating suite, and HVACtor keeps both links.',
      },
      {
        title: 'Describe what each space needs',
        text: 'Each space gets a type and a criticality: operating room, cleanroom, cold store, server room, public hall. The required conditions come from the rules the site already follows, written and signed off by its engineers.',
      },
      {
        title: 'Follow what is happening now',
        text: 'Surgery lists, production runs, deliveries and events change what matters this week. HVACtor reads those schedules, so the same asset can be routine on Sunday and critical on Monday.',
      },
      {
        title: 'Pass the context to every other check',
        text: 'Compliance, verification and reliability all use it. A missed check on a critical space is raised first, and a job on it needs stronger proof before it is accepted.',
      },
    ],
    inputs: ['Asset register', 'Floor plans and zones', 'Space types and criticality', 'Occupancy and event schedules', 'Site rules and standards'],
    outputs: ['Context for each asset', 'Priority by what is at stake', 'Readiness for each critical space', 'A reason shown with every alert'],
    example: {
      title: 'A hospital, the week before a surgery list',
      moments: [
        { when: 'Monday', text: 'Theatre 3 has a full surgery list on Friday. Its air handler moves to the top of the list.' },
        { when: 'Tuesday', text: 'A filter check on that unit is due. It is booked first, ahead of routine work.' },
        { when: 'Thursday', text: 'The theatre shows as ready: work done, proof checked, conditions normal.' },
      ],
    },
    poweredBy: [
      { slug: 'service-software', role: 'Brings the asset register, locations and work history.' },
      { slug: 'iot-sensors', role: 'Shows the conditions in each space as they are now.' },
      { slug: 'digital-twin', role: 'Models which spaces each asset really serves.' },
    ],
  },
  {
    slug: 'compliance-assurance',
    title: 'Compliance Assurance',
    question: 'Was everything that was due actually done?',
    summary: 'Checks that every legal and contractual maintenance duty was met, on time, with evidence on file.',
    headline: 'When the inspector asks, the proof is already there.',
    lead: 'Laws, standards, manufacturer manuals and service contracts all say what must be done, and how often. HVACtor turns each duty into a check, follows it through to the work that was done, and keeps the evidence together, ready for an audit.',
    img: { src: '/illustrations/checklist.png', w: 416, h: 416, alt: 'A maintenance checklist with ticks' },
    today: {
      title: 'Today, compliance is a folder of tick boxes.',
      points: [
        'Duties come from many places: national law, EU rules, standards, manuals and contracts.',
        'A record that says "done" rarely shows what was measured, by whom, or whether it met the limit.',
        'Evidence is scattered across contractor reports, emails and paper logbooks.',
        'Gaps are found when an inspector or an incident finds them.',
      ],
    },
    steps: [
      {
        title: 'Collect the duties from their sources',
        text: 'Each duty is traced to the document it comes from: a section of a law, a clause in a contract, a page in a manual. Nothing is a rule unless it has a source.',
      },
      {
        title: 'Have engineers approve each rule',
        text: 'A qualified engineer writes each duty as a rule and a second one approves it. HVACtor never invents limits; it applies the ones the site has signed off.',
      },
      {
        title: 'Match the duty to the work done',
        text: 'Every due date is matched with the job that met it, and with the readings, photos and checklists that prove it. Late, missing and partial work is flagged straight away.',
      },
      {
        title: 'Keep a sealed record',
        text: 'Once a job is verified, its evidence is sealed into an assurance record that cannot be changed later. An audit becomes a search, not a hunt.',
      },
    ],
    inputs: ['Laws and standards', 'Manufacturer manuals', 'Service contracts', 'Work orders and checklists', 'Readings, photos and signatures'],
    outputs: ['Duties due and done, per asset', 'Overdue and missing work', 'Sealed evidence for each job', 'Audit-ready reports'],
    example: {
      title: 'A pharmaceutical cold store, before an inspection',
      moments: [
        { when: 'Six weeks out', text: 'Two calibration checks are found overdue on the same room. They are booked.' },
        { when: 'Two weeks out', text: 'Both checks are done. The readings and certificates are attached to each record.' },
        { when: 'Inspection day', text: 'The inspector asks for a year of records. The report is printed in a minute.' },
      ],
    },
    poweredBy: [
      { slug: 'service-software', role: 'Records what was done, when and by whom.' },
      { slug: 'machine-vision', role: 'Checks the photos prove the work, not just the visit.' },
      { slug: 'iot-sensors', role: 'Adds the readings that show a limit was met.' },
    ],
  },
  {
    slug: 'quality-verification',
    title: 'Quality Verification',
    question: 'Did the work really fix it?',
    summary: 'Shows the work really restored performance, using photos and before/after readings.',
    headline: 'A tick box says the job was done. Proof says it worked.',
    lead: 'A technician can visit, sign and leave while the coil is still dirty. HVACtor checks each job twice: once from the photos taken on site, and once from how the equipment runs afterwards. Work that does not pass is sent back before anyone depends on it.',
    img: { src: '/illustrations/coil-vision-scan.png', w: 546, h: 411, alt: 'A cooling coil photo with the dirty area marked' },
    today: {
      title: 'Today, "done" is whatever the work order says.',
      points: [
        'Records are closed on the technician’s word, often with no photo at all.',
        'Nobody compares how the unit ran before the job with how it runs after.',
        'Poor work stays hidden until the next failure, and then nobody can prove who was at fault.',
        'Good contractors and poor ones look the same on paper.',
      ],
    },
    steps: [
      {
        title: 'Set the baseline before the job',
        text: 'Before work starts, HVACtor records how the unit is running: air and water temperatures, pressures, power, run hours. That is what the job is measured against.',
      },
      {
        title: 'Check the photos from the site',
        text: 'Before and after photos are checked for the things that matter: residual dirt, damaged fins, missing parts, the wrong unit. A photo of a clean coil has to show a clean coil.',
      },
      {
        title: 'Watch the readings after the job',
        text: 'Over a set window after the work, the same readings are compared with the baseline. A cleaned coil should move more heat; a new filter should drop less pressure.',
      },
      {
        title: 'Give one verdict, with the reasons',
        text: 'The job is accepted, sent back, or passed to an engineer to decide. Every verdict shows the photos and readings behind it, and a person always makes the final call.',
      },
    ],
    inputs: ['Before and after photos', 'Inspection checklists', 'Sensor readings over time', 'Work order details', 'The site’s acceptance rules'],
    outputs: ['Accepted or rejected work', 'Evidence for each verdict', 'Rework sent back to the contractor', 'Quality by contractor and site'],
    example: {
      title: 'A coil clean that was not finished',
      moments: [
        { when: '09:00', text: 'The technician uploads after photos and closes the job.' },
        { when: '09:05', text: 'The photos still show dirt on one corner of the coil. The job is held.' },
        { when: '14:00', text: 'The coil is cleaned again. Readings over the next hours confirm it works.' },
      ],
    },
    poweredBy: [
      { slug: 'machine-vision', role: 'Finds dirt, damage and missed work in the photos.' },
      { slug: 'iot-sensors', role: 'Compares the readings before and after the job.' },
      { slug: 'service-software', role: 'Captures the photos and checklists on site.' },
    ],
  },
  {
    slug: 'reliability-intelligence',
    title: 'Reliability Intelligence',
    question: 'Which asset is about to let us down?',
    summary: 'Confirms each asset is healthy and warns which one is drifting towards failure.',
    headline: 'Find the drift before it becomes a breakdown.',
    lead: 'Equipment rarely fails without warning. Bearings run hotter, coils move less heat, pumps draw more power. HVACtor learns how each asset normally behaves, spots the slow drift away from it, and turns what it finds into suggested work.',
    img: { src: '/illustrations/condenser-chart.png', w: 429, h: 429, alt: 'A condenser with a performance chart' },
    today: {
      title: 'Today, maintenance runs on the calendar or on breakdowns.',
      points: [
        'Fixed schedules service healthy units and miss failing ones.',
        'The building system alarms only when a hard limit is crossed, which is often too late.',
        'Early signs are in the data, but nobody has time to watch hundreds of trends.',
        'After a failure, there is no record of how long the warning signs were there.',
      ],
    },
    steps: [
      {
        title: 'Learn what normal looks like',
        text: 'For each asset, HVACtor builds a picture of normal running across seasons, loads and schedules, so a hot day is not mistaken for a fault.',
      },
      {
        title: 'Spot the drift',
        text: 'Readings are checked against that picture all the time. A slow change, a new pattern or a sudden event becomes an alert, with the readings that caused it.',
      },
      {
        title: 'Name the likely problem',
        text: 'Alerts are grouped into problems found: a fouled coil, a worn bearing, a stuck damper. Each problem is linked to the procedure an engineer has approved for it.',
      },
      {
        title: 'Suggest the work, then check it helped',
        text: 'The suggested work goes to the team as a work order. When it is done, the same models confirm the asset is back to normal, closing the loop.',
      },
    ],
    inputs: ['Sensor time series', 'Building system alarms', 'Run hours and events', 'Maintenance and failure history', 'Asset type and age'],
    outputs: ['Health for each asset', 'Early warnings with reasons', 'Problems found and suggested work', 'Assets back to normal, confirmed'],
    example: {
      title: 'A chilled water pump in a food plant',
      moments: [
        { when: 'Week 1', text: 'The pump starts drawing slightly more power at the same flow. An alert is raised.' },
        { when: 'Week 2', text: 'The pattern points to a worn bearing. A bearing inspection is suggested and approved.' },
        { when: 'Week 3', text: 'The bearing is replaced in a planned stop, not during a production run.' },
      ],
    },
    poweredBy: [
      { slug: 'iot-sensors', role: 'Supplies the readings every model learns from.' },
      { slug: 'deep-neural-systems', role: 'Learns normal behaviour and spots the drift.' },
      { slug: 'digital-twin', role: 'Tests the suggested fix before it is done.' },
    ],
  },
];

export const TECHNOLOGY: TechnologyPage[] = [
  {
    slug: 'service-software',
    title: 'Service Software',
    does: 'Work orders, photos and schedules, captured in the field.',
    hard: 'The data backbone every other model learns from.',
    status: 'In Pilot',
    headline: 'Every proof starts with a good record from the field.',
    lead: 'Our field service software runs the day for technicians and supervisors: jobs, schedules, checklists, photos and signatures. It is the source of truth for what was done, and the data every other part of HVACtor learns from.',
    img: { src: '/illustrations/checklist.png', w: 416, h: 416, alt: 'A digital checklist on a tablet' },
    how: [
      { title: 'Plan and send the job', text: 'Supervisors schedule work and send it to the right technician, with the asset, the location and the procedure to follow.' },
      { title: 'Guide the work on site', text: 'The technician follows a checklist on a phone or tablet, takes the required readings and photos, and cannot skip a required step.' },
      { title: 'Capture the evidence', text: 'Photos, readings, parts used, times and signatures are stored with the job, tied to the exact asset.' },
      { title: 'Feed the assurance engine', text: 'Each job event flows to HVACtor as it happens: scheduled, on the way, on site, completed. Assurance starts the moment work does.' },
    ],
    contributes: [
      { slug: 'context-awareness', text: 'Supplies the asset register, locations and the spaces each asset serves.' },
      { slug: 'compliance-assurance', text: 'Records what was done, when, by whom and against which procedure.' },
      { slug: 'quality-verification', text: 'Makes sure the photos and readings needed for a verdict are taken on site.' },
      { slug: 'reliability-intelligence', text: 'Builds the maintenance and failure history the models learn from.' },
    ],
    challenges: [
      { title: 'Technicians are busy', text: 'Every extra tap costs time on site. Evidence capture has to be quicker than skipping it.' },
      { title: 'Sites have poor signal', text: 'Plant rooms and basements are often offline. Work must be recorded offline and synced later without loss.' },
      { title: 'Customers already have systems', text: 'Many sites run their own maintenance software. HVACtor must also read jobs from those systems, not only from ours.' },
    ],
    data: ['Work orders', 'Schedules', 'Checklists', 'Photos', 'Readings', 'Signatures'],
    stage: 'In pilot with field teams today. It is the first part of HVACtor in real use.',
  },
  {
    slug: 'machine-vision',
    title: 'Machine Vision',
    does: 'Finds dirt, damage and missed work in technician photos.',
    hard: 'Fouling looks different on every coil, fin spacing and lighting condition.',
    headline: 'A photo shows what a tick box hides.',
    lead: 'Technicians already take photos. Machine vision reads them: is the coil really clean, are the fins damaged, is this even the right unit? It turns a picture into evidence that the work was done properly.',
    img: { src: '/illustrations/coil-vision-scan-large.png', w: 983, h: 740, alt: 'A coil photo with the dirty area found by the software' },
    how: [
      { title: 'Check the photo is usable', text: 'Blurred, dark or partial photos are caught at once, while the technician is still on site and can take another.' },
      { title: 'Confirm the right asset', text: 'The photo is matched to the asset on the job, using its tag, its type and earlier photos of the same unit.' },
      { title: 'Find what is wrong', text: 'Residual dirt, bent fins, corrosion, leaks and missing parts are marked on the photo itself.' },
      { title: 'Compare before and after', text: 'The before and after photos are compared, so the change made by the job can be seen, not just assumed.' },
    ],
    contributes: [
      { slug: 'context-awareness', text: 'Adds the condition seen on site to what is known about each space.' },
      { slug: 'compliance-assurance', text: 'Shows the visit produced real work, not just a signature.' },
      { slug: 'quality-verification', text: 'Gives the first verdict on each job, from the photos, minutes after it closes.' },
      { slug: 'reliability-intelligence', text: 'Tracks visible wear and fouling over time, photo by photo.' },
    ],
    challenges: [
      { title: 'Every coil looks different', text: 'Fin spacing, coatings, angles and plant-room lighting change how dirt looks. Models must work on units they have never seen.' },
      { title: 'Few labelled examples', text: 'There are no large public photo sets of HVAC fouling. The training photos must come from real pilot sites, labelled by engineers.' },
      { title: 'A wrong "clean" is costly', text: 'Passing a dirty coil is worse than holding a clean one. When the model is unsure, a person decides.' },
    ],
    data: ['Before photos', 'After photos', 'Asset tags', 'Engineer labels', 'Job outcomes'],
    stage: 'Planned. The models need labelled photos from real sites, which our pilots are designed to collect. No accuracy is claimed yet.',
  },
  {
    slug: 'iot-sensors',
    title: 'IoT Sensors',
    does: 'Compare temperatures, pressures and power before and after the work.',
    hard: 'Noisy field data from mixed vendors, protocols and calibrations.',
    headline: 'Readings show how the equipment really runs.',
    lead: 'Temperatures, pressures, flows and power tell the true story of a machine. HVACtor reads them from the building system and from added sensors, cleans them, and ties every reading to the right asset, so a job can be judged by its effect.',
    img: { src: '/illustrations/condenser-chart.png', w: 429, h: 429, alt: 'A condenser with a live readings chart' },
    how: [
      { title: 'Connect to what is there', text: 'Most sites already have a building management system. HVACtor reads its points, and adds small sensors only where readings are missing.' },
      { title: 'Clean and label each reading', text: 'Units, timestamps and names differ by vendor. Every reading is converted, checked for gaps and spikes, and linked to one asset.' },
      { title: 'Record the before and after', text: 'Around each job, readings are kept as a baseline and a follow-up window, so the effect of the work can be measured.' },
      { title: 'Stream it to the models', text: 'Clean readings flow continuously to the checks that watch for drift and the models that learn normal behaviour.' },
    ],
    contributes: [
      { slug: 'context-awareness', text: 'Shows the live conditions in each space, such as temperature and humidity.' },
      { slug: 'compliance-assurance', text: 'Provides the readings that prove a limit or a setpoint was met.' },
      { slug: 'quality-verification', text: 'Measures the change a job made, against the baseline before it.' },
      { slug: 'reliability-intelligence', text: 'Supplies the time series that every health model learns from.' },
    ],
    challenges: [
      { title: 'Mixed vendors and protocols', text: 'BACnet, Modbus, MQTT and vendor clouds all describe the same thing differently. Each has to be mapped to one model of the asset.' },
      { title: 'Noisy, drifting sensors', text: 'Sensors go out of calibration, drop out or are moved. The data must be checked before it is trusted.' },
      { title: 'Context changes the reading', text: 'A higher temperature can mean a fault, or simply a hot day and a full building. Readings must be read with their context.' },
    ],
    data: ['Air and water temperatures', 'Pressures', 'Flows', 'Power and energy', 'Run states and alarms'],
    stage: 'In development. Reading from building systems and sensors is being built and tested with sample sites.',
  },
  {
    slug: 'deep-neural-systems',
    title: 'Deep Neural Systems',
    does: 'Learn each asset’s normal behaviour and warn before a failure.',
    hard: 'Failures are rare, so models must learn from very few examples.',
    headline: 'Models that know each machine’s normal.',
    lead: 'Every chiller, pump and air handler has its own way of running. Neural models learn that pattern from its own history, across seasons and loads, and notice when it starts to change. That is how a drift is seen weeks before a breakdown.',
    img: { src: '/illustrations/risk-map.png', w: 450, h: 450, alt: 'A map of assets marked by risk' },
    how: [
      { title: 'Learn normal for each asset', text: 'Models are trained on how each unit runs when it is healthy, so the baseline fits that unit and not an average one.' },
      { title: 'Score how far it has drifted', text: 'New readings are compared with what the model expects. A growing gap is a sign that something is changing.' },
      { title: 'Explain the warning', text: 'Each warning names the readings that moved and how far, so an engineer can see why it was raised.' },
      { title: 'Learn from every outcome', text: 'When a job confirms or rules out a problem, that outcome is fed back, so the models get better on each site.' },
    ],
    contributes: [
      { slug: 'context-awareness', text: 'Weighs each warning by how critical the spaces it affects are.' },
      { slug: 'compliance-assurance', text: 'Flags assets that may need more than the minimum schedule.' },
      { slug: 'quality-verification', text: 'Confirms a unit returned to its own normal after the work.' },
      { slug: 'reliability-intelligence', text: 'Is the core of early warning: drift, risk and likely problems.' },
    ],
    challenges: [
      { title: 'Failures are rare', text: 'A well-run site has few failures to learn from. Models must work from normal data and a handful of real faults.' },
      { title: 'False alarms erode trust', text: 'A team that gets too many warnings stops reading them. Every warning has to be worth the time it takes.' },
      { title: 'Engineers must stay in charge', text: 'A model can suggest, but it cannot approve. Every rule and every action still goes through a qualified person.' },
    ],
    data: ['Sensor time series', 'Asset type and age', 'Maintenance history', 'Confirmed faults', 'Job outcomes'],
    stage: 'Planned. Training needs months of readings and real failure records from pilot sites. No prediction accuracy is claimed yet.',
  },
  {
    slug: 'digital-twin',
    title: 'Digital Twin',
    does: 'Tests changes and maintenance choices safely, before they touch the real plant.',
    hard: 'Airflow, heat transfer and refrigerant behaviour, fitted to each site.',
    headline: 'Try the change on a model, not on the hospital.',
    lead: 'A digital twin is a working model of a site’s cooling and air systems. It shows which spaces each asset serves, how a fault would spread, and what a repair or setting change would do, before anyone touches the real plant.',
    img: { src: '/illustrations/facility-cutaway.png', w: 1379, h: 1037, alt: 'A cutaway drawing of a building and its systems' },
    how: [
      { title: 'Model the site', text: 'Assets, ducts, pipes and spaces are linked into one model, from drawings, the asset register and the building system.' },
      { title: 'Fit it to real readings', text: 'The model is tuned until it behaves like the real plant, using the readings HVACtor already collects.' },
      { title: 'Ask "what if"', text: 'What if this chiller stops during surgery? What if we delay this clean by a month? The twin gives an answer before the real plant does.' },
      { title: 'Plan the safest option', text: 'Maintenance windows, setting changes and repairs can be compared, so the one with the least risk is chosen.' },
    ],
    contributes: [
      { slug: 'context-awareness', text: 'Shows exactly which spaces depend on each asset, and how much.' },
      { slug: 'compliance-assurance', text: 'Tests whether a change would still meet the required conditions.' },
      { slug: 'quality-verification', text: 'Predicts what a good repair should achieve, so the result can be compared.' },
      { slug: 'reliability-intelligence', text: 'Tests suggested work and shows the risk of leaving it undone.' },
    ],
    challenges: [
      { title: 'Physics is hard', text: 'Airflow, heat transfer and refrigerant cycles are complex, and every building is different.' },
      { title: 'Drawings are out of date', text: 'Most sites have changed since they were built. The twin must be corrected from real readings, not only from plans.' },
      { title: 'It must stay simple to use', text: 'A facility manager needs an answer, not a simulation. The twin has to hide its own complexity.' },
    ],
    data: ['Drawings and zones', 'Asset register', 'Design data', 'Sensor readings', 'Weather'],
    stage: 'Planned for a later phase, once sensor data and asset links from pilot sites are in place.',
  },
];

export function assurancePage(slug: string) {
  return ASSURANCE.find((p) => p.slug === slug);
}

export function technologyPage(slug: string) {
  return TECHNOLOGY.find((p) => p.slug === slug);
}

export const assuranceHref = (slug: AssuranceSlug) => `/assurance/${slug}`;
export const technologyHref = (slug: TechnologySlug) => `/technology/${slug}`;
