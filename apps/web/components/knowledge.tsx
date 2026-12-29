import { AlertTriangle, BookOpen, FileText, MessageSquareQuote, Search, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Badge, Chip } from './ui';

/** The shared ApprovalStatus enum calls "archived" RETIRED; show the words the workflow uses. */
const LABEL: Record<string, string> = { DRAFT: 'Draft', IN_REVIEW: 'Under review', APPROVED: 'Approved', SUPERSEDED: 'Superseded', RETIRED: 'Archived', REJECTED: 'Rejected' };

export function KnowledgeStatus({ status }: { status: string }) {
  return <Badge status={status} label={LABEL[status] ?? status} />;
}

/** Authoritative (approved) or not: the distinction the UX must never blur. */
export function Authority({ authoritative, illustrative }: { authoritative: boolean; illustrative?: boolean }) {
  if (authoritative) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-ok">
        <ShieldCheck aria-hidden className="h-3.5 w-3.5" /> Approved source
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-warn">
      <AlertTriangle aria-hidden className="h-3.5 w-3.5" /> Not approved{illustrative ? ' · illustrative' : ''}
    </span>
  );
}

export function NotApprovedBanner({ children }: { children: ReactNode }) {
  return (
    <div role="note" className="mb-6 flex items-start gap-3 rounded-xl border border-warn/30 bg-warn/10 p-4 text-sm text-warn">
      <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
      <div>{children}</div>
    </div>
  );
}

const TABS = [
  { href: '/knowledge', label: 'Library', icon: BookOpen },
  { href: '/knowledge/documents', label: 'Documents', icon: FileText },
  { href: '/knowledge/search', label: 'Search and context', icon: Search },
  { href: '/knowledge/ask', label: 'Ask', icon: MessageSquareQuote },
] as const;

export function KnowledgeTabs({ active }: { active: (typeof TABS)[number]['href'] }) {
  return (
    <nav aria-label="Engineering knowledge" className="mb-6 flex flex-wrap gap-1 border-b border-line">
      {TABS.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={href === active ? 'page' : undefined}
          className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition-colors ${href === active ? 'border-brand font-medium text-brand' : 'border-transparent text-soft hover:text-ink'}`}
        >
          <Icon aria-hidden className="h-4 w-4" /> {label}
        </Link>
      ))}
    </nav>
  );
}

const CATEGORY_TONE: Record<string, 'brand' | 'info' | 'accent' | 'bad' | 'ok' | 'neutral'> = {
  EQUIPMENT: 'brand', COMPONENT: 'info', PARAMETER: 'accent', FAILURE: 'bad', MAINTENANCE: 'ok', OPERATIONAL: 'neutral',
};
export const CATEGORIES = ['EQUIPMENT', 'COMPONENT', 'PARAMETER', 'FAILURE', 'MAINTENANCE', 'OPERATIONAL'] as const;
export const categoryLabel = (c: string) => c.charAt(0) + c.slice(1).toLowerCase();

export function Category({ category }: { category: string }) {
  return <Chip tone={CATEGORY_TONE[category] ?? 'neutral'}>{categoryLabel(category)}</Chip>;
}

export const NODE_TYPES = ['EQUIPMENT_TYPE', 'COMPONENT', 'PARAMETER', 'FAILURE_MODE', 'CAUSE', 'SYMPTOM', 'DETECTION_METHOD', 'REQUIREMENT', 'PROCEDURE', 'RULE', 'ACCEPTANCE_CRITERION', 'KNOWLEDGE_ITEM'] as const;
export const RELATIONS = ['HAS_COMPONENT', 'HAS_PARAMETER', 'HAS_FAILURE_MODE', 'INDICATED_BY', 'CAUSED_BY', 'DETECTED_BY', 'ADDRESSED_BY', 'PERFORMED_BY', 'VERIFIED_BY', 'ACCEPTED_BY', 'DEPENDS_ON', 'RELATED_TO'] as const;
export const nice = (s: string) => s.replaceAll('_', ' ').toLowerCase();

export function NodeRef({ type, nodeKey, label }: { type: string; nodeKey: string; label?: string | null }) {
  return (
    <span className="inline-flex min-w-0 flex-col">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-subtle">{nice(type)}</span>
      <span className="truncate text-sm">{label ?? nodeKey}</span>
      {label && label !== nodeKey && <span className="truncate font-mono text-[11px] text-muted">{nodeKey}</span>}
    </span>
  );
}

export const KINDS = ['OEM_MANUAL', 'DATASHEET', 'STANDARD', 'GUIDELINE', 'SOP', 'ENGINEERING_NOTE', 'LESSON_LEARNED', 'DESIGN_DOCUMENT', 'COMMISSIONING_REPORT', 'FACILITY_REQUIREMENT', 'MAINTENANCE_HISTORY'] as const;

/** File types the document store accepts (asset-service document-files.ts). */
export const ACCEPT = '.pdf,.docx,.xlsx,.jpg,.jpeg,.png,.webp,.txt,.md,.csv';
