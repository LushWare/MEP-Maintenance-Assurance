import { Container, Footnote, Heading, Section, cx, delay } from '../ui';

const PHASES = [
  { months: 'Months 0 to 6', title: 'Foundation', scope: 'Schedules, evidence, compliance', proof: '3 Paid Pilots', now: true },
  { months: 'Months 7 to 12', title: 'Assurance', scope: 'Quality score, contractor view', proof: 'First Annual Contract' },
  { months: 'Months 13 to 18', title: 'Connected', scope: 'BMS and sensors', proof: 'First Customers with Many Sites' },
  { months: 'Months 19 to 24', title: 'Predictive', scope: 'Early warnings, digital twin', proof: '25 Facilities' },
];

export function Roadmap() {
  return (
    <Section id="roadmap" className="bg-mist">
      <Container>
        <Heading
          eyebrow="Roadmap"
          title="Proof first, then scale."
          lead="Our plan for the next 24 months. Each step must prove itself before the next one starts."
        />
        <div className="relative mt-16">
          <div className="absolute left-0 right-0 top-[3.1rem] hidden h-1 rounded-full bg-gradient-to-r from-navy-900 via-sky-400 to-sky-200 lg:block" aria-hidden />
          <ol className="grid gap-4 lg:grid-cols-4">
            {PHASES.map((p, i) => (
              <li key={p.title} data-reveal style={delay(i * 100)} className="relative flex flex-col">
                <p className="text-sm font-bold text-slate">{p.months}</p>
                <span
                  className={cx(
                    'relative mt-5 hidden size-7 rounded-full border-4 border-mist lg:block',
                    p.now ? 'bg-navy-900' : 'bg-ocean',
                  )}
                >
                  {p.now && <span className="absolute inset-0 animate-pulse-ring rounded-full bg-sky-400" />}
                </span>
                <div className="mt-6 flex flex-1 flex-col rounded-3xl bg-white p-7 ring-1 ring-line">
                  <div className="flex items-center gap-3">
                    <h3 className="text-2xl font-extrabold text-navy-900">{p.title}</h3>
                    {p.now && (
                      <span className="rounded-full bg-sky-100 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-ocean">
                        Now
                      </span>
                    )}
                  </div>
                  <p className="mt-2 flex-1 text-lg text-slate">{p.scope}</p>
                  <div className="mt-8 rounded-2xl bg-sky-50 p-5">
                    <p className="text-xs font-bold uppercase tracking-wider text-ocean">Proof</p>
                    <p className="mt-1 text-lg font-extrabold text-navy-900">{p.proof}</p>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <Footnote className="mt-6">Plan. Each step starts only when the step before has proved itself. Months are approximate.</Footnote>
      </Container>
    </Section>
  );
}
