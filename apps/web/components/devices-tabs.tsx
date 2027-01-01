'use client';
import { Cpu, Gauge } from 'lucide-react';
import { TabBar, type SectionTab } from './section-tabs';

const under = (p: string, href: string) => p === href || p.startsWith(`${href}/`);

const TABS: SectionTab[] = [
  { href: '/devices', label: 'Devices', icon: Cpu, match: (p) => under(p, '/devices') },
  { href: '/commissioning', label: 'Sensor Commissioning', icon: Gauge, match: (p) => under(p, '/commissioning') },
];

/** Sub-navigation of the IoT Devices section: gateways and data points, and sensor commissioning. */
export function DevicesTabs() {
  return <TabBar label="IoT Devices" tabs={TABS} />;
}
