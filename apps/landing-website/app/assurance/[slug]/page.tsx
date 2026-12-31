import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  Block,
  BulletList,
  Chips,
  DetailHero,
  LinkCard,
  PageShell,
  Pager,
  StatusNote,
  Steps,
  TECH_ICONS,
} from '@/components/detail';
import { delay } from '@/components/ui';
import { ASSURANCE, assuranceHref, assurancePage, technologyHref, technologyPage } from '@/lib/pages';

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return ASSURANCE.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = assurancePage((await params).slug);
  if (!page) return {};
  const title = `${page.title} · HVACtor`;
  return {
    title,
    description: page.lead,
    alternates: { canonical: assuranceHref(page.slug) },
    openGraph: { title, description: page.lead, type: 'article' },
  };
}

export default async function AssuranceFunctionPage({ params }: Props) {
  const page = assurancePage((await params).slug);
  if (!page) notFound();
  const index = ASSURANCE.indexOf(page);
  const prev = ASSURANCE[index - 1];
  const next = ASSURANCE[index + 1];

  return (
    <PageShell>
      <DetailHero
        back={{ href: '/#solution', label: 'The four assurance functions' }}
        eyebrow={`Assurance Function ${index + 1} of ${ASSURANCE.length}`}
        title={page.title}
        headline={page.headline}
        lead={page.lead}
        img={page.img}
        aside={
          <div className="mt-8 inline-flex flex-col rounded-2xl border border-sky-400/40 bg-sky-400/10 px-5 py-4">
            <span className="text-xs font-bold uppercase tracking-wider text-sky-300">The question it answers</span>
            <span className="mt-1 text-lg font-bold text-white">{page.question}</span>
          </div>
        }
      />

      <Block eyebrow="The Gap" title={page.today.title}>
        <div data-reveal className="max-w-3xl">
          <BulletList items={page.today.points} tone="amber" />
        </div>
      </Block>

      <Block
        tone="mist"
        eyebrow="How HVACtor Does It"
        title={`${page.title}, step by step.`}
        lead="Every step leaves a trace, so any verdict can be followed back to the evidence behind it."
      >
        <Steps steps={page.steps} />
      </Block>

      <Block eyebrow="In and Out" title="What it reads, and what your team gets.">
        <div className="grid gap-6 lg:grid-cols-2">
          <div data-reveal className="rounded-3xl p-7 ring-1 ring-line">
            <h3 className="text-sm font-bold uppercase tracking-wider text-slate">It reads</h3>
            <p className="mt-1 text-slate">Data the facility already has. Nothing is replaced.</p>
            <div className="mt-5">
              <Chips items={page.inputs} />
            </div>
          </div>
          <div data-reveal style={delay(80)} className="rounded-3xl bg-navy-900 p-7 text-white">
            <h3 className="text-sm font-bold uppercase tracking-wider text-sky-300">Your team gets</h3>
            <p className="mt-1 text-slate-300">Clear answers, each with its reasons.</p>
            <ul className="mt-5 space-y-3">
              {page.outputs.map((o) => (
                <li key={o} className="flex gap-3 font-semibold">
                  <span className="mt-2 size-2 shrink-0 rounded-full bg-sky-400" />
                  {o}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Block>

      <Block tone="mist" eyebrow="An Example" title={page.example.title}>
        <ol className="grid gap-4 md:grid-cols-3">
          {page.example.moments.map((m, i) => (
            <li key={m.when} data-reveal style={delay(i * 80)} className="rounded-3xl bg-white p-7 ring-1 ring-line">
              <p className="text-sm font-bold uppercase tracking-wider text-ocean">{m.when}</p>
              <p className="mt-3 text-lg font-semibold leading-relaxed text-navy-900">{m.text}</p>
            </li>
          ))}
        </ol>
        <p className="mt-4 text-xs text-slate/80">An illustration of how the function works, not a customer case.</p>
      </Block>

      <Block
        eyebrow="Powered By"
        title="The deep tech behind it."
        lead={`${page.title} draws on these parts of the HVACtor core.`}
      >
        <div className="grid gap-4 md:grid-cols-3">
          {page.poweredBy.map((p, i) => {
            const tech = technologyPage(p.slug)!;
            const Icon = TECH_ICONS[p.slug];
            return (
              <LinkCard
                key={p.slug}
                index={i}
                href={technologyHref(p.slug)}
                title={tech.title}
                text={p.role}
                icon={<Icon className="size-5" />}
              />
            );
          })}
        </div>
      </Block>

      <StatusNote>
        Product plan. Our field service software is in pilot. The assurance functions are in development, and every
        engineering rule they apply is written and approved by the site&rsquo;s qualified engineers. HVACtor supports
        evidence; it does not certify compliance.
      </StatusNote>

      <Pager
        prev={prev && { href: assuranceHref(prev.slug), title: prev.title }}
        next={next && { href: assuranceHref(next.slug), title: next.title }}
      />
    </PageShell>
  );
}
