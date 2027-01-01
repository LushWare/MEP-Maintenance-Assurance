import type { ReactNode } from 'react';
import { DevicesTabs } from '@/components/devices-tabs';

/** IoT Devices section: devices (/devices) and sensor commissioning (/commissioning) share one tab bar. URLs are unchanged. */
export default function DevicesLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <DevicesTabs />
      {children}
    </>
  );
}
