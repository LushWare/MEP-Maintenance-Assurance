import Image from 'next/image';
import { Container, Footnote, Heading, Section, cx, delay } from '../ui';
import { FridayStory } from '../friday-story';

const SYSTEMS = [
  { short: 'BMS', long: 'Building Management System', does: 'Runs the equipment' },
  { short: 'CMMS', long: 'Maintenance Management System', does: 'Plans the work' },
  { short: 'FSM', long: 'Field Service Management', does: 'Sends the technician' },
  { short: 'EAM', long: 'Enterprise Asset Management', does: 'Tracks the assets' },
];

const CAPABILITIES = [
  {
    title: 'Context Awareness',
    text: 'Knows what each space needs right now, from an operating room on surgery day to a vaccine cold store.',
    img: '/illustrations/cold-room.png',
    w: 415,
    h: 415,
  },
  {
    title: 'Compliance Assurance',
    text: 'Checks that every legal and contractual maintenance duty was met, on time, with evidence on file.',
    img: '/illustrations/checklist.png',
    w: 416,
    h: 416,
  },
  {
    title: 'Quality Verification',
    text: 'Shows the work really restored performance, using photos and before/after readings.',
    img: '/illustrations/coil-vision-scan.png',
    w: 546,
    h: 411,
  },
  {
    title: 'Reliability Intelligence',
    text: 'Confirms each asset is healthy and warns which one is drifting towards failure.',
    img: '/illustrations/condenser-chart.png',
    w: 429,
    h: 429,
  },
];

export function Solution() {
  return (
    <Section id="solution">
      <Container>
        <Heading
          eyebrow="The Solution"
          title={
            <>
              Every system sees only one part. <span className="text-ocean">HVACtor checks that it all worked.</span>
            </>
          }
          lead="Anna already has software. Each system knows its own part, and none of them told her the coil was dirty. HVACtor is an independent assurance layer on top: it reads what those systems already know and proves the outcome."
        />

        <div data-reveal className="mt-14">
          <div className="relative flex flex-col items-start justify-between gap-4 overflow-hidden rounded-3xl bg-navy-900 px-7 py-8 text-white sm:flex-row sm:items-center sm:px-10">
            <div className="blueprint absolute inset-0 opacity-70" aria-hidden />
            <div className="relative flex items-center gap-4">
              <Image src="/brand/hvactor-logo-light.png" alt="" width={56} height={56} />
              <span className="text-3xl font-extrabold tracking-tight">HVACtor</span>
            </div>
            <p className="relative text-xl font-extrabold text-sky-400 sm:text-3xl">Assures It All Worked Properly</p>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {SYSTEMS.map((s) => (
              <div key={s.short} className="flex flex-col items-center">
                <span className="flow-line h-12 w-0.5" aria-hidden />
                <div className="w-full rounded-2xl bg-mist p-5 text-center ring-1 ring-line">
                  <p className="text-3xl font-extrabold text-navy-900">{s.short}</p>
                  <p className="mt-1 text-xs text-slate">{s.long}</p>
                  <p className="mt-3 font-semibold text-navy-900">{s.does}</p>
                </div>
              </div>
            ))}
          </div>
          <p className="mt-8 text-center text-lg font-semibold text-navy-900">
            Nothing is replaced. We connect to what is already there.
          </p>
        </div>

        <div className="mt-28">
          <Heading
            eyebrow="Four Assurance Functions"
            title="HVACtor proves your facility is ready."
            lead="Each function answers one of Anna's four questions."
          />
          <div className="mt-12 grid gap-4 md:grid-cols-2">
            {CAPABILITIES.map((c, i) => (
              <article
                key={c.title}
                data-reveal
                style={delay(i * 80)}
                className={cx(
                  'flex items-center gap-6 rounded-3xl p-6 ring-1 transition hover:-translate-y-1 hover:shadow-xl sm:p-8',
                  i === 0 ? 'bg-sky-50 ring-sky-400' : 'bg-mist ring-line',
                )}
              >
                <Image src={c.img} alt="" width={c.w} height={c.h} className="h-28 w-32 shrink-0 object-contain sm:h-36 sm:w-44" />
                <div>
                  <h3 className="text-xl font-extrabold text-navy-900 sm:text-2xl">{c.title}</h3>
                  <p className="mt-2 leading-relaxed text-slate">{c.text}</p>
                </div>
              </article>
            ))}
          </div>
          <Footnote className="mt-4">
            Product plan. Our field service software is in pilot. The assurance functions are in development.
          </Footnote>
        </div>

        <FridayStory />
      </Container>
    </Section>
  );
}
