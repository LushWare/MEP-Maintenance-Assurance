import type { ReactNode } from 'react';
import { EngineeringTabs } from '@/components/engineering-tabs';

/** Engineering section: approvals (/approvals), rules (/rules) and procedures (/procedures) share one tab bar. URLs are unchanged. */
export default function EngineeringLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <EngineeringTabs />
      {children}
    </>
  );
}
