import { Activity, ClipboardCheck, Cpu, Factory, Gauge, LayoutDashboard, ListChecks, ScrollText, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { requireSession } from '@/lib/session';

const NAV = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/facilities', label: 'Facilities', icon: Factory },
  { href: '/assets', label: 'Equipment', icon: Gauge },
  { href: '/condition', label: 'Condition monitoring', icon: Activity },
  { href: '/recommendations', label: 'Recommendations', icon: ListChecks },
  { href: '/records', label: 'Assurance records', icon: ClipboardCheck },
  { href: '/approvals', label: 'Engineering approvals', icon: ShieldCheck },
  { href: '/rules', label: 'Rules', icon: ScrollText },
  { href: '/devices', label: 'IoT devices', icon: Cpu },
];

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requireSession();
  return (
    <div className="flex min-h-screen">
      <aside className="flex w-60 shrink-0 flex-col border-r border-line bg-side">
        <div className="px-5 py-4">
          <p className="text-sm font-semibold">MEP Assurance</p>
          <p className="text-xs text-slate-500">Maintenance assurance</p>
        </div>
        <nav className="flex-1 space-y-0.5 px-2" aria-label="Main">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} className="flex items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-white">
              <Icon aria-hidden className="h-4 w-4 text-slate-500" />
              {label}
            </Link>
          ))}
        </nav>
        <div className="border-t border-line px-4 py-3 text-xs">
          <p className="truncate font-medium" title={session.email ?? ''}>{session.email}</p>
          <p className="mt-0.5 text-slate-500">{session.roles.length ? session.roles.join(', ').replaceAll('_', ' ').toLowerCase() : 'no assurance role'}</p>
          <form action="/auth/signout" method="post" className="mt-2">
            <button className="text-brand hover:underline">Sign out</button>
          </form>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-8">
        {!session.companyId ? (
          <div role="alert" className="rounded-lg border border-warn/30 bg-warn/5 p-4 text-sm text-warn">
            Your account is not assigned to a company yet. Ask a system administrator to set your company and assurance roles.
          </div>
        ) : (
          children
        )}
      </main>
    </div>
  );
}
