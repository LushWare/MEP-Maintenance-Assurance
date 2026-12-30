import Link from 'next/link';
import { ProcedureStatus } from '@/components/procedure-view';
import { ApiError, Card, Empty, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { requireSession } from '@/lib/session';

export const metadata = { title: 'Compare Procedure Versions' };

interface FieldChange { path: string; before: unknown; after: unknown }
interface ItemDiff { key: string; title: string; change: 'ADDED' | 'REMOVED' | 'CHANGED' | 'MOVED'; fields?: FieldChange[]; section?: string }
interface Side { id: string; version: string; status: string; scope: string; documentSha256: string }
interface Compare { from: Side; to: Side; diff: { identical: boolean; fields: FieldChange[]; sections: ItemDiff[]; steps: ItemDiff[]; criteria: ItemDiff[] } }

const show = (v: unknown) => (v === null || v === undefined ? '—' : typeof v === 'string' ? v : JSON.stringify(v, null, 1));
const TONE: Record<ItemDiff['change'], string> = { ADDED: 'text-ok', REMOVED: 'text-bad', CHANGED: 'text-warn', MOVED: 'text-soft' };

export default async function ComparePage(props: PageProps<'/procedures/compare'>) {
  const sp = await props.searchParams;
  await requireSession();
  const from = typeof sp.from === 'string' ? sp.from : '';
  const to = typeof sp.to === 'string' ? sp.to : '';
  if (!from || !to) return <Empty>Choose two versions to compare from a procedure page.</Empty>;
  const r = await api<Compare>(`/api/assurance/v1/procedure-versions/compare?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  if (!r.ok) return <ApiError result={r} what="comparison" />;
  const { diff, from: a, to: b } = r.data;
  const label = (s: Side) => <><Link href={`/procedures/${s.id}`} className="text-brand hover:underline">{s.scope === 'PLATFORM' ? 'platform ' : ''}v{s.version}</Link> <ProcedureStatus status={s.status} /></>;

  return (
    <>
      <PageHeader hideTitle title="Compare Procedure Versions" />
      <div className="mb-6 flex flex-wrap items-center gap-2 text-sm">From {label(a)} <span className="text-muted">→</span> to {label(b)}
        <Link href={`/procedures/compare?from=${b.id}&to=${a.id}`} className="ml-4 text-xs text-brand hover:underline">swap</Link>
      </div>
      {diff.identical ? <Card><Empty>The two versions have the same content.</Empty></Card> : (
        <div className="space-y-6">
          {diff.fields.length > 0 && (
            <Card title={`Procedure Fields (${diff.fields.length})`}>
              <Changes fields={diff.fields} />
            </Card>
          )}
          <Items title="Sections" items={diff.sections} />
          <Items title="Steps" items={diff.steps} />
          <Items title="Acceptance criteria" items={diff.criteria} />
        </div>
      )}
    </>
  );
}

function Items({ title, items }: { title: string; items: ItemDiff[] }) {
  if (!items.length) return null;
  return (
    <Card title={`${title} (${items.length})`}>
      <ul className="space-y-3">
        {items.map((d) => (
          <li key={`${d.change}:${d.key}`} className="text-sm">
            <span className={`mr-2 text-[11px] font-semibold uppercase ${TONE[d.change]}`}>{d.change}</span>
            <span className="font-medium">{d.title}</span> <span className="font-mono text-xs text-muted">{d.key}</span>
            {d.section && <span className="ml-2 text-xs text-muted">in {d.section}</span>}
            {d.fields?.length ? <div className="mt-2"><Changes fields={d.fields} /></div> : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Changes({ fields }: { fields: FieldChange[] }) {
  return (
    <table className="w-full table-fixed text-xs">
      <thead><tr className="text-left text-muted"><th className="w-40 py-1 pr-2 font-medium">Field</th><th className="py-1 pr-2 font-medium">Before</th><th className="py-1 font-medium">After</th></tr></thead>
      <tbody>
        {fields.map((f) => (
          <tr key={f.path} className="align-top">
            <td className="py-1 pr-2 font-mono">{f.path}</td>
            <td className="py-1 pr-2"><pre className="whitespace-pre-wrap break-words rounded bg-bad/5 p-1 text-bad">{show(f.before)}</pre></td>
            <td className="py-1"><pre className="whitespace-pre-wrap break-words rounded bg-ok/5 p-1 text-ok">{show(f.after)}</pre></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
