/** Shared class names, usable from server and client components. Colours are theme tokens only. */

const focus = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-0';

export const inputCls =
  'w-full rounded-lg border border-line bg-inset px-3 py-2 text-sm text-ink placeholder:text-subtle transition-colors focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:opacity-60';

export const buttonCls = `inline-flex items-center justify-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-sm font-medium text-on-brand shadow-sm transition-colors hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-50 ${focus}`;

export const ghostButtonCls = `inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-soft transition-colors hover:border-line-strong hover:bg-inset hover:text-ink disabled:cursor-not-allowed disabled:opacity-50 ${focus}`;

export const dangerButtonCls = `inline-flex items-center justify-center gap-1.5 rounded-lg bg-bad px-3.5 py-2 text-sm font-medium text-on-brand shadow-sm transition-colors hover:bg-bad/90 disabled:cursor-not-allowed disabled:opacity-50 ${focus}`;

export const smallButtonCls = `inline-flex items-center justify-center gap-1.5 rounded-lg bg-brand px-2.5 py-1.5 text-xs font-medium text-on-brand transition-colors hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-50 ${focus}`;

export const smallGhostCls = `inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-soft transition-colors hover:border-line-strong hover:bg-inset hover:text-ink disabled:cursor-not-allowed disabled:opacity-50 ${focus}`;

/** Square icon button used in the top bar (refresh, theme). */
export const iconButtonCls = `inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface text-soft transition-colors hover:border-line-strong hover:bg-inset hover:text-ink ${focus}`;
