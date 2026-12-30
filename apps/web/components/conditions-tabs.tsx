'use client';
import { Activity, Bell, BellRing, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const TABS = [
  { href: '/alerts', label: 'Alerts', icon: Bell, match: (p: string) => p === '/alerts' || (p.startsWith('/alerts/') && !p.startsWith('/alerts/policy')) },
  { href: '/condition', label: 'Anomalies', icon: Activity, match: (p: string) => p === '/condition' || p.startsWith('/condition/anomalies') },
  { href: '/condition/post-maintenance', label: 'After maintenance', icon: RotateCcw, match: (p: string) => p.startsWith('/condition/post-maintenance') },
  { href: '/alerts/policy', label: 'Notification policy', icon: BellRing, match: (p: string) => p.startsWith('/alerts/policy') },
];

/** Sub-navigation of the Conditions section (alerts and the anomalies behind them). */
export function ConditionsTabs() {
  const pathname = usePathname();
  return (
    <nav aria-label="Conditions" className="-mt-2 mb-6 overflow-x-auto border-b border-line">
      <ul className="flex min-w-max gap-1">
        {TABS.map(({ href, label, icon: Icon, match }) => {
          const active = match(pathname);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? 'page' : undefined}
                className={`-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm transition-colors ${active ? 'border-brand font-medium text-brand' : 'border-transparent text-muted hover:border-line-strong hover:text-ink'}`}
              >
                <Icon aria-hidden className="h-4 w-4" />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
