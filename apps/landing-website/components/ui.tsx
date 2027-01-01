import type { CSSProperties, ReactNode } from 'react';

export function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(' ');
}

export function Container({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('mx-auto w-full max-w-7xl px-5 sm:px-8', className)}>{children}</div>;
}

export function Section({
  id,
  children,
  className,
  dark,
}: {
  id?: string;
  children: ReactNode;
  className?: string;
  dark?: boolean;
}) {
  return (
    <section
      id={id}
      className={cx(
        'relative overflow-hidden py-24 sm:py-32',
        dark ? 'bg-navy-950 text-white' : !className?.includes('bg-') && 'bg-white',
        className,
      )}
    >
      {children}
    </section>
  );
}

export function Eyebrow({ children, dark }: { children: ReactNode; dark?: boolean }) {
  return (
    <p
      className={cx(
        'inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em]',
        dark ? 'text-sky-300' : 'text-ocean',
      )}
    >
      <span className={cx('h-px w-6', dark ? 'bg-sky-300' : 'bg-ocean')} />
      {children}
    </p>
  );
}

export function Heading({
  eyebrow,
  title,
  lead,
  dark,
  center,
  className,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  lead?: ReactNode;
  dark?: boolean;
  center?: boolean;
  className?: string;
}) {
  return (
    <div data-reveal className={cx('max-w-3xl', center && 'mx-auto text-center', className)}>
      {eyebrow && <Eyebrow dark={dark}>{eyebrow}</Eyebrow>}
      <h2
        className={cx(
          'mt-4 text-balance text-3xl font-extrabold tracking-tight sm:text-5xl sm:leading-[1.08]',
          dark ? 'text-white' : 'text-navy-900',
        )}
      >
        {title}
      </h2>
      {lead && (
        <p className={cx('mt-5 text-pretty text-lg leading-relaxed', dark ? 'text-slate-300' : 'text-slate')}>
          {lead}
        </p>
      )}
    </div>
  );
}

/** Small print under a block: sources, assumptions and "planned, not built yet" notes. */
export function Footnote({ children, dark, className }: { children: ReactNode; dark?: boolean; className?: string }) {
  return (
    <p className={cx('text-xs leading-relaxed', dark ? 'text-slate-400' : 'text-slate/80', className)}>{children}</p>
  );
}

export function delay(ms: number): CSSProperties {
  return { '--reveal-delay': `${ms}ms` } as CSSProperties;
}
