'use client';
import { Activity, Bell, BellRing, ListChecks, RotateCcw } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { TabBar, type SectionTab } from './section-tabs';

const TABS: SectionTab[] = [
  { href: '/alerts', label: 'Alerts', icon: Bell, scoped: true, match: (p) => p === '/alerts' || (p.startsWith('/alerts/') && !p.startsWith('/alerts/policy')) },
  { href: '/condition', label: 'Anomalies', icon: Activity, scoped: true, match: (p) => p === '/condition' || p.startsWith('/condition/anomalies') },
  { href: '/recommendations', label: 'Recommendations', icon: ListChecks, scoped: true, match: (p) => p === '/recommendations' || p.startsWith('/recommendations/') },
  { href: '/condition/post-maintenance', label: 'After Maintenance', icon: RotateCcw, match: (p) => p.startsWith('/condition/post-maintenance') },
  { href: '/alerts/policy', label: 'Notification Policy', icon: BellRing, match: (p) => p.startsWith('/alerts/policy') },
];

/** Sub-navigation of the Conditions section: alerts, the anomalies behind them, and what to do about them. */
export function ConditionsTabs() {
  return (
    <Suspense fallback={<TabBar label="Conditions" tabs={TABS} />}>
      <ScopedTabBar />
    </Suspense>
  );
}

/** Keeps a facility or equipment scope (?facilityId= / ?assetId=) when switching between the lists. */
function ScopedTabBar() {
  const sp = useSearchParams();
  const keep = new URLSearchParams();
  for (const k of ['assetId', 'facilityId']) { const v = sp.get(k); if (v) keep.set(k, v); }
  return <TabBar label="Conditions" tabs={TABS} scope={keep.toString()} />;
}
