'use client';
import type { LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

export interface SectionTab {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Whether the tab is the current one for this path. */
  match: (pathname: string) => boolean;
  /** Carry the section's query scope (e.g. ?assetId=) onto this tab's link. */
  scoped?: boolean;
}

/** Underlined sub-navigation shown under a section's top bar. Hidden when printing. */
export function TabBar({ label, tabs, scope = '' }: { label: string; tabs: SectionTab[]; scope?: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="-mt-2 mb-6 overflow-x-auto border-b border-line print:hidden">
      <ul className="flex min-w-max gap-1">
        {tabs.map(({ href, label: text, icon: Icon, match, scoped }) => {
          const active = match(pathname);
          return (
            <li key={href}>
              <Link
                href={scope && scoped ? `${href}?${scope}` : href}
                aria-current={active ? 'page' : undefined}
                className={`-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm transition-colors ${active ? 'border-brand font-medium text-brand' : 'border-transparent text-muted hover:border-line-strong hover:text-ink'}`}
              >
                <Icon aria-hidden className="h-4 w-4" />
                {text}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
