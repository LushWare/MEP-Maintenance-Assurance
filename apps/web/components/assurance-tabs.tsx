'use client';
import { ClipboardCheck, LayoutDashboard, Scale } from 'lucide-react';
import { TabBar, type SectionTab } from './section-tabs';

const TABS: SectionTab[] = [
  { href: '/assurance', label: 'Overview', icon: LayoutDashboard, match: (p) => p === '/assurance' },
  { href: '/records', label: 'Records', icon: ClipboardCheck, match: (p) => p === '/records' || p.startsWith('/records/') },
  { href: '/assurance/review-policy', label: 'Review Policy', icon: Scale, match: (p) => p.startsWith('/assurance/review-policy') },
];

/** Sub-navigation of the Assurance section: the overview, the records themselves, and the review policy. */
export function AssuranceTabs() {
  return <TabBar label="Assurance" tabs={TABS} />;
}
