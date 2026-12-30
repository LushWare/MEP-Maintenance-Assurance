import { Activity, History, LineChart, MapPin, Wrench } from 'lucide-react';
import Link from 'next/link';

export type AssetTab = 'overview' | 'setup' | 'history' | 'context' | 'baselines';

/** Sub-navigation of an equipment profile. Server-safe: the page says which tab is current. */
export function AssetTabs({ id, current, setupGaps }: { id: string; current: AssetTab; setupGaps?: number }) {
  const tabs: { key: AssetTab; href: string; label: string; icon: typeof Activity; badge?: number }[] = [
    { key: 'overview', href: `/assets/${id}`, label: 'Overview', icon: Activity },
    { key: 'setup', href: `/assets/${id}?tab=setup`, label: 'Setup', icon: Wrench, badge: setupGaps },
    { key: 'history', href: `/assets/${id}?tab=history`, label: 'History', icon: History },
    { key: 'context', href: `/assets/${id}/context`, label: 'Where It Is Used', icon: MapPin },
    { key: 'baselines', href: `/assets/${id}/baselines`, label: 'Normal Readings', icon: LineChart },
  ];
  return (
    <nav aria-label="Equipment" className="mb-6 overflow-x-auto border-b border-line print:hidden">
      <ul className="flex min-w-max gap-1">
        {tabs.map(({ key, href, label, icon: Icon, badge }) => (
          <li key={key}>
            <Link
              href={href}
              aria-current={current === key ? 'page' : undefined}
              className={`-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm transition-colors ${current === key ? 'border-brand font-medium text-brand' : 'border-transparent text-muted hover:border-line-strong hover:text-ink'}`}
            >
              <Icon aria-hidden className="h-4 w-4" />
              {label}
              {badge ? <span className="rounded-full bg-warn/15 px-1.5 text-[11px] font-semibold text-warn">{badge}</span> : null}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
