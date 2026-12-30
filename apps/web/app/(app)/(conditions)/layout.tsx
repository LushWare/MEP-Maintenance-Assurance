import type { ReactNode } from 'react';
import { ConditionsTabs } from '@/components/conditions-tabs';

/** Conditions section: alerts (/alerts), anomalies (/condition) and recommendations (/recommendations) share one tab bar. URLs are unchanged. */
export default function ConditionsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <ConditionsTabs />
      {children}
    </>
  );
}
