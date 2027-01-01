import Image from 'next/image';
import { Check, Layers, MapPin, Scale, Sparkles, Target } from 'lucide-react';
import { Container, Footnote, Heading, Section, cx, delay } from '../ui';

const BUILDINGS = [
  { title: 'Commercial Buildings', line: 'Tenants stay comfortable', img: '/illustrations/building-commercial.png', w: 483, h: 449 },
  { title: 'Manufacturing Plants', line: 'Production keeps running', img: '/illustrations/building-plant.png', w: 568, h: 451 },
  { title: 'Healthcare Buildings', line: 'Patients stay safe', img: '/illustrations/building-healthcare.png', w: 550, h: 428 },
  { title: 'Warehouses', line: 'Goods stay protected', img: '/illustrations/building-warehouse.png', w: 600, h: 390 },
];

const MARKET = [
  { tag: 'TAM', value: '€1.07 Billion', text: 'Whole market: 118,815 EU companies', bar: 'bg-sky-100', icon: <Layers className="size-5" /> },
  { tag: 'SAM', value: '€268 Million', text: 'First country: 29,775 companies in Germany', bar: 'bg-sky-400', icon: <MapPin className="size-5" /> },
  { tag: 'SOM', value: '€2.7 Million', text: 'Our target: about 300 sites in year 5', bar: 'bg-navy-900', icon: <Target className="size-5" /> },
];

const GAINS = [
  { label: 'Less Energy', value: 13600, color: 'bg-sky-400' },
  { label: 'Fewer Emergency Repairs', value: 7100, color: 'bg-ocean' },
  { label: 'Servicing That Is Really Done', value: 5500, color: 'bg-navy-900' },
];

const CHECKS = [
  { title: 'Context', text: 'Fits the space' },
  { title: 'Proof', text: 'Work was done' },
  { title: 'Effect', text: 'Work helped' },
  { title: 'Independent', text: 'Neutral view' },
  { title: 'On Top', text: 'Fits any system' },
];

const eur = (n: number) => `€${n.toLocaleString('en-US')}`;

export function Market() {
  const max = Math.max(...GAINS.map((g) => g.value));
  return (
    <Section id="market" className="bg-mist">
      <Container>
        <Heading
          eyebrow="Who It Is For"
          title="For buildings that cannot stop."
          lead="Anna runs a hospital. Every building where cooling, air and power must not fail has the same problem."
        />
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {BUILDINGS.map((b, i) => (
            <article
              key={b.title}
              data-reveal
              style={delay(i * 80)}
              className="rounded-3xl bg-white p-6 text-center ring-1 ring-line transition hover:-translate-y-1 hover:shadow-xl"
            >
              <Image src={b.img} alt="" width={b.w} height={b.h} className="mx-auto h-40 w-auto object-contain" />
              <h3 className="mt-4 text-lg font-extrabold text-navy-900">{b.title}</h3>
              <p className="mt-1 text-slate">{b.line}</p>
            </article>
          ))}
        </div>

        {/* Market size */}
        <div className="mt-28 grid items-center gap-14 lg:grid-cols-2">
          <div>
            <Heading
              eyebrow="Market Demand"
              title={
                <>
                  A <span className="text-ocean">€1.1 billion</span> market in the EU.
                </>
              }
              lead="We count one facility per company with 50 or more staff, at €9,000 a year. We start in Germany, where energy, F-gas and hygiene rules already demand maintenance evidence."
            />
            <div data-reveal className="relative mx-auto mt-12 aspect-square w-full max-w-sm" aria-hidden>
              <div className="absolute inset-0 rounded-full bg-sky-100 ring-1 ring-sky-200" />
              <div className="absolute inset-x-[12%] bottom-0 top-[24%] rounded-full bg-sky-400" />
              <div className="absolute inset-x-[30%] bottom-0 top-[60%] rounded-full bg-navy-900" />
              <span className="absolute left-1/2 top-[10%] -translate-x-1/2 text-xl font-extrabold text-navy-900">TAM</span>
              <span className="absolute left-1/2 top-[40%] -translate-x-1/2 text-xl font-extrabold text-navy-900">SAM</span>
              <span className="absolute left-1/2 top-[76%] -translate-x-1/2 text-xl font-extrabold text-white">SOM</span>
            </div>
          </div>
          <ul className="space-y-4">
            {MARKET.map((m, i) => (
              <li
                key={m.tag}
                data-reveal
                style={delay(i * 100)}
                className="flex gap-5 rounded-3xl bg-white p-6 ring-1 ring-line sm:p-8"
              >
                <span className={cx('w-1.5 shrink-0 rounded-full', m.bar)} />
                <div>
                  <p className="flex items-center gap-2 text-sm font-bold uppercase tracking-[0.16em] text-ocean">
                    {m.icon} {m.tag}
                  </p>
                  <p className="mt-2 text-4xl font-extrabold tracking-tight text-navy-900 sm:text-5xl">{m.value}</p>
                  <p className="mt-2 text-lg text-slate">{m.text}</p>
                </div>
              </li>
            ))}
            <Footnote>
              Source: Eurostat sbs_sc_ovw, 2024. Companies with 50 or more staff, counted as one facility each, × €9,000 a
              year. Circles are not to scale.
            </Footnote>
          </ul>
        </div>

        {/* Value and pricing */}
        <div className="mt-28">
          <Heading
            eyebrow="Value for the Customer"
            title={
              <>
                About <span className="text-ocean">€26,000</span> of value for €9,000.
              </>
            }
            lead="Is it worth the money? We calculated one example: a 14,000 m² air-conditioned office building in Germany."
          />
          <div className="mt-12 grid gap-6 lg:grid-cols-2">
            <div data-reveal className="rounded-3xl bg-white p-8 ring-1 ring-line sm:p-10">
              <p className="font-semibold text-slate">What a facility gains per year</p>
              <ul className="mt-6 space-y-6">
                {GAINS.map((g) => (
                  <li key={g.label}>
                    <p className="font-semibold text-navy-900">{g.label}</p>
                    <div className="mt-2 flex items-center gap-4">
                      <span className={cx('h-10 rounded-xl', g.color)} style={{ width: `${(g.value / max) * 72}%` }} />
                      <span className="text-xl font-extrabold text-navy-900">{eur(g.value)}</span>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="mt-8 flex items-center justify-between rounded-2xl bg-sky-50 px-6 py-5 ring-1 ring-sky-200">
                <p className="text-2xl font-extrabold text-navy-900">€2.90 back for every €1</p>
                <Sparkles className="size-6 text-ocean" />
              </div>
            </div>

            <div className="flex flex-col gap-4">
              <div data-reveal className="relative flex-1 overflow-hidden rounded-3xl bg-navy-900 p-8 text-white sm:p-10">
                <div className="blueprint absolute inset-0 opacity-60" aria-hidden />
                <div className="relative">
                  <p className="text-lg font-bold text-sky-400">HVACtor Assurance</p>
                  <p className="mt-3 text-6xl font-extrabold tracking-tight sm:text-7xl">€9,000</p>
                  <p className="mt-2 text-slate-300">per facility, per year</p>
                  <ul className="mt-6 space-y-2">
                    {['All four assurance functions included', '+ €3,000 setup, once', 'Connects to the systems you already run'].map((t) => (
                      <li key={t} className="flex items-center gap-3 text-slate-200">
                        <Check className="size-4 text-sky-400" /> {t}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div data-reveal className="rounded-3xl bg-white p-6 ring-1 ring-line">
                  <p className="text-lg font-extrabold text-navy-900">Custom</p>
                  <p className="mt-1 text-slate">For many sites or special needs</p>
                </div>
                <div data-reveal className="rounded-3xl bg-white p-6 ring-1 ring-line">
                  <p className="text-lg font-extrabold text-navy-900">Hardware Kit</p>
                  <p className="mt-1 text-slate">About €7,500 extra, only if sensors are missing</p>
                </div>
              </div>
            </div>
          </div>
          <Footnote className="mt-4">
            Our estimate for a 14,000 m² air-conditioned office in Germany, before pilots. Careful case: €13,000. Downtime is
            not counted. Sources: LBNL, PNNL, Eurostat, IFMA.
          </Footnote>
        </div>

        {/* Positioning */}
        <div data-reveal className="mt-28 overflow-hidden rounded-[2rem] bg-white ring-1 ring-line">
          <div className="grid lg:grid-cols-[1fr_1.4fr]">
            <div className="p-8 sm:p-12">
              <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-ocean">
                <Scale className="size-4" /> Competitive Gap
              </p>
              <h3 className="mt-4 text-3xl font-extrabold tracking-tight text-navy-900 sm:text-4xl">
                No vendor we checked covers it all.
              </h3>
              <p className="mt-4 leading-relaxed text-slate">
                Could Anna buy this today? We compared seven established facility, maintenance and analytics products
                against five checks. Each one covers some of them. None covered all five.
              </p>
              <Footnote className="mt-6">Our reading of public vendor pages, 27 December 2026. No product was tested.</Footnote>
            </div>
            <div className="flex flex-col justify-center bg-navy-900 p-8 text-white sm:p-12">
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                {CHECKS.map((c) => (
                  <li key={c.title} className="rounded-2xl border border-white/10 bg-white/[0.04] px-2 py-4 text-center">
                    <span className="mx-auto grid size-9 place-items-center rounded-full bg-sky-400 text-navy-950">
                      <Check className="size-5" strokeWidth={3} />
                    </span>
                    <p className="mt-3 text-sm font-bold">{c.title}</p>
                    <p className="text-xs text-slate-400">{c.text}</p>
                  </li>
                ))}
              </ul>
              <p className="mt-8 text-center text-2xl font-extrabold">
                One neutral check, <span className="text-sky-400">on top of any system.</span>
              </p>
              <p className="mt-2 text-center text-xs text-slate-400">HVACtor is designed to cover all five. These functions are planned.</p>
            </div>
          </div>
        </div>
      </Container>
    </Section>
  );
}
