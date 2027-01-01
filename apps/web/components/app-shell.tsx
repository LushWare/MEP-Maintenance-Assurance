'use client';
import { Activity, BookOpen, Building2, CalendarDays, Check, ChevronDown, ClipboardCheck, Cpu, Factory, Settings2, Wrench, LayoutDashboard, LogOut, Menu, RefreshCw, ScrollText, ShieldCheck, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { chooseOrganization } from '@/app/(app)/organizations/actions';
import { ThemeToggle } from './theme-toggle';
import { iconButtonCls } from './styles';

const NAV = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/facilities', label: 'Facilities', icon: Factory, also: ['/assets', '/areas', '/organizations'] },
  { href: '/alerts', label: 'Conditions', icon: Activity, also: ['/condition', '/recommendations'] },
  { href: '/work-orders', label: 'Work Orders', icon: Wrench },
  { href: '/assurance', label: 'Assurance', icon: ShieldCheck, also: ['/records', '/acceptance-criteria'] },
  { href: '/context-policy', label: 'Context Priority', icon: Factory },
  { href: '/approvals', label: 'Engineering', icon: ScrollText, also: ['/rules', '/procedures'] },
  { href: '/knowledge', label: 'Knowledge', icon: BookOpen },
  { href: '/devices', label: 'IoT Devices', icon: Cpu, also: ['/commissioning'] },
  { href: '/pilots', label: 'Pilots', icon: CalendarDays },
  { href: '/validation', label: 'Validation and Defects', icon: ClipboardCheck },
] as const;

const under = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);
/** Equipment (/assets/…) and area pages sit under Facilities. */
const isActive = (pathname: string, item: (typeof NAV)[number]) =>
  item.href === '/' ? pathname === '/' : under(pathname, item.href) || ('also' in item && item.also.some((h) => under(pathname, h)));

function initials(email: string | null): string {
  const local = (email ?? '?').split('@')[0] ?? '?';
  const parts = local.split(/[._-]+/).filter(Boolean);
  return ((parts.length > 1 ? parts[0]![0]! + parts[1]![0]! : local.slice(0, 2)) || '?').toUpperCase();
}

const roleLabel = (roles: string[]) => (roles.length ? roles.map((r) => r.replaceAll('_', ' ').toLowerCase()).join(', ') : 'no assurance role');

function Brand() {
  return (
    <div className="flex items-center gap-2.5 px-5 py-5">
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand text-on-brand shadow-sm">
        <ShieldCheck aria-hidden className="h-5 w-5" />
      </span>
      <div className="leading-tight">
        <p className="text-sm font-bold">MEP Assurance</p>
        <p className="text-xs text-muted">Maintenance assurance</p>
      </div>
    </div>
  );
}

function Nav({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  return (
    <nav className="flex-1 space-y-1 overflow-y-auto px-3 pb-4" aria-label="Main">
      <p className="px-3 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-wider text-subtle">Assurance</p>
      {NAV.map((item) => {
        const { href, label, icon: Icon } = item;
        const active = isActive(pathname, item);
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            aria-current={active ? 'page' : undefined}
            className={`group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${
              active ? 'bg-brand/10 font-medium text-brand' : 'text-soft hover:bg-inset hover:text-ink'
            }`}
          >
            {active && <span aria-hidden className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-brand" />}
            <Icon aria-hidden className={`h-4 w-4 ${active ? 'text-brand' : 'text-muted group-hover:text-ink'}`} />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

function Today() {
  // Rendered on the server in its time zone, then by the browser; the DOM value is kept.
  const text = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' });
  return (
    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
      <CalendarDays aria-hidden className="h-3.5 w-3.5" />
      <span suppressHydrationWarning>{text}</span>
    </p>
  );
}

function RefreshButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button type="button" onClick={() => start(() => router.refresh())} className={iconButtonCls} aria-label="Refresh data" title="Refresh data" disabled={pending}>
      <RefreshCw aria-hidden className={`h-4 w-4 ${pending ? 'animate-spin' : ''}`} />
    </button>
  );
}

export interface OrgOption { id: string; name: string; sector: string | null; facilityCount: number; equipmentCount: number }

/**
 * Header dropdown: which organisation the whole portal shows (ADR-101). Switching keeps the
 * section but leaves a detail page, which may belong to the previous organisation.
 */
function OrgSwitcher({ orgs, activeId }: { orgs: OrgOption[]; activeId: string | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const ref = useRef<HTMLDetailsElement>(null);
  const [pending, start] = useTransition();
  const active = orgs.find((o) => o.id === activeId) ?? orgs[0];
  const choose = (id: string) => {
    ref.current?.removeAttribute('open');
    if (id === active?.id) return;
    start(async () => {
      await chooseOrganization(id);
      const section = `/${pathname.split('/')[1] ?? ''}`;
      if (section !== pathname) router.push(section);
      router.refresh();
    });
  };
  return (
    <details ref={ref} className="group relative min-w-0">
      <summary data-plain aria-label="Choose organization" className="flex cursor-pointer list-none items-center gap-2.5 rounded-xl border border-line bg-surface py-1.5 pl-1.5 pr-3 transition-colors hover:border-line-strong [&::-webkit-details-marker]:hidden">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
          <Building2 aria-hidden className={`h-4 w-4 ${pending ? 'animate-pulse' : ''}`} />
        </span>
        <span className="min-w-0 text-left leading-tight">
          <span className="block max-w-36 truncate text-sm font-semibold sm:max-w-56">{active ? active.name : 'No organization'}</span>
          <span className="hidden max-w-56 truncate text-xs text-muted sm:block">{active ? (active.sector ?? 'Organization') : 'Add one to get started'}</span>
        </span>
        <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="absolute right-0 z-30 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-surface p-2 shadow-xl sm:left-0 sm:right-auto">
        <p className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-subtle">Organizations</p>
        <ul role="listbox" aria-label="Organizations">
          {orgs.map((o) => {
            const selected = o.id === active?.id;
            return (
              <li key={o.id}>
                <button type="button" role="option" aria-selected={selected} onClick={() => choose(o.id)} className={`flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-inset ${selected ? 'bg-brand/5' : ''}`}>
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-sm ${selected ? 'font-semibold text-brand' : 'font-medium'}`}>{o.name}</span>
                    <span className="block truncate text-xs text-muted">{[o.sector, `${o.facilityCount} site${o.facilityCount === 1 ? '' : 's'}`, `${o.equipmentCount} equipment`].filter(Boolean).join(' · ')}</span>
                  </span>
                  {selected && <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-brand" />}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="my-1 border-t border-line" />
        <Link href="/organizations" onClick={() => ref.current?.removeAttribute('open')} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-soft hover:bg-inset hover:text-ink">
          <Settings2 aria-hidden className="h-4 w-4" /> Manage organizations
        </Link>
      </div>
    </details>
  );
}

function UserMenu({ email, roles }: { email: string | null; roles: string[] }) {
  return (
    <details className="group relative">
      <summary data-plain className="flex cursor-pointer list-none items-center gap-3 rounded-xl border border-line bg-surface py-1.5 pl-1.5 pr-3 transition-colors hover:border-line-strong [&::-webkit-details-marker]:hidden">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-xs font-bold text-on-brand">{initials(email)}</span>
        <span className="hidden min-w-0 text-left leading-tight sm:block">
          <span className="block max-w-44 truncate text-sm font-semibold">{email ?? 'Signed in'}</span>
          <span className="block max-w-44 truncate text-xs capitalize text-muted">{roleLabel(roles)}</span>
        </span>
        <ChevronDown aria-hidden className="h-4 w-4 text-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="absolute right-0 z-30 mt-2 w-64 rounded-xl border border-line bg-surface p-2 shadow-xl">
        <div className="px-3 py-2">
          <p className="truncate text-sm font-semibold" title={email ?? ''}>{email}</p>
          <p className="mt-0.5 text-xs capitalize text-muted">{roleLabel(roles)}</p>
        </div>
        <div className="my-1 border-t border-line" />
        <form action="/auth/signout" method="post">
          <button className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-soft hover:bg-inset hover:text-bad">
            <LogOut aria-hidden className="h-4 w-4" /> Sign out
          </button>
        </form>
      </div>
    </details>
  );
}

/** Sidebar, top bar (section title, date, refresh, theme, user) and content area. */
export function AppShell({ email, roles, orgs, activeOrgId, children }: { email: string | null; roles: string[]; orgs: OrgOption[] | null; activeOrgId: string | null; children: ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const section = [...NAV].reverse().find((n) => isActive(pathname, n))?.label ?? 'MEP Assurance';

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-line bg-sidebar lg:flex print:hidden">
        <Brand />
        <Nav pathname={pathname} />
      </aside>

      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button type="button" aria-label="Close navigation" className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} />
          <aside className="relative flex h-full w-72 flex-col border-r border-line bg-sidebar shadow-xl">
            <div className="flex items-center justify-between pr-3">
              <Brand />
              <button type="button" onClick={() => setOpen(false)} className={iconButtonCls} aria-label="Close navigation"><X aria-hidden className="h-4 w-4" /></button>
            </div>
            <Nav pathname={pathname} onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 border-b border-line bg-canvas/85 backdrop-blur print:hidden">
          <div className="flex items-center gap-3 px-4 py-3 sm:px-6 lg:px-8">
            <button type="button" onClick={() => setOpen(true)} className={`${iconButtonCls} lg:hidden`} aria-label="Open navigation"><Menu aria-hidden className="h-4 w-4" /></button>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xl font-bold tracking-tight">{section}</p>
              <Today />
            </div>
            {orgs && <OrgSwitcher orgs={orgs} activeId={activeOrgId} />}
            <div className="flex items-center gap-2">
              <RefreshButton />
              <ThemeToggle />
              <span aria-hidden className="mx-1 hidden h-8 w-px bg-line sm:block" />
              <UserMenu email={email} roles={roles} />
            </div>
          </div>
        </header>
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
