'use client';
import { useActionState, useEffect, type ReactNode } from 'react';
import { buttonCls } from './styles';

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
  submitClassName = buttonCls,
  onSuccess,
}: {
  action: (prev: ActionState, data: FormData) => Promise<ActionState>;
  children?: ReactNode;
  submitLabel: string;
  className?: string;
  submitClassName?: string;
  /** Called once each time the action reports success (e.g. to close a dialog). */
  onSuccess?: (state: { ok: true; message: string }) => void;
}) {
  const [state, run, pending] = useActionState(action, null);
  useEffect(() => {
    if (state?.ok) onSuccess?.(state as { ok: true; message: string });
    // Only a new result should fire it, not a new callback identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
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
