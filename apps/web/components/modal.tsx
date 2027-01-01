'use client';
import { Plus, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState, type ReactNode } from 'react';
import { ActionForm, type ActionState } from './action-form';
import { buttonCls, iconButtonCls } from './styles';

/**
 * A button that opens a native <dialog> holding a server-action form. The dialog closes on
 * success and the page refreshes; on failure the API's message stays visible in the dialog.
 */
export function ModalForm({
  triggerLabel,
  title,
  description,
  action,
  submitLabel,
  children,
  keepOpen = false,
  triggerClassName = buttonCls,
  plusIcon = true,
  wide = false,
}: {
  triggerLabel: string;
  title: string;
  description?: ReactNode;
  action: (prev: ActionState, data: FormData) => Promise<ActionState>;
  submitLabel: string;
  children: ReactNode;
  /** Stay open after success so the result message can be read (e.g. a credential shown once). */
  keepOpen?: boolean;
  triggerClassName?: string;
  plusIcon?: boolean;
  /** For long forms: a wider dialog. */
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  // Remounting the form on each open clears the previous input and status message.
  const [instance, setInstance] = useState(0);
  const open = () => { setInstance((n) => n + 1); ref.current?.showModal(); };
  const close = () => ref.current?.close();

  return (
    <>
      <button type="button" onClick={open} className={triggerClassName}>
        {plusIcon && <Plus aria-hidden className="h-4 w-4" />}
        {triggerLabel}
      </button>
      <dialog
        ref={ref}
        aria-labelledby={`modal-title-${title}`}
        onClick={(e) => { if (e.target === e.currentTarget) close(); }}
        className={`m-auto ${wide ? 'w-[min(48rem,calc(100vw-2rem))]' : 'w-[min(32rem,calc(100vw-2rem))]'} max-h-[calc(100vh-2rem)] overflow-y-auto rounded-2xl border border-line bg-surface p-0 text-ink shadow-xl backdrop:bg-black/50`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 id={`modal-title-${title}`} className="text-base font-semibold">{title}</h2>
            {description && <div className="mt-1 text-xs text-muted">{description}</div>}
          </div>
          <button type="button" onClick={close} className={iconButtonCls} aria-label="Close"><X aria-hidden className="h-4 w-4" /></button>
        </div>
        <div className="px-5 py-4">
          <ActionForm
            key={instance}
            action={action}
            submitLabel={submitLabel}
            className="space-y-3"
            onSuccess={() => { if (!keepOpen) close(); router.refresh(); }}
          >
            {children}
          </ActionForm>
        </div>
      </dialog>
    </>
  );
}
