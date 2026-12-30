import type { ReactNode } from 'react';
import { AssuranceTabs } from '@/components/assurance-tabs';

/** Assurance section: the overview (/assurance) and the records (/records) share one tab bar. URLs are unchanged. */
export default function AssuranceLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <AssuranceTabs />
      {children}
    </>
  );
}
