import { Boxes, BrainCircuit, ClipboardCheck, Radio, ScanEye, type LucideIcon } from 'lucide-react';
import type { TechnologySlug } from '@/lib/pages';

/** One icon per deep technology, shared by the home page cards and the detail pages. */
export const TECH_ICONS: Record<TechnologySlug, LucideIcon> = {
  'service-software': ClipboardCheck,
  'machine-vision': ScanEye,
  'iot-sensors': Radio,
  'deep-neural-systems': BrainCircuit,
  'digital-twin': Boxes,
};
