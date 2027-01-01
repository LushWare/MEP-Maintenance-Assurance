import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { TECH_ICONS } from '../tech-icons';
import { TECHNOLOGY, technologyHref } from '@/lib/pages';
import { Container, Footnote, Heading, Section, cx, delay } from '../ui';
import { Architecture } from '../architecture';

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
            {TECHNOLOGY.map((t, i) => {
              const Icon = TECH_ICONS[t.slug];
              const highlight = t.slug === 'machine-vision';
              return (
                <li key={t.slug} data-reveal style={delay(i * 80)}>
                  <Link
                    href={technologyHref(t.slug)}
                    className={cx(
                      'group block rounded-2xl border p-5 transition hover:border-sky-400/60 hover:bg-white/[0.06]',
                      highlight ? 'border-sky-400/60 bg-sky-400/[0.08]' : 'border-white/10 bg-white/[0.03]',
                    )}
                  >
                    <div className="flex items-start gap-4">
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sky-400/15 text-sky-300">
                        <Icon className="size-5" />
                      </span>
                      <div className="flex-1">
                        <div className="flex items-center gap-3">
                          <h3 className="text-lg font-bold text-white">{t.title}</h3>
                          {t.status && (
                            <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                              {t.status}
                            </span>
                          )}
                          <ArrowRight className="ml-auto size-4 shrink-0 text-sky-300/60 transition group-hover:translate-x-1 group-hover:text-sky-300" />
                        </div>
                        <p className="mt-1 text-slate-300">{t.does}</p>
                        <p className="mt-2 text-xs text-slate-400">
                          <span className="font-bold uppercase tracking-wider text-sky-300/80">The hard part </span>
                          {t.hard}
                        </p>
                      </div>
                    </div>
                  </Link>
                </li>
              );
            })}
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
