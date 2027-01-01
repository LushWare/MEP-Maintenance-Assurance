import { AlertTriangle } from 'lucide-react';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/app-shell';
import { activeOrganization, organizations } from '@/lib/org';
import { requireSession } from '@/lib/session';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requireSession();
  const [orgs, active] = session.companyId ? await Promise.all([organizations(), activeOrganization()]) : [null, null];
  const options = orgs?.ok ? orgs.data.organizations.map(({ id, name, sector, facilityCount, equipmentCount }) => ({ id, name, sector, facilityCount, equipmentCount })) : null;
  return (
    <AppShell email={session.email} roles={[...session.roles]} orgs={options} activeOrgId={active?.id ?? null}>
      {!session.companyId ? (
        <div role="alert" className="flex items-start gap-3 rounded-xl border border-warn/30 bg-warn/10 p-4 text-sm text-warn">
          <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
          Your account is not assigned to a company yet. Ask a system administrator to set your company and assurance roles.
        </div>
      ) : (
        children
      )}
    </AppShell>
  );
}
