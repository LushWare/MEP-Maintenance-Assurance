import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Check, Maximize2 } from 'lucide-react';
import { PageShell, StatusNote } from '@/components/detail';
import { Container, Eyebrow, cx, delay } from '@/components/ui';
import { FEATURE_GROUPS, type Feature } from '@/lib/features';
import { assuranceHref, assurancePage } from '@/lib/pages';

const TITLE = 'Product Features · HVACtor';
const DESCRIPTION =
  'What the HVACtor portal does today: dashboards for every site, context-aware priority, problems found and suggested work, guided inspections, before-and-after verification and sealed assurance records.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/features' },
  openGraph: { title: TITLE, description: DESCRIPTION, type: 'website' },
};

export default function FeaturesPage() {
  const count = FEATURE_GROUPS.reduce((n, g) => n + g.features.length, 0);
  return (
    <PageShell>
      <section id="top" className="relative overflow-hidden bg-navy-950 pb-16 pt-32 text-white sm:pb-20 sm:pt-40">
        <div className="blueprint absolute inset-0" aria-hidden />
        <div className="absolute -right-40 top-10 h-[520px] w-[520px] rounded-full bg-sky-400/10 blur-3xl" aria-hidden />
        <Container className="relative">
          <div data-reveal className="max-w-3xl">
            <Eyebrow dark>Product Features</Eyebrow>
            <h1 className="mt-4 text-balance text-4xl font-extrabold tracking-tight sm:text-6xl">
              What HVACtor does, <span className="text-gradient">screen by screen.</span>
            </h1>
            <p className="mt-6 text-pretty text-lg leading-relaxed text-slate-300">
              {count} features, from the morning dashboard to a sealed verification report. Every screenshot below is
              taken from the HVACtor portal, running with sample data.
            </p>
          </div>
          <nav data-reveal style={delay(120)} aria-label="Feature groups" className="mt-10 flex flex-wrap gap-2">
            {FEATURE_GROUPS.map((g) => (
              <a
                key={g.id}
                href={`#${g.id}`}
                className="rounded-full border border-white/15 bg-white/[0.04] px-4 py-2 text-sm font-semibold text-slate-200 transition hover:border-sky-400/60 hover:text-white"
              >
                {g.eyebrow}
              </a>
            ))}
          </nav>
        </Container>
      </section>

      {FEATURE_GROUPS.map((group, gi) => (
        <section
          key={group.id}
          id={group.id}
          className={cx('relative py-20 sm:py-28', gi % 2 === 0 ? 'bg-white' : 'bg-mist')}
        >
          <Container>
            <div data-reveal className="max-w-3xl">
              <Eyebrow>{group.eyebrow}</Eyebrow>
              <h2 className="mt-4 text-balance text-3xl font-extrabold tracking-tight text-navy-900 sm:text-4xl">
                {group.title}
              </h2>
              <p className="mt-4 text-pretty text-lg leading-relaxed text-slate">{group.lead}</p>
            </div>
            <div className="mt-16 space-y-20 sm:space-y-28">
              {group.features.map((f, fi) => (
                <FeatureRow key={f.id} feature={f} flip={fi % 2 === 1} />
              ))}
            </div>
          </Container>
        </section>
      ))}

      <StatusNote>
        Screenshots from the HVACtor portal in development, running with illustrative sample data: the organizations,
        sites, readings and limits shown are test data, not customer data or engineering guidance. Screens may change
        before release.
      </StatusNote>
    </PageShell>
  );
}

function FeatureRow({ feature: f, flip }: { feature: Feature; flip: boolean }) {
  const fn = f.fn ? assurancePage(f.fn) : undefined;
  return (
    <article id={f.id} className="grid scroll-mt-24 items-center gap-10 lg:grid-cols-2 lg:gap-14">
      <div data-reveal className={cx(flip && 'lg:order-2')}>
        <h3 className="text-2xl font-extrabold tracking-tight text-navy-900 sm:text-3xl">{f.title}</h3>
        <p className="mt-4 leading-relaxed text-slate">{f.text}</p>
        <ul className="mt-6 space-y-3">
          {f.abilities.map((a) => (
            <li key={a} className="flex gap-3 text-navy-900">
              <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-sky-100 text-ocean">
                <Check className="size-3.5" strokeWidth={3} />
              </span>
              <span className="leading-relaxed">{a}</span>
            </li>
          ))}
        </ul>
        {fn && (
          <Link
            href={assuranceHref(fn.slug)}
            className="group mt-7 inline-flex items-center gap-2 text-sm font-bold text-ocean"
          >
            Part of {fn.title} <ArrowRight className="size-4 transition group-hover:translate-x-1" />
          </Link>
        )}
      </div>
      <Screenshot feature={f} className={cx(flip && 'lg:order-1')} />
    </article>
  );
}

/** A screenshot in a simple browser frame. Click to open it full size. */
function Screenshot({ feature: f, className }: { feature: Feature; className?: string }) {
  return (
    <figure data-reveal style={delay(100)} className={className}>
      <a
        href={f.shot.src}
        target="_blank"
        rel="noopener"
        className="group relative block overflow-hidden rounded-2xl bg-white shadow-[0_30px_80px_-30px] shadow-navy-900/40 ring-1 ring-line transition hover:-translate-y-1 hover:shadow-[0_40px_90px_-30px]"
      >
        <div className="flex items-center gap-1.5 border-b border-line bg-mist px-4 py-2.5" aria-hidden>
          <span className="size-2.5 rounded-full bg-[#ff5f57]" />
          <span className="size-2.5 rounded-full bg-[#febc2e]" />
          <span className="size-2.5 rounded-full bg-[#28c840]" />
        </div>
        <Image
          src={f.shot.src}
          alt={f.shot.alt}
          width={1600}
          height={1000}
          sizes="(min-width: 1024px) 600px, 100vw"
          className="block h-auto w-full"
        />
        <span className="absolute right-3 top-12 inline-flex items-center gap-1.5 rounded-full bg-navy-900/80 px-3 py-1.5 text-xs font-semibold text-white opacity-0 backdrop-blur transition group-hover:opacity-100">
          <Maximize2 className="size-3.5" /> Full size
        </span>
      </a>
      <figcaption className="mt-3 text-center text-sm text-slate">{f.shot.alt}</figcaption>
    </figure>
  );
}
