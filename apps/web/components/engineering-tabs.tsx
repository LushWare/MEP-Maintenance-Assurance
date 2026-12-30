'use client';
import { ClipboardList, ScrollText, ShieldCheck } from 'lucide-react';
import { TabBar, type SectionTab } from './section-tabs';

const under = (p: string, href: string) => p === href || p.startsWith(`${href}/`);

const TABS: SectionTab[] = [
  { href: '/approvals', label: 'Approvals', icon: ShieldCheck, match: (p) => under(p, '/approvals') },
  { href: '/rules', label: 'Rules', icon: ScrollText, match: (p) => under(p, '/rules') },
  { href: '/procedures', label: 'Procedures', icon: ClipboardList, match: (p) => under(p, '/procedures') },
];

/** Sub-navigation of the Engineering section: engineering approvals, rules and procedures. */
export function EngineeringTabs() {
  return <TabBar label="Engineering" tabs={TABS} />;
}
