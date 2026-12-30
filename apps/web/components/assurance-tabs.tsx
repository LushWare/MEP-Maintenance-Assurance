'use client';
import { ClipboardCheck, LayoutDashboard, ListChecks, Scale } from 'lucide-react';
import { TabBar, type SectionTab } from './section-tabs';

const TABS: SectionTab[] = [
  { href: '/assurance', label: 'Overview', icon: LayoutDashboard, match: (p) => p === '/assurance' },
  { href: '/records', label: 'Records', icon: ClipboardCheck, match: (p) => p === '/records' || p.startsWith('/records/') },
  { href: '/acceptance-criteria', label: 'Acceptance Criteria', icon: ListChecks, match: (p) => p.startsWith('/acceptance-criteria') },
  { href: '/assurance/review-policy', label: 'Review Policy', icon: Scale, match: (p) => p.startsWith('/assurance/review-policy') },
];

/** Sub-navigation of the Assurance section: the overview, the records themselves, acceptance criteria and the review policy. */
export function AssuranceTabs() {
  return <TabBar label="Assurance" tabs={TABS} />;
}
