import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowDown, ArrowRight } from 'lucide-react';
import { PageShell, StatusNote } from '@/components/detail';
import { EnginePageButton, Section, StatusBadge } from '@/components/engine';
import { Container, Eyebrow, cx, delay } from '@/components/ui';
import {
  BLOCK_HREF,
  CONTINUOUS_BLOCK,
  DECISION_BLOCK,
  ENGINE_PAGES,
  GAP,
  LAYERS,
  LIFECYCLE,
  PILLARS,
  WORKFLOW_BLOCK,
  engineHref,
  layerHref,
  type Block,
  type BlockId,
} from '@/lib/engine';

const TITLE = 'Maintenance Assurance Engine · Technical Architecture · HVACtor';
const DESCRIPTION =
  'The technical architecture of the HVACtor Maintenance Assurance Engine: engineering knowledge, operational, condition and visual intelligence, a hybrid decision layer, and a workflow that verifies every maintenance outcome.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/assurance-engine' },
  openGraph: { title: TITLE, description: DESCRIPTION, type: 'article' },
};

const BLOCK_TONE: Record<BlockId, string> = {
  knowledge: 'bg-[#e6eef6]',
  operational: 'bg-[#e6eef6]',
  condition: 'bg-[#e6eef6]',
  visual: 'bg-[#e6eef6]',
  decision: 'bg-[#ece9f6]',
  workflow: 'bg-[#e2f1eb]',
  continuous: 'bg-navy-900',
};

/**
 * The overview of the engine. The detail of each part lives on its own page at
 * /assurance-engine/[part]; the diagram, the parts grid and the lifecycle all link there.
 */
export default function AssuranceEnginePage() {
  return (
    <PageShell>
      <Hero />
      <DiagramSection />
      <PartsSection />
      <GapSection />
      <LifecycleSection />
      <FeaturesCta />

      <StatusNote>
        The Maintenance Assurance Engine is working software in development, tested on sample data; it is not yet in
        customer use. &ldquo;Built&rdquo; on these pages means implemented and covered by automated tests in that software.
        &ldquo;Planned R&amp;D&rdquo; is design intent, not a product claim. The rules and procedures that ship with the
        engine are illustrative drafts with no engineering values: a site&rsquo;s own engineers approve every limit before
        it is used. Standards are listed as technical foundations; no conformance or certification is claimed.
      </StatusNote>
    </PageShell>
  );
}

/* ---------------------------------------------------------------------------------------- */

/* ---------------------------------------------------------------------------------------- */

function Hero() {
  return (
    <section id="top" className="relative overflow-hidden bg-navy-950 pb-20 pt-32 text-white sm:pb-24 sm:pt-40">
      <div className="blueprint absolute inset-0" aria-hidden />
      <div className="absolute -right-40 top-10 h-[520px] w-[520px] rounded-full bg-sky-400/10 blur-3xl" aria-hidden />
      <Container className="relative">
        <div data-reveal className="max-w-4xl">
          <Eyebrow dark>Technical Architecture</Eyebrow>
          <h1 className="mt-4 text-balance text-4xl font-extrabold tracking-tight sm:text-6xl">
            HVACtor Maintenance <span className="text-gradient">Assurance Engine.</span>
          </h1>
          <p className="mt-3 text-xl font-semibold text-sky-300 sm:text-2xl">
            Unified engineering intelligence and assurance platform.
          </p>
          <p className="mt-6 max-w-3xl text-pretty text-lg leading-relaxed text-slate-300">
            Monitoring finds conditions. Predictive maintenance finds risks. Neither proves that the right maintenance was
            done and that it worked. The engine knows what each asset and space must maintain, watches what they actually
            do, decides the maintenance, guides it, and independently verifies the outcome.
          </p>
        </div>
        <ol data-reveal style={delay(120)} aria-label="The assurance lifecycle" className="mt-10 flex flex-wrap items-center gap-2">
          {LIFECYCLE.map((l, i) => (
            <li key={l.step} className="flex items-center gap-2">
              <span
                className={cx(
                  'rounded-xl border px-3 py-1.5 text-sm font-semibold',
                  i === LIFECYCLE.length - 1 ? 'border-sky-400 bg-sky-400/15 text-white' : 'border-white/15 bg-white/[0.04] text-slate-200',
                )}
              >
                {l.step}
              </span>
              {i < LIFECYCLE.length - 1 && <ArrowRight className="size-3.5 text-sky-400/70" aria-hidden />}
            </li>
          ))}
        </ol>
        <div className="mt-8 flex flex-wrap items-center gap-6">
          <Link
            href={engineHref(ENGINE_PAGES[0].slug)}
            className="group inline-flex items-center gap-2 rounded-full bg-sky-400 px-6 py-3 text-sm font-bold text-navy-950 transition hover:bg-sky-300"
          >
            Start with the intelligence layers <ArrowRight className="size-4 transition group-hover:translate-x-1" />
          </Link>
          <a href="#diagram" className="inline-flex items-center gap-2 text-sm font-bold text-sky-300 hover:text-sky-200">
            Explore the architecture <ArrowDown className="size-4" />
          </a>
        </div>
      </Container>
    </section>
  );
}

/** The engine diagram: every block links to its section below. */
function DiagramSection() {
  return (
    <Section
      id="diagram"
      eyebrow="The Engine at a Glance"
      title="Four kinds of intelligence, one decision layer, one assurance workflow."
      lead="Select any block to open the page on how it is built, what is working today and what is still research."
    >
      <div data-reveal className="rounded-[2rem] bg-white p-3 shadow-[0_30px_80px_-40px] shadow-navy-900/40 ring-1 ring-line sm:p-5">
        <div className="space-y-3 sm:space-y-4">
          <div className="rounded-2xl bg-navy-900 px-6 py-5 text-center text-white">
            <p className="text-lg font-extrabold uppercase tracking-wide sm:text-xl">HVACtor Maintenance Assurance Engine</p>
            <p className="mt-1 text-sm text-slate-300">Unified engineering intelligence and assurance platform</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
            {PILLARS.map((b) => (
              <DiagramBlock key={b.id} block={b} />
            ))}
          </div>
          <DiagramBlock block={DECISION_BLOCK} />
          <DiagramBlock block={WORKFLOW_BLOCK} workflow />
          <DiagramBlock block={CONTINUOUS_BLOCK} />
        </div>
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-3 text-sm text-slate">
        <span>Each layer is marked:</span>
        <StatusBadge status="built" />
        <StatusBadge status="partly" />
        <StatusBadge status="planned" />
      </div>
    </Section>
  );
}

function DiagramBlock({ block: b, workflow }: { block: Block; workflow?: boolean }) {
  const dark = b.id === 'continuous';
  const layers = LAYERS.filter((l) => b.layers.includes(l.n));
  return (
    <Link
      href={BLOCK_HREF[b.id]}
      className={cx(
        'group block rounded-2xl px-5 py-5 text-center ring-1 ring-transparent transition hover:-translate-y-0.5 hover:shadow-lg hover:ring-sky-400',
        BLOCK_TONE[b.id],
        dark ? 'text-white' : 'text-navy-900',
      )}
    >
      <p className="text-lg font-extrabold">{b.title}</p>
      {workflow ? (
        <p className="mt-2 flex flex-wrap items-center justify-center gap-2 text-sm font-bold">
          {['Determine', 'Execute', 'Verify', 'Assure'].map((s, i) => (
            <span key={s} className="flex items-center gap-2">
              {s}
              {i < 3 && <ArrowRight className="size-3.5 text-ocean" aria-hidden />}
            </span>
          ))}
        </p>
      ) : (
        <p className={cx('mt-1 text-sm', dark ? 'text-slate-300' : 'text-slate')}>{b.text}</p>
      )}
      <p className="mt-3 flex flex-wrap justify-center gap-1.5">
        {layers.map((l) => (
          <StatusBadge key={l.n} status={l.status} className={dark ? 'ring-1 ring-white/20' : undefined} />
        ))}
        <span className={cx('ml-1 inline-flex items-center gap-1 text-xs font-bold opacity-0 transition group-hover:opacity-100', dark ? 'text-sky-300' : 'text-ocean')}>
          Read more <ArrowRight className="size-3" />
        </span>
      </p>
    </Link>
  );
}

function GapSection() {
  return (
    <Section
      tone="mist"
      eyebrow="Why an Assurance Engine"
      title="Monitoring is not assurance. Prediction is not verification."
      lead="Facilities already run systems that monitor, plan and predict. The gap is between knowing a condition and proving the maintenance fixed it."
    >
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {GAP.map((g, i) => {
          const us = g.system === 'HVACtor';
          return (
            <article
              key={g.system}
              data-reveal
              style={delay(i * 80)}
              className={cx('rounded-3xl p-7 ring-1', us ? 'bg-navy-900 text-white ring-navy-900' : 'bg-white ring-line')}
            >
              <p className={cx('text-2xl font-extrabold', us ? 'text-sky-300' : 'text-navy-900')}>{g.system}</p>
              <p className={cx('mt-3 font-semibold', us ? 'text-white' : 'text-navy-900')}>{g.does}</p>
              <p className={cx('mt-2 text-sm leading-relaxed', us ? 'text-slate-300' : 'text-slate')}>{g.misses}</p>
            </article>
          );
        })}
      </div>
    </Section>
  );
}

function LifecycleSection() {
  return (
    <Section
      eyebrow="The Lifecycle"
      title="Understand, require, monitor, analyse, decide, execute, verify, learn, assure."
      lead="Nine steps, each carried by one or more intelligence layers. Select a layer number to read how that layer is built."
    >
      <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {LIFECYCLE.map((l, i) => (
          <li key={l.step} data-reveal style={delay((i % 3) * 60)} className="flex gap-4 rounded-2xl bg-mist p-5 ring-1 ring-line">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-navy-900 text-sm font-extrabold text-white">{i + 1}</span>
            <div>
              <p className="font-extrabold text-navy-900">{l.step}</p>
              <p className="mt-1 text-sm leading-relaxed text-slate">{l.text}</p>
              <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs font-bold text-ocean">
                {l.layers.length > 1 ? 'Layers' : 'Layer'}
                {l.layers.map((n) => (
                  <Link key={n} href={layerHref(n)} className="rounded-md bg-white px-1.5 py-0.5 ring-1 ring-sky-200 hover:bg-navy-900 hover:text-white hover:ring-navy-900">
                    {n}
                  </Link>
                ))}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </Section>
  );
}

/** One button per part of the engine. */
function PartsSection() {
  return (
    <Section
      id="parts"
      tone="mist"
      eyebrow="Explore the Engine"
      title="Eight parts, one page each."
      lead="Start with the intelligence layers and follow the parts in order, or open the one you need."
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {ENGINE_PAGES.map((p, i) => (
          <EnginePageButton key={p.slug} page={p} index={i} />
        ))}
      </div>
    </Section>
  );
}

function FeaturesCta() {
  return (
    <Container>
      <div className="my-16 flex flex-col items-start justify-between gap-6 rounded-3xl bg-sky-50 p-8 ring-1 ring-sky-200 sm:flex-row sm:items-center">
        <div>
          <p className="text-xl font-extrabold text-navy-900">See the engine at work in the portal.</p>
          <p className="mt-1 text-slate">The features page shows the screens driven by the layers marked Built.</p>
        </div>
        <Link
          href="/features"
          className="group inline-flex shrink-0 items-center gap-2 rounded-full bg-navy-900 px-6 py-3 text-sm font-bold text-white transition hover:bg-navy-800"
        >
          Product features <ArrowRight className="size-4 transition group-hover:translate-x-1" />
        </Link>
      </div>
    </Container>
  );
}
