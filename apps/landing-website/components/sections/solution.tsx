import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { ASSURANCE, assuranceHref } from '@/lib/pages';
import { Container, Footnote, Heading, Section, cx, delay } from '../ui';
import { FridayStory } from '../friday-story';

const SYSTEMS = [
  { short: 'BMS', long: 'Building Management System', does: 'Runs the equipment' },
  { short: 'CMMS', long: 'Maintenance Management System', does: 'Plans the work' },
  { short: 'FSM', long: 'Field Service Management', does: 'Sends the technician' },
  { short: 'EAM', long: 'Enterprise Asset Management', does: 'Tracks the assets' },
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
            {ASSURANCE.map((c, i) => (
              <Link
                key={c.slug}
                href={assuranceHref(c.slug)}
                data-reveal
                style={delay(i * 80)}
                className={cx(
                  'group flex items-center gap-6 rounded-3xl p-6 ring-1 transition hover:-translate-y-1 hover:shadow-xl hover:ring-sky-400 sm:p-8',
                  i === 0 ? 'bg-sky-50 ring-sky-400' : 'bg-mist ring-line',
                )}
              >
                <Image src={c.img.src} alt="" width={c.img.w} height={c.img.h} className="h-28 w-32 shrink-0 object-contain sm:h-36 sm:w-44" />
                <div>
                  <h3 className="text-xl font-extrabold text-navy-900 sm:text-2xl">{c.title}</h3>
                  <p className="mt-2 leading-relaxed text-slate">{c.summary}</p>
                  <p className="mt-4 inline-flex items-center gap-2 text-sm font-bold text-ocean">
                    How it works <ArrowRight className="size-4 transition group-hover:translate-x-1" />
                  </p>
                </div>
              </Link>
            ))}
          </div>
          <div data-reveal className="mt-8 flex justify-center">
            <Link
              href="/features"
              className="group inline-flex items-center gap-2 rounded-full bg-navy-900 px-6 py-3 text-sm font-bold text-white transition hover:bg-navy-800"
            >
              See every feature, screen by screen <ArrowRight className="size-4 transition group-hover:translate-x-1" />
            </Link>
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
