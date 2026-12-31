import { Building, Droplets, FileCheck2, Gauge, Pill, Wind } from 'lucide-react';
import { Container, Footnote, Heading, Section, cx, delay } from '../ui';

const RULES = [
  { title: 'Building Energy', law: 'GModG §60, §74 (Germany)', text: 'Maintenance and AC inspection records', icon: Building },
  { title: 'Refrigerant Leaks', law: 'F-gas Regulation (EU) 2024/573', text: 'Leak checks, kept for 5 years', icon: Gauge },
  { title: 'Cooling Water', law: '42. BImSchV (Germany)', text: 'Cooling tower logbook and water tests', icon: Droplets },
  { title: 'Energy Use', law: 'EED (EU) 2023/1791, ISO 50001', text: 'Energy data and proof of savings', icon: FileCheck2 },
  { title: 'Medicine Storage', law: 'EU GDP 2013/C 343/01', text: 'Maintenance and calibration records', icon: Pill },
  { title: 'Clean Indoor Air', law: 'VDI 6022, DIN 1946-4', text: 'Ventilation hygiene records', icon: Wind },
];

const SDGS = [
  { code: '7.3', title: 'Energy Efficiency', text: 'Healthy equipment uses less energy', metric: 'kWh per m²', circle: 'bg-sky-400 text-navy-950' },
  { code: '9.4', title: 'Better Infrastructure', text: 'Upgrade what already exists', metric: 'Assured Assets', circle: 'bg-ocean text-white' },
  { code: '12.2', title: 'Fewer Resources', text: 'Equipment lasts longer', metric: 'Early Replacements', circle: 'bg-navy-900 text-white' },
  { code: '6.4', title: 'Water Efficiency', text: 'Cooling towers waste less water', metric: 'm³ of Water', circle: 'bg-amber text-navy-950' },
];

export function Compliance() {
  return (
    <Section id="compliance">
      <Container>
        <Heading
          eyebrow="Compliance and Sustainability"
          title="Sustainable operations, turning compliance into value."
          lead="Inspectors ask Anna for proof. HVACtor keeps the evidence for each of these rules ready, built from the work that was actually done."
        />
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {RULES.map((r, i) => (
            <article
              key={r.title}
              data-reveal
              style={delay((i % 3) * 80)}
              className="group rounded-3xl bg-mist p-7 ring-1 ring-line transition hover:-translate-y-1 hover:bg-white hover:shadow-xl"
            >
              <div className="flex items-center justify-between">
                <span className="h-1.5 w-12 rounded-full bg-sky-400" />
                <r.icon className="size-6 text-ocean/70 transition group-hover:text-ocean" />
              </div>
              <h3 className="mt-5 text-2xl font-extrabold text-navy-900">{r.title}</h3>
              <p className="mt-1 text-sm font-bold text-ocean">{r.law}</p>
              <p className="mt-3 text-slate">{r.text}</p>
            </article>
          ))}
        </div>
        <Footnote className="mt-4">
          HVACtor supports evidence. It does not certify compliance. Rules as of December 2026. Get legal advice for each
          site.
        </Footnote>

        <div className="mt-24">
          <Heading
            eyebrow="UN Sustainable Development Goals"
            title="Well-kept equipment uses less energy and water, and lasts longer."
            lead="That supports four UN targets, and we measure our contribution to each one."
          />
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {SDGS.map((s, i) => (
              <article
                key={s.code}
                data-reveal
                style={delay(i * 80)}
                className="flex flex-col items-center rounded-3xl bg-mist p-8 text-center ring-1 ring-line"
              >
                <div className={cx('grid size-32 place-items-center rounded-full', s.circle)}>
                  <div>
                    <p className="text-xs font-bold">SDG</p>
                    <p className="text-4xl font-extrabold">{s.code}</p>
                  </div>
                </div>
                <h3 className="mt-6 text-xl font-extrabold text-navy-900">{s.title}</h3>
                <p className="mt-2 text-slate">{s.text}</p>
                <div className="mt-6 w-full border-t border-line pt-4">
                  <p className="text-xs text-slate">We measure</p>
                  <p className="font-bold text-ocean">{s.metric}</p>
                </div>
              </article>
            ))}
          </div>
          <Footnote className="mt-4">
            Targets from the UN SDG framework. HVACtor contributes to these targets. It is not certified or endorsed by the
            UN.
          </Footnote>
        </div>
      </Container>
    </Section>
  );
}
