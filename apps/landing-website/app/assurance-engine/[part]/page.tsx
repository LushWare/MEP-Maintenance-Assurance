import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { PageShell, StatusNote } from '@/components/detail';
import {
  BlockSection,
  DataArchitecture,
  DecisionExample,
  DigitalTwin,
  EngineFooterNav,
  EngineHero,
  Hardware,
  ModelCatalogue,
  References,
  RelatedLink,
  RnD,
  Roadmap,
  Section,
  Validation,
  Verification,
} from '@/components/engine';
import {
  CONTINUOUS_BLOCK,
  DECISION_BLOCK,
  ENGINE_PAGES,
  PILLARS,
  WORKFLOW_BLOCK,
  engineHref,
  enginePage,
  type EnginePageSlug,
} from '@/lib/engine';

type Props = { params: Promise<{ part: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return ENGINE_PAGES.map((p) => ({ part: p.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = enginePage((await params).part);
  if (!page) return {};
  const title = `${page.title} · Assurance Engine · HVACtor`;
  return {
    title,
    description: page.lead,
    alternates: { canonical: engineHref(page.slug) },
    openGraph: { title, description: page.lead, type: 'article' },
  };
}

/** The sections each part of the engine is made of. */
const CONTENT: Record<EnginePageSlug, () => ReactNode> = {
  intelligence: () =>
    PILLARS.map((b, i) => (
      <BlockSection key={b.id} block={b} tone={i % 2 === 0 ? 'white' : 'mist'}>
        {b.id === 'condition' && <RelatedLink href={engineHref('hardware')}>Sensors and hardware kits</RelatedLink>}
      </BlockSection>
    )),
  hardware: () => (
    <Section
      id="sensors"
      eyebrow="Condition Intelligence"
      title="The sensing behind layers 3 and 4."
      lead="What each asset type needs measured, how those points usually connect, and the planned kits a site can start from."
    >
      <Hardware />
      <RelatedLink href={engineHref('intelligence', 'condition')}>How condition intelligence uses these readings</RelatedLink>
    </Section>
  ),
  decision: () => (
    <BlockSection block={DECISION_BLOCK} tone="white">
      <DecisionExample />
      <DigitalTwin />
      <RelatedLink href={engineHref('models')}>The models behind each decision input</RelatedLink>
    </BlockSection>
  ),
  verification: () => (
    <>
      <BlockSection block={WORKFLOW_BLOCK} tone="white">
        <Verification />
      </BlockSection>
      <BlockSection block={CONTINUOUS_BLOCK} tone="mist" />
    </>
  ),
  models: () => <ModelCatalogue />,
  'data-architecture': () => <DataArchitecture />,
  'research-roadmap': () => (
    <>
      <RnD />
      <Roadmap />
    </>
  ),
  validation: () => (
    <>
      <Validation />
      <References />
    </>
  ),
};

export default async function AssuranceEnginePartPage({ params }: Props) {
  const page = enginePage((await params).part);
  if (!page) notFound();
  return (
    <PageShell>
      <EngineHero page={page} />
      {CONTENT[page.slug]()}
      <EngineFooterNav page={page} />
      <StatusNote>
        The Maintenance Assurance Engine is working software in development, tested on sample data; it is not yet in
        customer use. &ldquo;Built&rdquo; means implemented and covered by automated tests in that software. &ldquo;Planned
        R&amp;D&rdquo; is design intent, not a product claim. The rules and procedures that ship with the engine are
        illustrative drafts with no engineering values: a site&rsquo;s own engineers approve every limit before it is used.
        Standards are listed as technical foundations; no conformance or certification is claimed.
      </StatusNote>
    </PageShell>
  );
}
