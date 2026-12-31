import Image from 'next/image';
import { Boxes, BrainCircuit, ClipboardCheck, Radio, ScanEye } from 'lucide-react';
import type { ReactNode } from 'react';
import { Container, Footnote, Heading, Section, cx, delay } from '../ui';
import { Architecture } from '../architecture';

const TECH: Array<{ icon: ReactNode; title: string; does: string; hard: string; status?: string; highlight?: boolean }> = [
  {
    icon: <ClipboardCheck className="size-5" />,
    title: 'Service Software',
    does: 'Work orders, photos and schedules, captured in the field.',
    hard: 'The data backbone every other model learns from.',
    status: 'In Pilot',
  },
  {
    icon: <ScanEye className="size-5" />,
    title: 'Machine Vision',
    does: 'Finds dirt, damage and missed work in technician photos.',
    hard: 'Fouling looks different on every coil, fin spacing and lighting condition.',
    highlight: true,
  },
  {
    icon: <Radio className="size-5" />,
    title: 'IoT Sensors',
    does: 'Compare temperatures, pressures and power before and after the work.',
    hard: 'Noisy field data from mixed vendors, protocols and calibrations.',
  },
  {
    icon: <BrainCircuit className="size-5" />,
    title: 'Deep Neural Systems',
    does: 'Learn each asset’s normal behaviour and warn before a failure.',
    hard: 'Failures are rare, so models must learn from very few examples.',
  },
  {
    icon: <Boxes className="size-5" />,
    title: 'Digital Twin',
    does: 'Tests changes and maintenance choices safely, before they touch the real plant.',
    hard: 'Airflow, heat transfer and refrigerant behaviour, fitted to each site.',
  },
];

export function Technology() {
  return (
    <Section id="technology" dark>
      <div className="blueprint absolute inset-0" aria-hidden />
      <div className="absolute -left-40 top-40 h-[520px] w-[520px] rounded-full bg-sky-400/10 blur-3xl" aria-hidden />
      <Container className="relative">
        <Heading
          dark
          eyebrow="Deep Tech"
          title={
            <>
              Engineered for precision. <span className="text-gradient">A deep-tech core, not another dashboard.</span>
            </>
          }
          lead="Proving that maintenance worked is a hard engineering problem. HVACtor combines technician photos, sensor time series, work-order history and building context into one verdict per asset, for every job."
        />

        <div className="mt-16 grid items-center gap-12 lg:grid-cols-[1.1fr_1fr]">
          <VisionDemo />
          <ul className="space-y-3">
            {TECH.map((t, i) => (
              <li
                key={t.title}
                data-reveal
                style={delay(i * 80)}
                className={cx(
                  'group rounded-2xl border p-5 transition hover:border-sky-400/60 hover:bg-white/[0.06]',
                  t.highlight ? 'border-sky-400/60 bg-sky-400/[0.08]' : 'border-white/10 bg-white/[0.03]',
                )}
              >
                <div className="flex items-start gap-4">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sky-400/15 text-sky-300">
                    {t.icon}
                  </span>
                  <div className="flex-1">
                    <div className="flex items-center gap-3">
                      <h3 className="text-lg font-bold text-white">{t.title}</h3>
                      {t.status && (
                        <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                          {t.status}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-slate-300">{t.does}</p>
                    <p className="mt-2 text-xs text-slate-400">
                      <span className="font-bold uppercase tracking-wider text-sky-300/80">The hard part </span>
                      {t.hard}
                    </p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <Footnote dark className="mt-6">
          Product plan. No AI performance is claimed yet. The models need photos and failure data from real customer
          sites, which our pilots are designed to collect.
        </Footnote>

        <Architecture />
      </Container>
    </Section>
  );
}

function VisionDemo() {
  return (
    <figure data-reveal className="relative">
      <div className="relative overflow-hidden rounded-[2rem] border border-white/10 bg-gradient-to-br from-white/[0.08] to-white/[0.01] p-6 sm:p-10">
        <Image
          src="/illustrations/coil-vision-scan-large.png"
          alt="A tablet photo of a cooling coil, with the software marking the dirty area it found"
          width={983}
          height={740}
          className="relative w-full"
        />
        <span
          className="pointer-events-none absolute inset-x-6 top-6 h-16 animate-scan bg-gradient-to-b from-transparent via-sky-400/25 to-transparent [--scan-distance:340px] sm:inset-x-10"
          aria-hidden
        >
          <span className="absolute inset-x-0 top-1/2 h-px bg-sky-300 shadow-[0_0_12px_2px] shadow-sky-400" />
        </span>
        <div className="absolute right-5 top-5 rounded-xl border border-amber/40 bg-navy-950/85 px-3 py-2 text-xs backdrop-blur">
          <p className="font-bold text-amber">Residual Fouling Found</p>
          <p className="text-slate-300">Cleaning not accepted</p>
        </div>
      </div>
      <figcaption className="mt-5 text-center text-xl font-extrabold text-white">A photo shows what a tick box hides.</figcaption>
    </figure>
  );
}
