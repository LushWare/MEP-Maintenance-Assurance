import Image from 'next/image';
import { ArrowRight, Building2, LineChart } from 'lucide-react';
import Link from 'next/link';
import { ASSURANCE, TECHNOLOGY, assuranceHref, technologyHref } from '@/lib/pages';
import { mailto } from '@/lib/site';
import { Container } from '../ui';

export function CallToAction() {
  return (
    <section id="contact" className="relative overflow-hidden bg-navy-950 py-24 text-white sm:py-32">
      <div className="blueprint absolute inset-0" aria-hidden />
      <div className="absolute left-1/2 top-1/2 h-[520px] w-[900px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-sky-400/15 blur-3xl" aria-hidden />
      <Container className="relative text-center">
        <Image src="/brand/hvactor-logo-light.png" alt="" width={72} height={72} className="mx-auto" data-reveal />
        <h2 data-reveal className="mx-auto mt-8 max-w-3xl text-balance text-4xl font-extrabold tracking-tight sm:text-6xl">
          Make <span className="text-gradient">&ldquo;done&rdquo;</span> mean done.
        </h2>
        <p data-reveal className="mx-auto mt-6 max-w-2xl text-pretty text-lg text-slate-300">
          We are selecting our first paid pilot sites: hospitals, plants, cold stores and venues where cooling, air and
          building systems must not fail. And we are talking to investors who want to back deep tech for the buildings
          people depend on.
        </p>
        <div data-reveal className="mt-10 grid gap-4 text-left sm:mx-auto sm:max-w-3xl sm:grid-cols-2">
          <a
            href={mailto('HVACtor pilot enquiry')}
            className="group rounded-3xl border border-sky-400/40 bg-sky-400/10 p-7 transition hover:border-sky-400 hover:bg-sky-400/15"
          >
            <Building2 className="size-7 text-sky-300" />
            <p className="mt-4 text-xl font-extrabold">For Facility Owners</p>
            <p className="mt-1 text-slate-300">Become one of three paid pilot sites.</p>
            <p className="mt-5 inline-flex items-center gap-2 font-bold text-sky-300">
              Apply for a pilot <ArrowRight className="size-4 transition group-hover:translate-x-1" />
            </p>
          </a>
          <a
            href={mailto('HVACtor investor enquiry')}
            className="group rounded-3xl border border-white/15 bg-white/[0.04] p-7 transition hover:border-white/40 hover:bg-white/[0.07]"
          >
            <LineChart className="size-7 text-sky-300" />
            <p className="mt-4 text-xl font-extrabold">For Investors</p>
            <p className="mt-1 text-slate-300">Request the full investor presentation.</p>
            <p className="mt-5 inline-flex items-center gap-2 font-bold text-sky-300">
              Get in touch <ArrowRight className="size-4 transition group-hover:translate-x-1" />
            </p>
          </a>
        </div>
      </Container>
    </section>
  );
}

export function Footer() {
  return (
    <footer className="border-t border-white/10 bg-navy-950 text-slate-400">
      <div className="mx-auto flex max-w-7xl flex-col gap-8 px-5 py-12 sm:px-8 md:flex-row md:items-start md:justify-between">
        <div className="max-w-sm">
          <div className="flex items-center gap-2.5">
            <Image src="/brand/hvactor-logo-light.png" alt="" width={36} height={36} />
            <span className="text-lg font-extrabold text-white">HVACtor</span>
          </div>
          <p className="mt-3 text-sm">Assurance of HVAC &amp; MEP for critical facilities.</p>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-x-12 gap-y-8 text-sm sm:grid-cols-3">
          <FooterColumn
            title="Overview"
            links={[
              ['/#problem', 'Problem'],
              ['/#solution', 'Solution'],
              ['/features', 'Features'],
              ['/#technology', 'Technology'],
              ['/#market', 'Market'],
              ['/#compliance', 'Compliance'],
              ['/#roadmap', 'Roadmap'],
              ['/#contact', 'Contact'],
            ]}
          />
          <FooterColumn title="Assurance" links={ASSURANCE.map((p) => [assuranceHref(p.slug), p.title])} />
          <FooterColumn
            title="Deep Tech"
            links={[...TECHNOLOGY.map((p): [string, string] => [technologyHref(p.slug), p.title]), ['/assurance-engine', 'Assurance Engine']]}
          />
        </nav>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto max-w-7xl px-5 py-6 text-xs leading-relaxed sm:px-8">
          <p>
            Our field service software is in pilot. The assurance functions, AI models and digital twin are planned and in
            development; no AI performance is claimed yet. Example stories are illustrations, not customer cases. Market
            and value figures are our own estimates from the cited public sources.
          </p>
          <p className="mt-3">© 2026 HVACtor. All rights reserved.</p>
        </div>
      </div>
    </footer>
  );
}

function FooterColumn({ title, links }: { title: string; links: Array<[string, string]> }) {
  return (
    <div>
      <p className="text-xs font-bold uppercase tracking-wider text-slate-300">{title}</p>
      <ul className="mt-3 space-y-2">
        {links.map(([href, label]) => (
          <li key={href}>
            {href.startsWith('/#') ? (
              <a href={href} className="hover:text-white">
                {label}
              </a>
            ) : (
              <Link href={href} className="hover:text-white">
                {label}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
