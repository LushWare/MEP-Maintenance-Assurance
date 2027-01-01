import Link from 'next/link';
import { ArrowLeft, ArrowRight, Check, CircleDashed, LayoutGrid, Lock, ShieldAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { Container, Eyebrow, cx, delay } from '@/components/ui';
import {
  AGGREGATION,
  APPROACH_TEXT,
  DATA_ARCH,
  DECISION_INPUTS,
  DECISION_TRACE,
  ENGINE_PAGES,
  HARDWARE_NOTES,
  KITS,
  LADDER,
  LAYERS,
  METRICS,
  MODELS,
  OUTCOMES,
  REFERENCES,
  RND,
  ROADMAP,
  RULE_SNIPPET,
  SCORE_FACTORS,
  SENSOR_TABLE,
  STATUS_LABEL,
  TESTING,
  TWIN_LEVELS,
  VALIDATION,
  engineHref,
  type Block,
  type EnginePage,
  type Layer,
  type Status,
} from '@/lib/engine';

/**
 * Building blocks of the Assurance Engine pages: the overview at /assurance-engine and the
 * sub-pages at /assurance-engine/[part]. Content lives in lib/engine.ts.
 */

/* ---------------------------------------------------------------------------------------- */

export function StatusBadge({ status, className }: { status: Status; className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider',
        status === 'built' && 'bg-emerald-100 text-emerald-800',
        status === 'partly' && 'bg-sky-100 text-ocean',
        status === 'planned' && 'bg-amber/15 text-amber-deep',
        className,
      )}
    >
      <span
        className={cx(
          'size-1.5 rounded-full',
          status === 'built' && 'bg-emerald-600',
          status === 'partly' && 'bg-ocean',
          status === 'planned' && 'bg-amber',
        )}
      />
      {STATUS_LABEL[status]}
    </span>
  );
}

export function Section({
  id,
  eyebrow,
  title,
  lead,
  tone = 'white',
  children,
}: {
  id?: string;
  eyebrow: string;
  title: ReactNode;
  lead?: ReactNode;
  tone?: 'white' | 'mist';
  children: ReactNode;
}) {
  return (
    <section id={id} className={cx('relative scroll-mt-16 py-20 sm:py-28', tone === 'mist' ? 'bg-mist' : 'bg-white')}>
      <Container>
        <div data-reveal className="max-w-3xl">
          <Eyebrow>{eyebrow}</Eyebrow>
          <h2 className="mt-4 text-balance text-3xl font-extrabold tracking-tight text-navy-900 sm:text-4xl">{title}</h2>
          {lead && <p className="mt-4 text-pretty text-lg leading-relaxed text-slate">{lead}</p>}
        </div>
        <div className="mt-12">{children}</div>
      </Container>
    </section>
  );
}

export function SubHeading({ children, lead }: { children: ReactNode; lead?: ReactNode }) {
  return (
    <div data-reveal className="mb-6 mt-20 max-w-3xl first:mt-0">
      <h3 className="text-2xl font-extrabold tracking-tight text-navy-900">{children}</h3>
      {lead && <p className="mt-2 leading-relaxed text-slate">{lead}</p>}
    </div>
  );
}

/* ---------------------------------------------------------------------------------------- */

export function BlockSection({ block: b, tone, children }: { block: Block; tone: 'white' | 'mist'; children?: ReactNode }) {
  const layers = LAYERS.filter((l) => b.layers.includes(l.n));
  const title = b.id === 'workflow' ? 'Determine, execute, verify, assure.' : b.text;
  return (
    <Section id={b.id} tone={tone} eyebrow={b.title} title={title}>
      <div className="space-y-6">
        {layers.map((l) => (
          <LayerCard key={l.n} layer={l} />
        ))}
      </div>
      {children}
    </Section>
  );
}

export function LayerCard({ layer: l }: { layer: Layer }) {
  return (
    <article id={`layer-${l.n}`} data-reveal className="scroll-mt-24 overflow-hidden rounded-3xl bg-white ring-1 ring-line">
      <header className="flex flex-col gap-3 border-b border-line p-6 sm:flex-row sm:items-start sm:justify-between sm:p-8">
        <div className="flex gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-navy-900 text-lg font-extrabold text-white">{l.n}</span>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate">Layer {l.n}</p>
            <h3 className="text-xl font-extrabold text-navy-900 sm:text-2xl">{l.title}</h3>
            <p className="mt-2 max-w-3xl leading-relaxed text-slate">{l.objective}</p>
          </div>
        </div>
        <StatusBadge status={l.status} className="self-start" />
      </header>
      <div className="grid gap-px bg-line lg:grid-cols-3">
        <div className="bg-white p-6 sm:p-8">
          <p className="text-xs font-bold uppercase tracking-wider text-slate">Data it needs</p>
          <ul className="mt-4 flex flex-wrap gap-2">
            {l.data.map((d) => (
              <li key={d} className="rounded-lg bg-mist px-2.5 py-1.5 text-sm text-navy-900 ring-1 ring-line">
                {d}
              </li>
            ))}
          </ul>
          <p className="mt-6 text-xs font-bold uppercase tracking-wider text-slate">Established technology</p>
          <p className="mt-2 text-sm leading-relaxed text-slate">{l.tech.join(' · ')}</p>
        </div>
        <div className="bg-white p-6 sm:p-8">
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
            {l.status === 'planned' ? 'Foundations in place' : 'Built today'}
          </p>
          <ul className="mt-4 space-y-3">
            {l.built.map((b) => (
              <li key={b} className="flex gap-2.5 text-sm leading-relaxed text-navy-900">
                <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                {b}
              </li>
            ))}
          </ul>
        </div>
        <div className="bg-white p-6 sm:p-8">
          <p className="text-xs font-bold uppercase tracking-wider text-amber-deep">Planned R&amp;D</p>
          <ul className="mt-4 space-y-3">
            {l.planned.map((p) => (
              <li key={p} className="flex gap-2.5 text-sm leading-relaxed text-navy-900">
                <CircleDashed className="mt-0.5 size-4 shrink-0 text-amber" />
                {p}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <footer className="flex gap-3 border-t border-line bg-sky-50 px-6 py-4 sm:px-8">
        <ShieldAlert className="mt-0.5 size-5 shrink-0 text-ocean" />
        <p className="text-sm leading-relaxed text-navy-900">
          <span className="font-bold">Engineering control. </span>
          {l.guardrail}
        </p>
      </footer>
    </article>
  );
}

/* ---------------------------------------------------------------------------------------- */

export function Hardware() {
  return (
    <>
      <SubHeading lead="Not every asset needs every sensor. Essential points make the core requirements checkable; optional points are added only where the application justifies them.">
        Sensor architecture by asset
      </SubHeading>
      <div data-reveal className="overflow-x-auto rounded-3xl ring-1 ring-line">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-navy-900 text-white">
            <tr>
              <th className="px-5 py-4 font-bold">Equipment</th>
              <th className="px-5 py-4 font-bold">Essential</th>
              <th className="px-5 py-4 font-bold">Optional or application-specific</th>
              <th className="px-5 py-4 font-bold">Usual connection</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line bg-white">
            {SENSOR_TABLE.map((r) => (
              <tr key={r.asset} className="align-top">
                <td className="px-5 py-4 font-extrabold text-navy-900">{r.asset}</td>
                <td className="px-5 py-4 text-navy-900">{r.essential}</td>
                <td className="px-5 py-4 text-slate">{r.optional}</td>
                <td className="px-5 py-4 text-slate">{r.comms}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <SubHeading lead="Three planned hardware packages, so a site can start small and add sensing where it pays off. Today the software reads from gateways and the simulator; the kits themselves are planned.">
        Hardware kits <StatusBadge status="planned" className="ml-2 align-middle" />
      </SubHeading>
      <div className="grid gap-4 lg:grid-cols-3">
        {KITS.map((k, i) => (
          <article key={k.name} data-reveal style={delay(i * 80)} className={cx('flex flex-col rounded-3xl p-7 ring-1', i === 2 ? 'bg-navy-900 text-white ring-navy-900' : 'bg-white ring-line')}>
            <p className={cx('text-lg font-extrabold', i === 2 ? 'text-white' : 'text-navy-900')}>{k.name}</p>
            <p className={cx('mt-1 text-sm', i === 2 ? 'text-slate-300' : 'text-slate')}>{k.for}</p>
            <ul className="mt-5 flex-1 space-y-2">
              {k.contents.map((c) => (
                <li key={c} className="flex gap-2 text-sm">
                  <Check className={cx('mt-0.5 size-4 shrink-0', i === 2 ? 'text-sky-300' : 'text-ocean')} />
                  {c}
                </li>
              ))}
            </ul>
            <p className={cx('mt-5 border-t pt-4 text-sm', i === 2 ? 'border-white/10 text-slate-300' : 'border-line text-slate')}>
              <span className={cx('font-bold', i === 2 ? 'text-sky-300' : 'text-ocean')}>Enables: </span>
              {k.intelligence}
            </p>
          </article>
        ))}
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {HARDWARE_NOTES.map((n) => (
          <div key={n.title} data-reveal className="rounded-2xl bg-white p-5 ring-1 ring-line">
            <p className="font-bold text-navy-900">{n.title}</p>
            <p className="mt-1 text-sm leading-relaxed text-slate">{n.text}</p>
          </div>
        ))}
      </div>
    </>
  );
}

export function DecisionExample() {
  return (
    <>
      <SubHeading lead="The decision layer combines five kinds of evidence. Each is shown separately, so an engineer can see why a decision was made, not just what it was.">
        Five inputs to every decision
      </SubHeading>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {DECISION_INPUTS.map((d, i) => (
          <div key={d.name} data-reveal style={delay(i * 60)} className="rounded-2xl bg-[#ece9f6] p-5">
            <StatusBadge status={d.status} />
            <p className="mt-3 font-extrabold text-navy-900">{d.name}</p>
            <p className="mt-1 text-sm text-slate">{d.role}</p>
          </div>
        ))}
      </div>

      <SubHeading lead="An illustrative AHU serving a manufacturing area, from the first reading to a sealed record. Steps marked Partly built use the rule engine today; the ML and physics evidence is planned.">
        A decision, step by step
      </SubHeading>
      <ol className="relative space-y-3 before:absolute before:bottom-5 before:left-[1.2rem] before:top-5 before:w-0.5 before:bg-sky-400/40">
        {DECISION_TRACE.map((t, i) => (
          <li key={t.step} data-reveal style={delay(i * 40)} className="relative flex gap-4">
            <span className="relative z-10 grid size-10 shrink-0 place-items-center rounded-xl bg-navy-900 text-sm font-extrabold text-white">{i + 1}</span>
            <div className="flex-1 rounded-2xl bg-white p-5 ring-1 ring-line">
              <div className="flex flex-wrap items-center gap-3">
                <p className="font-extrabold text-navy-900">{t.step}</p>
                <StatusBadge status={t.status} />
              </div>
              <p className="mt-1.5 leading-relaxed text-slate">{t.text}</p>
            </div>
          </li>
        ))}
      </ol>

      <SubHeading lead="Rules are data written by engineers. A rule names the limits and settings it compares against; their values come from each asset’s approved set, so there is no pressure value in it.">
        What a rule looks like
      </SubHeading>
      <figure data-reveal className="overflow-hidden rounded-3xl bg-navy-950">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3 text-xs">
          <span className="font-semibold text-slate-300">content/engineering-rules/ahu.rules.json</span>
          <span className="rounded-full bg-amber/15 px-2.5 py-0.5 font-bold text-amber">DRAFT · illustrative</span>
        </div>
        <pre className="overflow-x-auto p-5 text-[12.5px] leading-relaxed text-sky-100">
          <code>{RULE_SNIPPET}</code>
        </pre>
        <figcaption className="border-t border-white/10 px-5 py-3 text-xs text-slate-400">
          Results: TRIGGERED, NOT_TRIGGERED, NOT_EVALUABLE (a reading or approved value is missing) or NOT_APPLICABLE.
          Missing data holds the current state: it never clears an alarm.
        </figcaption>
      </figure>
    </>
  );
}

export function DigitalTwin() {
  return (
    <>
      <SubHeading lead="Layer 9 grows in four levels. Each level is only used for decisions once it reproduces the unit’s measured behaviour.">
        Digital twin levels
      </SubHeading>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {TWIN_LEVELS.map((t, i) => (
          <div key={t.level} data-reveal style={delay(i * 60)} className="rounded-2xl bg-white p-6 ring-1 ring-line">
            <div className="flex items-center justify-between">
              <span className="text-3xl font-extrabold text-navy-900">L{t.level}</span>
              <StatusBadge status={t.status} />
            </div>
            <p className="mt-3 font-extrabold text-navy-900">{t.name}</p>
            <p className="mt-1 text-sm leading-relaxed text-slate">{t.text}</p>
          </div>
        ))}
      </div>
    </>
  );
}

export function Verification() {
  return (
    <>
      <SubHeading lead="Conventional software treats a job as done when the technician says so. HVACtor tracks seven separate claims, each needing its own evidence.">
        From assigned to sustained
      </SubHeading>
      <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-7">
        {LADDER.map((s, i) => (
          <li key={s.step} data-reveal style={delay(i * 40)} className={cx('rounded-2xl p-4 ring-1', i >= 4 ? 'bg-[#e2f1eb] ring-emerald-200' : 'bg-white ring-line')}>
            <p className="text-xs font-bold text-slate">{i + 1}</p>
            <p className="mt-1 font-extrabold leading-tight text-navy-900">{s.step}</p>
            <p className="mt-2 text-xs leading-relaxed text-slate">{s.evidence}</p>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-sm text-slate">Steps 5 to 7 are what a completed work order alone cannot show.</p>

      <SubHeading lead="The outcome comes from the acceptance criteria, checked in a fixed order. The first rule that matches decides.">
        Four possible outcomes
      </SubHeading>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="grid gap-3 sm:grid-cols-2">
          {OUTCOMES.map((o) => (
            <div
              key={o.name}
              data-reveal
              className={cx(
                'rounded-2xl p-5 ring-1',
                o.tone === 'ok' && 'bg-emerald-50 ring-emerald-200',
                o.tone === 'part' && 'bg-sky-50 ring-sky-200',
                o.tone === 'bad' && 'bg-red-50 ring-red-200',
                o.tone === 'unk' && 'bg-amber/10 ring-amber/30',
              )}
            >
              <p className="font-extrabold text-navy-900">{o.name}</p>
              <code className="text-xs font-bold text-slate">{o.engine}</code>
              <p className="mt-2 text-sm leading-relaxed text-slate">{o.text}</p>
            </div>
          ))}
        </div>
        <div data-reveal className="rounded-3xl bg-navy-900 p-7 text-white">
          <p className="text-sm font-bold uppercase tracking-wider text-sky-300">How the outcome is decided</p>
          <ol className="mt-5 space-y-3">
            {AGGREGATION.map((a, i) => (
              <li key={a} className="flex gap-3">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-sky-400/20 text-xs font-extrabold text-sky-300">{i + 1}</span>
                <span className="leading-relaxed">{a}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>

      <SubHeading lead="A single number is useful for dashboards, and dangerous if it replaces engineering acceptance. So the score is gated.">
        The assurance score, kept honest
      </SubHeading>
      <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
        <div data-reveal className="rounded-3xl bg-white p-7 ring-1 ring-line">
          <p className="text-xs font-bold uppercase tracking-wider text-slate">Factors summarised</p>
          <ul className="mt-4 flex flex-wrap gap-2">
            {SCORE_FACTORS.map((f) => (
              <li key={f} className="rounded-lg bg-mist px-2.5 py-1.5 text-sm text-navy-900 ring-1 ring-line">
                {f}
              </li>
            ))}
          </ul>
        </div>
        <div data-reveal className="space-y-3">
          {[
            ['Criteria first', 'The outcome is decided by the approved acceptance criteria. The score is computed after, from the same results.'],
            ['No compensation', 'A strong score on evidence cannot make up for a failed primary criterion. A failed record is not assured, whatever its score.'],
            ['Visible parts', 'Every factor is shown with its own result, so nobody has to trust the number alone.'],
          ].map(([t, d]) => (
            <div key={t} className="rounded-2xl bg-white p-5 ring-1 ring-line">
              <p className="font-extrabold text-navy-900">{t}</p>
              <p className="mt-1 text-sm text-slate">{d}</p>
            </div>
          ))}
          <p className="text-xs text-slate">The criteria and classification are built; a combined score is planned.</p>
        </div>
      </div>

      <SubHeading lead="Once final, a record is a self-contained snapshot of every rule, limit, procedure version, measurement, evidence hash and decision behind the verdict.">
        Sealed records
      </SubHeading>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['Validate', 'Checked against the published record schema.'],
          ['Fingerprint', 'SHA-256 over its canonical JSON.'],
          ['Lock', 'A database trigger refuses any change.'],
          ['Chain', 'Every event carries the hash of the one before.'],
        ].map(([t, d], i) => (
          <div key={t} data-reveal style={delay(i * 60)} className="flex gap-4 rounded-2xl bg-white p-5 ring-1 ring-line">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-navy-900 text-white">
              {i === 2 ? <Lock className="size-4" /> : <span className="text-sm font-extrabold">{i + 1}</span>}
            </span>
            <div>
              <p className="font-extrabold text-navy-900">{t}</p>
              <p className="text-sm text-slate">{d}</p>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/* ---------------------------------------------------------------------------------------- */

export function ModelCatalogue() {
  return (
    <Section
      id="models"
      tone="mist"
      eyebrow="Model Catalogue"
      title="Every model solves a named engineering problem."
      lead="Many problems need an engineering calculation, not machine learning. Each entry says which it is, and whether we integrate, fine-tune or build it."
    >
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Object.entries(APPROACH_TEXT).map(([k, v]) => (
          <div key={k} data-reveal className="rounded-2xl bg-white p-4 ring-1 ring-line">
            <p className="font-extrabold text-navy-900">{k}</p>
            <p className="text-sm text-slate">{v}</p>
          </div>
        ))}
      </div>
      <div data-reveal className="overflow-x-auto rounded-3xl ring-1 ring-line">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="bg-navy-900 text-white">
            <tr>
              <th className="px-5 py-4 font-bold">Model</th>
              <th className="px-5 py-4 font-bold">Problem solved</th>
              <th className="px-5 py-4 font-bold">Inputs</th>
              <th className="px-5 py-4 font-bold">Approach</th>
              <th className="px-5 py-4 font-bold">Runs on</th>
              <th className="px-5 py-4 font-bold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line bg-white">
            {MODELS.map((m) => (
              <tr key={m.model} className="align-top">
                <td className="px-5 py-3.5 font-bold text-navy-900">{m.model}</td>
                <td className="px-5 py-3.5 text-navy-900">{m.problem}</td>
                <td className="px-5 py-3.5 text-slate">{m.inputs}</td>
                <td className="px-5 py-3.5">
                  <span className={cx('rounded-md px-2 py-0.5 text-xs font-bold', m.approach === 'Deterministic' ? 'bg-navy-900 text-white' : 'bg-[#ece9f6] text-navy-900')}>
                    {m.approach}
                  </span>
                </td>
                <td className="px-5 py-3.5 text-slate">{m.runs}</td>
                <td className="px-5 py-3.5">
                  <StatusBadge status={m.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-4 text-sm text-slate">
        No model accuracy is claimed. Learned models need labelled, verified data from pilot sites before they are trained
        or trusted.
      </p>
    </Section>
  );
}

export function DataArchitecture() {
  return (
    <Section
      id="data"
      eyebrow="Data Architecture"
      title="From the plant room to a verified record."
      lead="The engine runs on top of the field service and maintenance systems a facility already uses, not beside them. Four NestJS services behind a gateway own their own data, and talk through events written in the same transaction as each change."
    >
      <div className="grid gap-4 lg:grid-cols-4">
        {DATA_ARCH.map((s, i) => (
          <div key={s.stage} data-reveal style={delay(i * 80)} className="rounded-3xl bg-mist p-6 ring-1 ring-line">
            <p className="flex items-center gap-2 text-lg font-extrabold text-navy-900">
              {s.stage}
              {i < DATA_ARCH.length - 1 && <ArrowRight className="size-4 text-ocean" aria-hidden />}
            </p>
            <ul className="mt-4 space-y-3">
              {s.items.map((it) => (
                <li key={it.name} className="rounded-2xl bg-white p-4 ring-1 ring-line">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-bold leading-snug text-navy-900">{it.name}</p>
                  </div>
                  <p className="mt-1 text-sm text-slate">{it.use}</p>
                  <StatusBadge status={it.status} className="mt-2" />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Section>
  );
}

export function RnD() {
  return (
    <section id="research" className="relative overflow-hidden bg-navy-950 py-20 text-white sm:py-28">
      <div className="blueprint absolute inset-0" aria-hidden />
      <Container className="relative">
        <div data-reveal className="max-w-3xl">
          <Eyebrow dark>Deep-Tech R&amp;D</Eyebrow>
          <h2 className="mt-4 text-balance text-3xl font-extrabold tracking-tight sm:text-4xl">
            Four research problems worth solving.
          </h2>
          <p className="mt-4 text-pretty text-lg leading-relaxed text-slate-300">
            Dashboards, integrations and language-model wrappers are not deep tech. These are: problems where established
            methods exist but the engineering answer does not yet.
          </p>
        </div>
        <div className="mt-12 grid gap-4 md:grid-cols-2">
          {RND.map((r, i) => (
            <article key={r.title} data-reveal style={delay((i % 2) * 80)} className="rounded-3xl border border-white/10 bg-white/[0.04] p-7">
              <span className="text-sm font-extrabold text-sky-300">0{i + 1}</span>
              <h3 className="mt-2 text-xl font-extrabold">{r.title}</h3>
              <dl className="mt-5 space-y-3 text-sm">
                {[
                  ['Builds on', r.foundation],
                  ['Unsolved', r.gap],
                  ['HVACtor develops', r.hvactor],
                  ['Data needed', r.data],
                ].map(([k, v]) => (
                  <div key={k} className="grid gap-1 sm:grid-cols-[8.5rem_1fr]">
                    <dt className="font-bold text-sky-300">{k}</dt>
                    <dd className="leading-relaxed text-slate-300">{v}</dd>
                  </div>
                ))}
              </dl>
            </article>
          ))}
        </div>
      </Container>
    </section>
  );
}

export function Roadmap() {
  return (
    <Section
      id="roadmap"
      eyebrow="Development Roadmap"
      title="A working foundation first, research on top of it."
      lead="Four stages, from a demonstrable minimum to long-term research. Each stage depends on data the previous one collects."
    >
      <div className="grid gap-4 lg:grid-cols-4">
        {ROADMAP.map((r, i) => (
          <article key={r.stage} data-reveal style={delay(i * 80)} className={cx('flex flex-col rounded-3xl p-7 ring-1', i === 0 ? 'bg-navy-900 text-white ring-navy-900' : 'bg-white ring-line')}>
            <p className={cx('text-xs font-bold uppercase tracking-wider', i === 0 ? 'text-sky-300' : 'text-ocean')}>{r.stage}</p>
            <p className={cx('mt-1 text-lg font-extrabold', i === 0 ? 'text-white' : 'text-navy-900')}>{r.title}</p>
            <p className={cx('mt-2 inline-flex self-start rounded-full px-2.5 py-0.5 text-xs font-bold', i === 0 ? 'bg-emerald-400/20 text-emerald-300' : i === 1 ? 'bg-sky-100 text-ocean' : 'bg-amber/15 text-amber-deep')}>
              {r.state}
            </p>
            {r.built.length > 0 && (
              <ul className="mt-5 space-y-2">
                {r.built.map((b) => (
                  <li key={b} className="flex gap-2 text-sm">
                    <Check className={cx('mt-0.5 size-4 shrink-0', i === 0 ? 'text-emerald-300' : 'text-emerald-600')} />
                    {b}
                  </li>
                ))}
              </ul>
            )}
            <ul className="mt-3 flex-1 space-y-2">
              {r.next.map((n) => (
                <li key={n} className="flex gap-2 text-sm">
                  <CircleDashed className="mt-0.5 size-4 shrink-0 text-amber" />
                  {n}
                </li>
              ))}
            </ul>
            <p className={cx('mt-5 border-t pt-4 text-xs leading-relaxed', i === 0 ? 'border-white/10 text-slate-300' : 'border-line text-slate')}>{r.needs}</p>
          </article>
        ))}
      </div>
    </Section>
  );
}

export function Validation() {
  return (
    <Section
      id="validation"
      tone="mist"
      eyebrow="Validation"
      title="Validated against engineering acceptance, not only ML metrics."
      lead="A pilot of one AHU, one chiller, one pump, one fan and one monitored zone exercises each scenario below. Most already run as automated end-to-end scenarios on sample data."
    >
      <div data-reveal className="overflow-x-auto rounded-3xl ring-1 ring-line">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="bg-navy-900 text-white">
            <tr>
              <th className="px-5 py-4 font-bold">Scenario</th>
              <th className="px-5 py-4 font-bold">Input signals</th>
              <th className="px-5 py-4 font-bold">Expected decision</th>
              <th className="px-5 py-4 font-bold">Verification</th>
              <th className="px-5 py-4 font-bold">Tested today</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line bg-white">
            {VALIDATION.map((v) => {
              const pending = /pilot|Planned/.test(v.tested);
              return (
                <tr key={v.scenario} className="align-top">
                  <td className="px-5 py-3.5 font-bold text-navy-900">{v.scenario}</td>
                  <td className="px-5 py-3.5 text-slate">{v.signals}</td>
                  <td className="px-5 py-3.5 text-navy-900">{v.decision}</td>
                  <td className="px-5 py-3.5 text-slate">{v.verification}</td>
                  <td className="px-5 py-3.5">
                    <span className={cx('whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-bold', pending ? 'bg-amber/15 text-amber-deep' : 'bg-emerald-100 text-emerald-800')}>
                      {v.tested}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-10 grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <div data-reveal className="rounded-3xl bg-white p-7 ring-1 ring-line">
          <p className="text-xs font-bold uppercase tracking-wider text-slate">Model metrics, once models are trained</p>
          <ul className="mt-4 flex flex-wrap gap-2">
            {METRICS.map((m) => (
              <li key={m} className="rounded-lg bg-mist px-2.5 py-1.5 text-sm text-navy-900 ring-1 ring-line">
                {m}
              </li>
            ))}
          </ul>
          <p className="mt-5 text-sm leading-relaxed text-slate">
            A model with high recall is still wrong if it accepts work that did not restore the required condition. Every
            result is therefore also judged against the asset&rsquo;s approved acceptance criteria and an engineer&rsquo;s
            confirmation.
          </p>
        </div>
        <div className="grid gap-3">
          {TESTING.map((t) => (
            <div key={t.label} data-reveal className="flex items-center gap-5 rounded-2xl bg-white p-5 ring-1 ring-line">
              <p className="w-20 shrink-0 text-3xl font-extrabold text-navy-900">{t.figure}</p>
              <div>
                <p className="font-bold text-ocean">{t.label}</p>
                <p className="text-sm text-slate">{t.text}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </Section>
  );
}

export function References() {
  return (
    <Section
      id="references"
      eyebrow="References"
      title="Standards and research the engine builds on."
      lead="Cited as technical foundations. HVACtor does not claim conformance with, or certification against, these documents."
    >
      <ol className="grid gap-x-10 gap-y-3 md:grid-cols-2">
        {REFERENCES.map((r, i) => (
          <li key={r.ref} className="flex gap-3 text-sm">
            <span className="w-6 shrink-0 font-bold text-slate">{i + 1}.</span>
            <span>
              <span className="text-navy-900">{r.ref}</span>
              <span className="text-slate"> · {r.why}</span>
            </span>
          </li>
        ))}
      </ol>
    </Section>
  );
}



/* ---------------------------------------------------------------------------------------- */
/* Sub-page frame                                                                            */
/* ---------------------------------------------------------------------------------------- */

/** The hero of a sub-page: back to the overview, the part's number, title, lead and contents. */
export function EngineHero({ page }: { page: EnginePage }) {
  const index = ENGINE_PAGES.findIndex((p) => p.slug === page.slug);
  const layers = LAYERS.filter((l) => page.layers.includes(l.n));
  return (
    <section id="top" className="relative overflow-hidden bg-navy-950 pb-16 pt-32 text-white sm:pb-20 sm:pt-40">
      <div className="blueprint absolute inset-0" aria-hidden />
      <div className="absolute -right-40 top-10 h-[520px] w-[520px] rounded-full bg-sky-400/10 blur-3xl" aria-hidden />
      <Container className="relative">
        <Link href="/assurance-engine" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-300 hover:text-white">
          <ArrowLeft className="size-4" /> Assurance Engine overview
        </Link>
        <div data-reveal className="mt-10 max-w-4xl">
          <Eyebrow dark>
            Assurance Engine · Part {index + 1} of {ENGINE_PAGES.length}
          </Eyebrow>
          <h1 className="mt-4 text-balance text-4xl font-extrabold tracking-tight sm:text-6xl">{page.title}</h1>
          <p className="mt-6 max-w-3xl text-pretty text-lg leading-relaxed text-slate-300">{page.lead}</p>
        </div>
        <ul data-reveal style={delay(120)} aria-label="On this page" className="mt-8 flex flex-wrap gap-2">
          {page.covers.map((c) => (
            <li key={c} className="rounded-xl border border-white/15 bg-white/[0.04] px-3 py-1.5 text-sm font-semibold text-slate-200">
              {c}
            </li>
          ))}
        </ul>
        {layers.length > 0 && (
          <ul data-reveal style={delay(180)} aria-label="Layers on this page" className="mt-6 flex flex-wrap gap-x-6 gap-y-3">
            {layers.map((l) => (
              <li key={l.n}>
                <a href={`#layer-${l.n}`} className="flex items-center gap-2.5 text-sm font-semibold text-white hover:text-sky-300">
                  <span className="grid size-7 place-items-center rounded-lg bg-sky-400/15 text-xs font-extrabold text-sky-300">{l.n}</span>
                  {l.title}
                </a>
              </li>
            ))}
          </ul>
        )}
      </Container>
    </section>
  );
}

/** A button-style link to one part of the engine, as used on the overview and at the foot of every part. */
export function EnginePageButton({ page, index, compact }: { page: EnginePage; index: number; compact?: boolean }) {
  return (
    <Link
      href={engineHref(page.slug)}
      data-reveal
      style={delay((index % 4) * 60)}
      className="group flex h-full flex-col rounded-3xl bg-white p-6 ring-1 ring-line transition hover:-translate-y-1 hover:shadow-xl hover:ring-sky-400"
    >
      <div className={cx('flex items-center gap-3', compact && 'mb-4')}>
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-navy-900 text-sm font-extrabold text-white">{index + 1}</span>
        <h3 className="text-lg font-extrabold leading-tight text-navy-900">{page.title}</h3>
      </div>
      {!compact && <p className="mt-3 flex-1 text-sm leading-relaxed text-slate">{page.summary}</p>}
      <p
        className={cx(
          'inline-flex items-center justify-center gap-2 self-start rounded-full bg-sky-50 px-4 py-2 text-sm font-bold text-ocean ring-1 ring-sky-200 transition group-hover:bg-navy-900 group-hover:text-white group-hover:ring-navy-900',
          compact ? 'mt-auto' : 'mt-5',
        )}
      >
        Open <ArrowRight className="size-4 transition group-hover:translate-x-1" />
      </p>
    </Link>
  );
}

/** Previous and next parts, a button back to the overview, and the other parts. */
export function EngineFooterNav({ page }: { page: EnginePage }) {
  const i = ENGINE_PAGES.findIndex((p) => p.slug === page.slug);
  const prev = ENGINE_PAGES[i - 1];
  const next = ENGINE_PAGES[i + 1];
  return (
    <nav aria-label="Assurance Engine parts" className="border-t border-line bg-mist py-16 sm:py-20">
      <Container>
        <div className="grid gap-4 sm:grid-cols-2">
          {prev ? (
            <Link href={engineHref(prev.slug)} className="group rounded-2xl bg-white p-5 ring-1 ring-line transition hover:ring-sky-400">
              <p className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate">
                <ArrowLeft className="size-3.5" /> Previous · Part {i}
              </p>
              <p className="mt-1 text-lg font-extrabold text-navy-900">{prev.title}</p>
            </Link>
          ) : (
            <span className="hidden sm:block" />
          )}
          {next && (
            <Link href={engineHref(next.slug)} className="group rounded-2xl bg-white p-5 text-right ring-1 ring-line transition hover:ring-sky-400">
              <p className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate">
                Next · Part {i + 2} <ArrowRight className="size-3.5" />
              </p>
              <p className="mt-1 text-lg font-extrabold text-navy-900">{next.title}</p>
            </Link>
          )}
        </div>
        <div className="mt-12 flex flex-wrap items-center justify-between gap-4">
          <p className="text-xl font-extrabold text-navy-900">All parts of the engine</p>
          <Link
            href="/assurance-engine"
            className="group inline-flex items-center gap-2 rounded-full bg-navy-900 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-navy-800"
          >
            <LayoutGrid className="size-4" /> Engine overview
          </Link>
        </div>
        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {ENGINE_PAGES.map((p, n) =>
            p.slug === page.slug ? (
              <div key={p.slug} aria-current="page" className="flex items-center gap-3 rounded-3xl bg-navy-900 p-6 text-white">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sky-400/20 text-sm font-extrabold text-sky-300">{n + 1}</span>
                <p className="text-lg font-extrabold leading-tight">{p.title}</p>
              </div>
            ) : (
              <EnginePageButton key={p.slug} page={p} index={n} compact />
            ),
          )}
        </div>
      </Container>
    </nav>
  );
}

/** A button inside a section that leads to a related part. */
export function RelatedLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="group mt-10 inline-flex items-center gap-2 rounded-full bg-navy-900 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-navy-800"
    >
      {children} <ArrowRight className="size-4 transition group-hover:translate-x-1" />
    </Link>
  );
}
