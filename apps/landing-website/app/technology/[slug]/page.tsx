import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Block, Chips, DetailHero, LinkCard, PageShell, Pager, StatusNote, Steps } from '@/components/detail';
import { delay } from '@/components/ui';
import { assuranceHref, assurancePage, TECHNOLOGY, technologyHref, technologyPage } from '@/lib/pages';

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return TECHNOLOGY.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = technologyPage((await params).slug);
  if (!page) return {};
  const title = `${page.title} · HVACtor Deep Tech`;
  return {
    title,
    description: page.lead,
    alternates: { canonical: technologyHref(page.slug) },
    openGraph: { title, description: page.lead, type: 'article' },
  };
}

export default async function TechnologyDetailPage({ params }: Props) {
  const page = technologyPage((await params).slug);
  if (!page) notFound();
  const index = TECHNOLOGY.indexOf(page);
  const prev = TECHNOLOGY[index - 1];
  const next = TECHNOLOGY[index + 1];

  return (
    <PageShell>
      <DetailHero
        back={{ href: '/#technology', label: 'The deep-tech core' }}
        eyebrow={`Deep Tech ${index + 1} of ${TECHNOLOGY.length}`}
        title={page.title}
        badge={page.status}
        headline={page.headline}
        lead={page.lead}
        img={page.img}
        aside={
          <div className="mt-8 inline-flex flex-col rounded-2xl border border-white/15 bg-white/[0.04] px-5 py-4">
            <span className="text-xs font-bold uppercase tracking-wider text-sky-300">What it does</span>
            <span className="mt-1 text-lg font-bold text-white">{page.does}</span>
          </div>
        }
      />

      <Block
        tone="mist"
        eyebrow="How It Works"
        title={`${page.title}, step by step.`}
        lead="Each part of the HVACtor core does one job well, and hands its result to the next."
      >
        <Steps steps={page.how} />
      </Block>

      <Block
        eyebrow="What It Adds to the Product"
        title="One technology, four assurance functions."
        lead={`Here is what ${page.title.toLowerCase()} contributes to each question HVACtor answers.`}
      >
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {page.contributes.map((c, i) => {
            const fn = assurancePage(c.slug)!;
            return <LinkCard key={c.slug} index={i} href={assuranceHref(c.slug)} title={fn.title} text={c.text} />;
          })}
        </div>
      </Block>

      <section className="relative overflow-hidden bg-navy-950 py-20 text-white sm:py-28">
        <div className="blueprint absolute inset-0" aria-hidden />
        <div className="relative mx-auto w-full max-w-7xl px-5 sm:px-8">
          <div data-reveal className="max-w-3xl">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-sky-300">The Hard Part</p>
            <h2 className="mt-4 text-balance text-3xl font-extrabold tracking-tight sm:text-4xl">{page.hard}</h2>
          </div>
          <div className="mt-12 grid gap-4 md:grid-cols-3">
            {page.challenges.map((c, i) => (
              <article
                key={c.title}
                data-reveal
                style={delay(i * 80)}
                className="rounded-3xl border border-white/10 bg-white/[0.04] p-7"
              >
                <h3 className="text-lg font-extrabold text-white">{c.title}</h3>
                <p className="mt-2 leading-relaxed text-slate-300">{c.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <Block eyebrow="Where It Stands" title="The data it needs, and where we are.">
        <div className="grid gap-6 lg:grid-cols-2">
          <div data-reveal className="rounded-3xl p-7 ring-1 ring-line">
            <h3 className="text-sm font-bold uppercase tracking-wider text-slate">It learns from</h3>
            <div className="mt-5">
              <Chips items={page.data} />
            </div>
          </div>
          <div data-reveal style={delay(80)} className="rounded-3xl bg-navy-900 p-7 text-white">
            <h3 className="text-sm font-bold uppercase tracking-wider text-sky-300">Stage today</h3>
            <p className="mt-4 text-lg font-semibold leading-relaxed">{page.stage}</p>
          </div>
        </div>
      </Block>

      <StatusNote>
        Product plan. No AI performance is claimed yet. The models need photos and failure data from real customer
        sites, which our pilots are designed to collect.
      </StatusNote>

      <Pager
        prev={prev && { href: technologyHref(prev.slug), title: prev.title }}
        next={next && { href: technologyHref(next.slug), title: next.title }}
      />
    </PageShell>
  );
}
