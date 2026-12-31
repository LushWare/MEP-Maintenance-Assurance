import Image from 'next/image';
import Link from 'next/link';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Img, Step } from '@/lib/pages';
import { Nav } from './nav';
import { RevealObserver } from './reveal-observer';
import { CallToAction, Footer } from './sections/closing';
import { Container, Eyebrow, Footnote, cx, delay } from './ui';

export { TECH_ICONS } from './tech-icons';

/** Nav, the page body, the closing call to action and the footer, as on the home page. */
export function PageShell({ children }: { children: ReactNode }) {
  return (
    <>
      <Nav />
      <main>{children}</main>
      <CallToAction />
      <Footer />
      <RevealObserver />
    </>
  );
}

export function DetailHero({
  back,
  eyebrow,
  title,
  headline,
  lead,
  img,
  badge,
  aside,
}: {
  back: { href: string; label: string };
  eyebrow: string;
  title: string;
  headline: string;
  lead: string;
  img: Img;
  badge?: string;
  aside?: ReactNode;
}) {
  return (
    <section id="top" className="relative overflow-hidden bg-navy-950 pb-20 pt-32 text-white sm:pb-28 sm:pt-40">
      <div className="blueprint absolute inset-0" aria-hidden />
      <div className="absolute -right-40 top-20 h-[520px] w-[520px] rounded-full bg-sky-400/10 blur-3xl" aria-hidden />
      <Container className="relative">
        <Link href={back.href} className="inline-flex items-center gap-2 text-sm font-semibold text-slate-300 hover:text-white">
          <ArrowLeft className="size-4" /> {back.label}
        </Link>
        <div className="mt-10 grid items-center gap-12 lg:grid-cols-[1.2fr_1fr]">
          <div data-reveal>
            <Eyebrow dark>{eyebrow}</Eyebrow>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <h1 className="text-4xl font-extrabold tracking-tight sm:text-6xl">{title}</h1>
              {badge && (
                <span className="rounded-full bg-emerald-400/15 px-3 py-1 text-xs font-bold uppercase tracking-wider text-emerald-300">
                  {badge}
                </span>
              )}
            </div>
            <p className="mt-6 text-balance text-2xl font-bold text-sky-300 sm:text-3xl">{headline}</p>
            <p className="mt-5 max-w-2xl text-pretty text-lg leading-relaxed text-slate-300">{lead}</p>
            {aside}
          </div>
          <div data-reveal style={delay(120)} className="rounded-[2rem] border border-white/10 bg-gradient-to-br from-white/[0.08] to-white/[0.01] p-6 sm:p-10">
            <Image src={img.src} alt={img.alt} width={img.w} height={img.h} priority className="mx-auto max-h-80 w-auto object-contain" />
          </div>
        </div>
      </Container>
    </section>
  );
}

export function Block({
  id,
  eyebrow,
  title,
  lead,
  children,
  tone = 'white',
}: {
  id?: string;
  eyebrow: string;
  title: ReactNode;
  lead?: ReactNode;
  children: ReactNode;
  tone?: 'white' | 'mist';
}) {
  return (
    <section id={id} className={cx('relative py-20 sm:py-28', tone === 'mist' ? 'bg-mist' : 'bg-white')}>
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

/** Numbered steps, read left to right. */
export function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      {steps.map((s, i) => (
        <li key={s.title} data-reveal style={delay(i * 80)} className="relative rounded-3xl bg-white p-7 ring-1 ring-line">
          <span className="grid size-10 place-items-center rounded-xl bg-navy-900 text-sm font-extrabold text-white">{i + 1}</span>
          <h3 className="mt-5 text-lg font-extrabold text-navy-900">{s.title}</h3>
          <p className="mt-2 leading-relaxed text-slate">{s.text}</p>
        </li>
      ))}
    </ol>
  );
}

export function BulletList({ items, tone = 'ocean' }: { items: string[]; tone?: 'ocean' | 'amber' }) {
  return (
    <ul className="space-y-3">
      {items.map((t) => (
        <li key={t} className="flex gap-3 leading-relaxed text-slate">
          <span className={cx('mt-2.5 size-2 shrink-0 rounded-full', tone === 'amber' ? 'bg-amber' : 'bg-sky-400')} />
          {t}
        </li>
      ))}
    </ul>
  );
}

export function Chips({ items }: { items: string[] }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {items.map((t) => (
        <li key={t} className="rounded-xl bg-mist px-3 py-2 text-sm font-semibold text-navy-900 ring-1 ring-line">
          {t}
        </li>
      ))}
    </ul>
  );
}

/** A linked card to another page, used for cross links between functions and technologies. */
export function LinkCard({
  href,
  title,
  text,
  icon,
  index,
}: {
  href: string;
  title: string;
  text: string;
  icon?: ReactNode;
  index: number;
}) {
  return (
    <Link
      href={href}
      data-reveal
      style={delay(index * 80)}
      className="group flex h-full flex-col rounded-3xl bg-white p-7 ring-1 ring-line transition hover:-translate-y-1 hover:shadow-xl hover:ring-sky-400"
    >
      <div className="flex items-center gap-3">
        {icon && <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sky-100 text-ocean">{icon}</span>}
        <h3 className="text-lg font-extrabold text-navy-900">{title}</h3>
      </div>
      <p className="mt-3 flex-1 leading-relaxed text-slate">{text}</p>
      <p className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-ocean">
        Read more <ArrowRight className="size-4 transition group-hover:translate-x-1" />
      </p>
    </Link>
  );
}

/** Previous / next links at the foot of a series of pages. */
export function Pager({
  prev,
  next,
}: {
  prev?: { href: string; title: string };
  next?: { href: string; title: string };
}) {
  return (
    <nav aria-label="More pages" className="border-t border-line bg-white">
      <Container className="grid gap-4 py-10 sm:grid-cols-2">
        {prev ? (
          <Link href={prev.href} className="group rounded-2xl p-4 ring-1 ring-line transition hover:ring-sky-400">
            <p className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate">
              <ArrowLeft className="size-3.5" /> Previous
            </p>
            <p className="mt-1 text-lg font-extrabold text-navy-900">{prev.title}</p>
          </Link>
        ) : (
          <span />
        )}
        {next && (
          <Link href={next.href} className="group rounded-2xl p-4 text-right ring-1 ring-line transition hover:ring-sky-400">
            <p className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate">
              Next <ArrowRight className="size-3.5" />
            </p>
            <p className="mt-1 text-lg font-extrabold text-navy-900">{next.title}</p>
          </Link>
        )}
      </Container>
    </nav>
  );
}

export function StatusNote({ children }: { children: ReactNode }) {
  return (
    <Container>
      <Footnote className="py-8">{children}</Footnote>
    </Container>
  );
}
