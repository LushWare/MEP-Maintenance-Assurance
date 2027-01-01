/**
 * The product features page (/features). Each feature shows a screenshot of the portal,
 * taken from the development system with illustrative sample data (public/screenshots).
 */
import type { AssuranceSlug } from './pages';

export type Feature = {
  id: string;
  title: string;
  text: string;
  abilities: string[];
  shot: { src: string; alt: string };
  /** The assurance function this feature serves, linked from the card. */
  fn?: AssuranceSlug;
};

export type FeatureGroup = {
  id: string;
  eyebrow: string;
  title: string;
  lead: string;
  features: Feature[];
};

const shot = (name: string, alt: string) => ({ src: `/screenshots/${name}.webp`, alt });

export const FEATURE_GROUPS: FeatureGroup[] = [
  {
    id: 'see',
    eyebrow: 'See Every Site',
    title: 'One view of every site, every asset, every day.',
    lead: 'Start each morning with what needs attention, across all your sites, without opening four systems.',
    features: [
      {
        id: 'dashboard',
        title: 'Daily dashboard',
        text: 'The first screen answers one question: what needs attention today? Alerts, problems found, suggested work and maintenance progress, all on one page.',
        abilities: [
          'Alerts, problems and suggested work counted for each organization',
          'A short list of what needs your attention first',
          'Maintenance progress, from waiting to signed off',
          'Work only counts as having worked once its result is checked',
        ],
        shot: shot('dashboard', 'The dashboard showing alerts, problems found, suggested work and maintenance progress'),
      },
      {
        id: 'organizations',
        title: 'Organizations and sites',
        text: 'Group the sites of one operator together, such as a hospital group or a chain of stores, and switch between them from the header.',
        abilities: [
          'One organization per operator, with its own sites',
          'Switch organization from the header in one click',
          'Every page shows only the organization you chose',
          'Move a site between organizations when ownership changes',
        ],
        shot: shot('organizations', 'Four sample organizations, each with three sites'),
      },
      {
        id: 'facility',
        title: 'Sites and equipment',
        text: 'Each site lists its equipment with its importance, its open alerts and whether it is being watched, along with the buildings and areas it serves.',
        abilities: [
          'Equipment cards with importance and open alerts',
          'Buildings and areas, with what each area is used for',
          'Shortcuts to the site’s alerts, problems and suggested work',
          'Site profile: operating hours and criticality',
        ],
        shot: shot('facility', 'A hospital site with six pieces of equipment and two areas'),
      },
      {
        id: 'asset',
        title: 'Equipment health checks',
        text: 'Open any unit to see every check that runs on it, what each one found and why. A check that is missing a reading says so, instead of staying silent.',
        abilities: [
          'Every check on the unit, with its latest result',
          'Plain-language reasons: all fine, found a problem, or could not check',
          '"See what’s missing" when a reading or an approved value is absent',
          'Setup, history and normal readings for each unit',
        ],
        shot: shot('asset', 'An air handler showing the checks that ran on it and their results'),
        fn: 'reliability-intelligence',
      },
    ],
  },
  {
    id: 'context',
    eyebrow: 'Know What Matters',
    title: 'The same fault, judged by what is at stake.',
    lead: 'HVACtor knows which spaces each unit serves and who depends on them, so priority follows the risk, not the order alerts arrive in.',
    features: [
      {
        id: 'asset-context',
        title: 'Where each unit is used',
        text: 'Each unit is linked to the areas it serves, how it serves them and what backs it up. The page shows who depends on it right now.',
        abilities: [
          'Areas each unit looks after, and how (for example main supply)',
          'Backup equipment for each area',
          'Whether the area is in use right now',
          'What priority a problem here would get',
        ],
        shot: shot('asset-context', 'An operating theatre air handler and the areas that depend on it'),
        fn: 'context-awareness',
      },
      {
        id: 'context-policy',
        title: 'Context priority policy',
        text: 'Decide how urgently problems are handled depending on where they are. The equipment’s technical severity never changes; only the priority of the response does.',
        abilities: [
          'A table of priority by severity and area criticality',
          'Optional rules for missing backup or empty areas',
          'Safety rules that no policy can override',
          'Changes are proposed and approved, never edited in place',
        ],
        shot: shot('context-policy', 'The context priority table and the rules that always apply'),
        fn: 'context-awareness',
      },
    ],
  },
  {
    id: 'detect',
    eyebrow: 'Catch Problems Early',
    title: 'From a reading to a decision, with the evidence attached.',
    lead: 'Readings and equipment events become alerts, alerts become problems found, and each problem comes with suggested work for a supervisor to decide on.',
    features: [
      {
        id: 'alerts',
        title: 'Alerts',
        text: 'Everything that needs someone to look at it, sorted by urgency. Each alert shows the equipment, its priority, who is on it and what has been done.',
        abilities: [
          'Counts of urgent, warning and information alerts',
          'Filters by stage, topic and owner',
          'Mark as seen with a note, so the team knows it is handled',
          'Notifications when a condition clears or comes back',
        ],
        shot: shot('alerts', 'The alerts list with urgency counts and notifications'),
        fn: 'reliability-intelligence',
      },
      {
        id: 'anomaly',
        title: 'Problems found',
        text: 'A problem found explains what was detected, on which unit, how sure the system is and what to do next. Possible causes stay guesses until someone inspects.',
        abilities: [
          'What was found, in plain words and in technical detail',
          'The readings behind it, and when it was last seen',
          'A suggested next step from an approved procedure',
          '"Is it real?" to confirm or rule out a problem',
        ],
        shot: shot('anomaly', 'A pump fault found, with its readings and suggested next step'),
        fn: 'reliability-intelligence',
      },
      {
        id: 'recommendation',
        title: 'Suggested work',
        text: 'Each problem leads to suggested work that a maintenance supervisor approves, turns down, or sends for inspection first. Nothing is sent to the field without a decision.',
        abilities: [
          'Approve, turn down, inspect first or change priority',
          'Who decides, and on what evidence',
          'Approved work opens a work order automatically',
          'A full history of every decision',
        ],
        shot: shot('recommendation', 'Suggested work waiting for a supervisor’s decision'),
        fn: 'reliability-intelligence',
      },
    ],
  },
  {
    id: 'work',
    eyebrow: 'Run the Work',
    title: 'Work orders that carry the proof with them.',
    lead: 'Approved work goes to your field service system. HVACtor follows the job and guides the technician through the approved procedure on site.',
    features: [
      {
        id: 'work-order',
        title: 'Work orders, linked to field service',
        text: 'Each work order is sent to the field service system and followed from scheduled to verified. It carries the procedure, its acceptance criteria and its assurance record.',
        abilities: [
          'Progress from sent to scheduled, on site, completed and verified',
          'Live status from the field service system',
          'The approved procedure, pinned to the job',
          'Links to the problem, the suggestion and the record',
        ],
        shot: shot('work-order', 'A work order with its field service progress and assurance record'),
        fn: 'compliance-assurance',
      },
      {
        id: 'inspection',
        title: 'Guided inspection',
        text: 'The technician follows the procedure step by step. Required steps and evidence cannot be skipped, and work recorded offline is sent when the connection returns.',
        abilities: [
          'Required steps, optional steps and safety steps',
          'Photos and readings captured against each step',
          'Findings raised on site, with severity',
          'Works offline and syncs later',
        ],
        shot: shot('record-inspection', 'A guided inspection with all required steps completed'),
        fn: 'quality-verification',
      },
    ],
  },
  {
    id: 'prove',
    eyebrow: 'Prove It Worked',
    title: 'Done is not the same as worked. HVACtor checks both.',
    lead: 'Every job gets an assurance record: was the work done, was it done properly, and did the equipment reach the intended condition?',
    features: [
      {
        id: 'outcome',
        title: 'Before and after',
        text: 'Readings before the work are compared with readings after it, against the approved limits. People can approve, ask for more measurements or override with a reason; the automated result is always kept.',
        abilities: [
          'Before, after and approved limit on one line for each criterion',
          'A pass or fail for each criterion, with the reason',
          'Review rules set by criticality',
          'Overrides need a written justification',
        ],
        shot: shot('record-outcome', 'Before and after readings for each acceptance criterion'),
        fn: 'quality-verification',
      },
      {
        id: 'record',
        title: 'Assurance records',
        text: 'One record per job, with four answers: was it executed, was it verified, did it reach the intended outcome, and is it assured? Each answer links to its evidence.',
        abilities: [
          'Execution, verification, outcome and assurance on one page',
          'Each criterion with its result and the reason',
          'The inspection and evidence behind every verdict',
          'Sealed with a fingerprint once final',
        ],
        shot: shot('record', 'An assured record with all four stages passed'),
        fn: 'compliance-assurance',
      },
      {
        id: 'report',
        title: 'Verification reports',
        text: 'Issue a verification report for any record, ready for an auditor or a client. Once issued, the exact file is stored and its fingerprint is written to the record history.',
        abilities: [
          'Print or save as PDF',
          'Asset, procedure, requirement and inspection in one report',
          'Issued reports cannot be changed',
          'Every issue is written to the record history',
        ],
        shot: shot('record-report', 'A maintenance verification report ready to issue'),
        fn: 'compliance-assurance',
      },
      {
        id: 'assurance',
        title: 'Assurance overview',
        text: 'How effective maintenance has been, by site and equipment type. Figures are counts of final records with their sample size, never predictions.',
        abilities: [
          'Open, pending, inconclusive and finalized records',
          'Exceptions by category, and which ones block',
          'Filters by site, equipment type and date',
          'What needs attention, in one list',
        ],
        shot: shot('assurance', 'The assurance overview with record counts and exceptions'),
        fn: 'compliance-assurance',
      },
    ],
  },
  {
    id: 'engineering',
    eyebrow: 'Keep Engineers in Charge',
    title: 'Every limit has a source and a second engineer’s approval.',
    lead: 'HVACtor never invents engineering values. Limits, rules and procedures come from your documents and are approved before the system uses them.',
    features: [
      {
        id: 'approvals',
        title: 'Engineering approvals',
        text: 'An engineer proposes a value with the document it comes from. A second engineer checks it against the source and approves or rejects it with a reason.',
        abilities: [
          'Nothing is used until it is approved',
          'Nobody approves their own proposal',
          'Every value names its source document',
          'A change is a new version, never an edit',
        ],
        shot: shot('approvals', 'Engineering approvals with the rules that always apply'),
        fn: 'compliance-assurance',
      },
      {
        id: 'procedures',
        title: 'Approved procedures',
        text: 'Maintenance procedures with their steps, safety requirements, tools and competency. Each version is fingerprinted, and a job keeps the version it started with.',
        abilities: [
          'Steps, safety, tools and competency in one place',
          'Preview the technician’s form before publishing',
          'Compare versions side by side',
          'See which records and inspections used each version',
        ],
        shot: shot('procedure', 'An approved AHU filter procedure with safety requirements and governance'),
        fn: 'compliance-assurance',
      },
      {
        id: 'knowledge',
        title: 'Engineering knowledge',
        text: 'A library of equipment knowledge, backed by approved source documents. Ask in plain words: answers come only from approved items, and each statement links to its passage.',
        abilities: [
          'Library of equipment, components and failure modes',
          'Source documents, searchable in context',
          'Answers only from approved knowledge, with citations',
          'No answer when nothing approved covers the question',
        ],
        shot: shot('knowledge-ask', 'Asking a question of the approved engineering knowledge'),
      },
    ],
  },
];
