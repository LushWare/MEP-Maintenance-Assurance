'use client';

import Image from 'next/image';
import { ArrowRight, Menu, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { mailto } from '@/lib/site';
import { cx } from './ui';

const LINKS = [
  { href: '/#problem', label: 'Problem' },
  { href: '/#solution', label: 'Solution' },
  { href: '/features', label: 'Features' },
  { href: '/#technology', label: 'Technology' },
  { href: '/#market', label: 'Market' },
  { href: '/#roadmap', label: 'Roadmap' },
  { href: '/#compliance', label: 'Compliance' },
];

export function Nav() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const solid = scrolled || open;

  return (
    <header
      className={cx(
        'fixed inset-x-0 top-0 z-50 transition-all duration-300',
        solid ? 'border-b border-line bg-white/90 shadow-sm backdrop-blur-lg' : 'bg-transparent',
      )}
    >
      <nav className="mx-auto flex h-18 max-w-7xl items-center justify-between px-5 sm:px-8" aria-label="Main">
        <a href="/#top" className="flex items-center gap-2.5" onClick={() => setOpen(false)}>
          <Image
            src={solid ? '/brand/hvactor-logo.png' : '/brand/hvactor-logo-light.png'}
            alt=""
            width={40}
            height={40}
            priority
          />
          <span className={cx('text-xl font-extrabold tracking-tight', solid ? 'text-navy-900' : 'text-white')}>
            HVACtor
          </span>
        </a>

        <ul className="hidden items-center gap-1 lg:flex">
          {LINKS.map((l) => (
            <li key={l.href}>
              <a
                href={l.href}
                className={cx(
                  'rounded-full px-4 py-2 text-sm font-semibold transition-colors',
                  solid ? 'text-slate hover:bg-mist hover:text-navy-900' : 'text-slate-300 hover:bg-white/10 hover:text-white',
                )}
              >
                {l.label}
              </a>
            </li>
          ))}
        </ul>

        <div className="flex items-center gap-2">
          <a
            href={mailto('HVACtor pilot enquiry')}
            className="hidden items-center gap-2 rounded-full bg-sky-400 px-5 py-2.5 text-sm font-bold text-navy-950 shadow-[0_0_24px_-6px] shadow-sky-400 transition hover:bg-sky-300 sm:inline-flex"
          >
            Join a Pilot <ArrowRight className="size-4" />
          </a>
          <button
            type="button"
            className={cx('rounded-lg p-2 lg:hidden', solid ? 'text-navy-900' : 'text-white')}
            aria-label={open ? 'Close menu' : 'Open menu'}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X className="size-6" /> : <Menu className="size-6" />}
          </button>
        </div>
      </nav>

      {open && (
        <div className="border-t border-line bg-white px-5 pb-6 lg:hidden">
          <ul className="flex flex-col py-2">
            {LINKS.map((l) => (
              <li key={l.href}>
                <a
                  href={l.href}
                  onClick={() => setOpen(false)}
                  className="block rounded-lg px-3 py-3 font-semibold text-navy-900 hover:bg-mist"
                >
                  {l.label}
                </a>
              </li>
            ))}
          </ul>
          <a
            href={mailto('HVACtor pilot enquiry')}
            className="flex items-center justify-center gap-2 rounded-full bg-navy-900 px-5 py-3 text-sm font-bold text-white"
          >
            Join a Pilot <ArrowRight className="size-4" />
          </a>
        </div>
      )}
    </header>
  );
}
