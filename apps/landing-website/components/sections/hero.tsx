import Image from 'next/image';
import { ArrowRight, CalendarClock, Camera, Cpu, ShieldCheck, Thermometer } from 'lucide-react';
import type { ReactNode } from 'react';
import { mailto } from '@/lib/site';
import { Container, cx } from '../ui';

const SECTORS = ['Surgery', 'Live Events', 'Vaccines', 'Production', 'Food'];

const PROOF = [
  { value: '€1.07B', label: 'EU market for HVAC & MEP assurance', note: 'TAM, Eurostat 2024' },
  { value: '34 of 49', label: 'audited work orders were not completed', note: 'US GSA OIG, 2024' },
  { value: '9%', label: 'less energy when software finds the faults', note: 'LBNL 2022, median' },
  { value: '€2.90', label: 'of value back for every €1 spent', note: 'Our estimate, pre-pilot' },
];

export function Hero() {
  return (
    <section id="top" className="relative overflow-hidden bg-navy-950 pt-32 text-white sm:pt-40">
      <div className="blueprint absolute inset-0" aria-hidden />
      <div
        className="absolute -top-40 left-1/2 h-[640px] w-[1100px] -translate-x-1/2 rounded-full bg-sky-400/15 blur-3xl"
        aria-hidden
      />
      <div className="absolute -right-40 bottom-0 h-[420px] w-[520px] rounded-full bg-navy-700/60 blur-3xl" aria-hidden />

      <Container className="relative">
        <div className="grid items-center gap-14 lg:grid-cols-[1.05fr_1fr]">
          <div>
            <p
              data-reveal
              className="inline-flex items-center gap-2 rounded-full border border-sky-400/30 bg-sky-400/10 px-4 py-1.5 text-xs font-bold uppercase tracking-[0.16em] text-sky-300"
            >
              <Cpu className="size-3.5" /> Deep-Tech Assurance Layer for Buildings
            </p>
            <h1
              data-reveal
              className="mt-6 text-balance text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-6xl lg:text-[4.1rem]"
            >
              Assurance of HVAC &amp; MEP for <span className="text-gradient">Critical Facilities</span>
            </h1>
            <p data-reveal className="mt-6 max-w-xl text-pretty text-lg leading-relaxed text-slate-300 sm:text-xl">
              We make sure cooling, air and building systems are properly ready before people depend on them. Machine
              vision, IoT sensing and reliability models check that every maintenance job really happened, and that it
              worked.
            </p>

            <div data-reveal className="mt-9 flex flex-wrap items-center gap-3">
              <a
                href={mailto('HVACtor pilot enquiry')}
                className="inline-flex items-center gap-2 rounded-full bg-sky-400 px-7 py-3.5 font-bold text-navy-950 shadow-[0_0_40px_-8px] shadow-sky-400 transition hover:bg-sky-300"
              >
                Become a Pilot Site <ArrowRight className="size-4" />
              </a>
              <a
                href="#solution"
                className="inline-flex items-center gap-2 rounded-full border border-white/20 px-7 py-3.5 font-bold text-white transition hover:border-white/40 hover:bg-white/5"
              >
                See How It Works
              </a>
            </div>

            <div data-reveal className="mt-10">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">
                Where failure is not an option
              </p>
              <ul className="mt-3 flex flex-wrap gap-2">
                {SECTORS.map((s) => (
                  <li
                    key={s}
                    className="inline-flex items-center gap-2 rounded-full bg-white/5 px-3.5 py-1.5 text-sm font-semibold text-slate-200 ring-1 ring-white/10"
                  >
                    <span className="size-2 rounded-full bg-sky-400" /> {s}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <HeroVisual />
        </div>

        <dl className="relative mt-20 grid grid-cols-2 border-t border-white/10 lg:grid-cols-4">
          {PROOF.map((p, i) => (
            <div
              key={p.value}
              data-reveal
              className={cx('px-1 py-8 sm:px-6', i > 0 && 'lg:border-l lg:border-white/10', i % 2 === 1 && 'border-l border-white/10 lg:border-l')}
            >
              <dt className="sr-only">{p.label}</dt>
              <dd>
                <span className="block text-3xl font-extrabold tracking-tight text-white sm:text-4xl">{p.value}</span>
                <span className="mt-2 block text-sm leading-snug text-slate-300">{p.label}</span>
                <span className="mt-2 block text-[11px] font-semibold uppercase tracking-wider text-slate-500">{p.note}</span>
              </dd>
            </div>
          ))}
        </dl>
      </Container>
    </section>
  );
}

function HeroVisual() {
  return (
    <div data-reveal className="relative mx-auto w-full max-w-xl lg:max-w-none">
      <div className="absolute inset-6 rounded-[2.5rem] bg-sky-400/10 blur-2xl" aria-hidden />
      <div className="relative rounded-[2rem] border border-white/10 bg-gradient-to-b from-white/[0.07] to-white/[0.02] p-6 backdrop-blur-sm sm:p-10">
        <Image
          src="/illustrations/facility-cutaway.png"
          alt="Cutaway of a critical facility: an operating room, an event hall, a cold store and a production line, all served by rooftop HVAC plant"
          width={1379}
          height={1037}
          priority
          className="relative w-full animate-float drop-shadow-[0_30px_40px_rgba(0,0,0,0.45)]"
        />
      </div>

      <StatusChip
        className="-left-3 top-10 sm:-left-8"
        icon={<Camera className="size-4" />}
        tone="amber"
        title="AHU-03 Coil Photo"
        text="Dirt still visible. Work not accepted."
      />
      <StatusChip
        className="-right-2 top-1/2 sm:-right-6"
        icon={<CalendarClock className="size-4" />}
        tone="sky"
        title="Operating Room 2"
        text="Surgery on Friday. Check this room first."
      />
      <StatusChip
        className="bottom-6 left-6 sm:left-10"
        icon={<Thermometer className="size-4" />}
        tone="ok"
        title="After Re-Cleaning"
        text="Readings back in range. Proof on file."
      />
      <p className="mt-3 flex items-center justify-end gap-1.5 text-[11px] text-slate-500">
        <ShieldCheck className="size-3.5" /> Product concept, shown for illustration
      </p>
    </div>
  );
}

function StatusChip({
  className,
  icon,
  title,
  text,
  tone,
}: {
  className: string;
  icon: ReactNode;
  title: string;
  text: string;
  tone: 'amber' | 'sky' | 'ok';
}) {
  const toneCls = {
    amber: 'bg-amber/15 text-amber',
    sky: 'bg-sky-400/15 text-sky-300',
    ok: 'bg-emerald-400/15 text-emerald-300',
  }[tone];
  const dot = { amber: 'bg-amber', sky: 'bg-sky-400', ok: 'bg-emerald-400' }[tone];
  return (
    <div
      className={cx(
        'absolute z-10 hidden w-60 rounded-2xl border border-white/10 bg-navy-900/85 p-3.5 shadow-2xl backdrop-blur-md sm:block',
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <span className={cx('grid size-8 shrink-0 place-items-center rounded-lg', toneCls)}>{icon}</span>
        <div>
          <p className="flex items-center gap-2 text-xs font-bold text-white">
            <span className="relative flex size-2">
              <span className={cx('absolute inline-flex size-full animate-pulse-ring rounded-full', dot)} />
              <span className={cx('relative inline-flex size-2 rounded-full', dot)} />
            </span>
            {title}
          </p>
          <p className="mt-1 text-xs leading-snug text-slate-300">{text}</p>
        </div>
      </div>
    </div>
  );
}
