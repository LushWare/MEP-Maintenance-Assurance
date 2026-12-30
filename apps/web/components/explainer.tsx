import { ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';

/** A numbered step of a "How It Works" explanation. */
export function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand text-xs font-semibold text-on-brand">{n}</span>
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        <div className="mt-1 text-sm text-soft">{children}</div>
      </div>
    </li>
  );
}

/** Rules the system always enforces, whatever a policy says. */
export function Guarantees({ title = 'Always true, whatever the policy says', items }: { title?: string; items: ReactNode[] }) {
  return (
    <div className="mt-5 rounded-xl border border-ok/30 bg-ok/5 p-4">
      <p className="flex items-center gap-2 text-sm font-medium text-ok"><ShieldCheck aria-hidden className="h-4 w-4" />{title}</p>
      <ul className="mt-2 grid gap-1.5 text-sm text-soft md:grid-cols-2">
        {items.map((i, k) => <li key={k}>• {i}</li>)}
      </ul>
    </div>
  );
}

/** A dot on a vertical history timeline. */
export function TimelineItem({ tone, children }: { tone: 'ok' | 'warn' | 'bad' | 'muted'; children: ReactNode }) {
  const dot = { ok: 'bg-ok', warn: 'bg-warn', bad: 'bg-bad', muted: 'bg-line-strong' }[tone];
  return (
    <li className="relative pb-5 pl-6 last:pb-0">
      <span aria-hidden className={`absolute -left-[5px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-surface ${dot}`} />
      {children}
    </li>
  );
}

/** The raw stored document, for people who need it. */
export function TechnicalDetails({ value, label = 'Technical details' }: { value: unknown; label?: string }) {
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-xs text-brand">{label}</summary>
      <pre className="mt-1 max-h-96 overflow-auto rounded-lg bg-inset p-2 text-xs text-muted">{JSON.stringify(value, null, 2)}</pre>
    </details>
  );
}
