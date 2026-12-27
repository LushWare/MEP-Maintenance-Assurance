'use client';
import { useActionState, type ReactNode } from 'react';

export type ActionState = { ok: boolean; message: string } | null;

/**
 * A form bound to a server action that reports success or the API's error message inline.
 * Server actions re-check the session; the services re-check the token and roles.
 */
export function ActionForm({
  action,
  children,
  submitLabel,
  className = '',
  submitClassName = 'inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-2 text-sm font-medium text-white hover:bg-brand/90 disabled:opacity-50',
}: {
  action: (prev: ActionState, data: FormData) => Promise<ActionState>;
  children?: ReactNode;
  submitLabel: string;
  className?: string;
  submitClassName?: string;
}) {
  const [state, run, pending] = useActionState(action, null);
  return (
    <form action={run} className={className}>
      {children}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className={submitClassName}>
          {pending ? 'Working…' : submitLabel}
        </button>
        {state && <span role="status" className={`text-sm ${state.ok ? 'text-ok' : 'text-bad'}`}>{state.message}</span>}
      </div>
    </form>
  );
}
