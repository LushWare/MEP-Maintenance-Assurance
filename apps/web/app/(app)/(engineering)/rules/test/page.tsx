import { Fragment } from 'react';
import Link from 'next/link';
import { ApiError, Badge, Card, Empty, Field, fmtDate, PageHeader, Table, Td } from '@/components/ui';
import { inputCls, smallButtonCls } from '@/components/styles';
import { api } from '@/lib/api';
import { orgAssets } from '@/lib/org';
import { hasRole, requireSession } from '@/lib/session';

export const metadata = { title: 'Rule Test Against History' };

interface RuleRow { id: string; ruleKey: string; name: string; scope: string; versions: { id: string; version: string; status: string }[] }
interface AssetRow { id: string; assetTag: string; name: string; equipmentType: string }
interface Replay {
  ruleKey: string; ruleVersion: string; versionStatus: string; scope: string; from: string; to: string; stepSeconds: number; steps: number;
  outcomes: Record<string, number>;
  changes: { at: string; outcome: string; phase: string; transition: string; mode: string; severity: string | null }[];
  episodes: { pendingSince: string; raisedAt: string | null; clearedAt: string | null; maxSeverity: string | null }[];
  abandonedPending: number; notEvaluable: { reason: string; count: number }[]; notes: string[];
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

export default async function RuleTestPage(props: PageProps<'/rules/test'>) {
  const session = await requireSession();
  const sp = await props.searchParams;
  const f = { version: one(sp.version), assetId: one(sp.assetId), from: one(sp.from), to: one(sp.to), step: one(sp.step) || '300' };
  if (!hasRole(session, 'HVAC_ENGINEER')) return <><PageHeader title="Rule Test Against History" /><Empty>Testing rules is for HVAC engineers.</Empty></>;
  const [rules, assets] = await Promise.all([api<RuleRow[]>('/api/monitoring/v1/rules'), orgAssets()]);
  const run = f.version && f.assetId && f.from && f.to
    ? await api<Replay>(`/api/monitoring/v1/rule-versions/${f.version}/test`, { method: 'POST', body: { assetId: f.assetId, from: new Date(f.from).toISOString(), to: new Date(f.to).toISOString(), stepSeconds: Number(f.step) } })
    : null;
  return (
    <>
      <PageHeader
        title="Rule Test Against History"
        subtitle={<>Replays one rule version over a past period of one asset&apos;s telemetry with the live engine, operating mode, persistence and clear logic, and shows what it would have raised. Nothing is stored; unapproved versions can be tested before approval. <Link className="text-brand hover:underline" href="/rules">Back to rules</Link></>}
      />
      <Card>
        <form method="get" className="grid gap-3 md:grid-cols-5">
          <Field label="Rule version">
            <select name="version" defaultValue={f.version} required className={inputCls}>
              <option value="">Choose…</option>
              {rules.ok && rules.data.map((r) => r.versions.map((v) => <option key={v.id} value={v.id}>{r.ruleKey} v{v.version} ({r.scope.toLowerCase()}, {v.status.toLowerCase()})</option>))}
            </select>
          </Field>
          <Field label="Asset">
            <select name="assetId" defaultValue={f.assetId} required className={inputCls}>
              <option value="">Choose…</option>
              {assets.ok && assets.data.map((a) => <option key={a.id} value={a.id}>{a.assetTag} · {a.name} ({a.equipmentType})</option>)}
            </select>
          </Field>
          <Field label="From"><input type="datetime-local" name="from" defaultValue={f.from} required className={inputCls} /></Field>
          <Field label="To"><input type="datetime-local" name="to" defaultValue={f.to} required className={inputCls} /></Field>
          <Field label="Step (seconds)" hint="at most 5000 steps"><input type="number" name="step" min={60} max={86400} defaultValue={f.step} className={inputCls} /></Field>
          <div><button type="submit" className={smallButtonCls}>Run test</button></div>
        </form>
      </Card>
      {run && (!run.ok ? <div className="mt-6"><ApiError result={run} what="rule test" /></div> : (
        <div className="mt-6 grid gap-6 xl:grid-cols-2">
          <Card title={`${run.data.ruleKey} v${run.data.ruleVersion}`}>
            <p className="text-sm">{run.data.steps} evaluations from {fmtDate(run.data.from)} to {fmtDate(run.data.to)}, every {run.data.stepSeconds} s. Version <Badge status={run.data.versionStatus} /></p>
            <dl className="mt-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
              {Object.entries(run.data.outcomes).map(([k, v]) => <Fragment key={k}><dt className="text-muted">{k.replaceAll('_', ' ').toLowerCase()}</dt><dd>{v}</dd></Fragment>)}
              <dt className="text-muted">would raise</dt><dd>{run.data.episodes.length} anomaly(ies)</dd>
              <dt className="text-muted">pending, not raised</dt><dd>{run.data.abandonedPending} (shorter than the rule&apos;s persistence)</dd>
            </dl>
            <ul className="mt-3 list-disc pl-4 text-xs text-muted">{run.data.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </Card>
          <Card title="Anomalies It Would Have Raised">
            {run.data.episodes.length === 0 ? <Empty>None in this period.</Empty> : (
              <Table head={['Condition since', 'Raised', 'Cleared', 'Highest severity']}>
                {run.data.episodes.map((e) => <tr key={e.pendingSince}><Td className="text-xs">{fmtDate(e.pendingSince)}</Td><Td className="text-xs">{fmtDate(e.raisedAt)}</Td><Td className="text-xs">{e.clearedAt ? fmtDate(e.clearedAt) : 'still open at the end'}</Td><Td>{e.maxSeverity ? <Badge status={e.maxSeverity} /> : '—'}</Td></tr>)}
              </Table>
            )}
          </Card>
          <Card title="Why It Could Not Decide">
            {run.data.notEvaluable.length === 0 ? <Empty>Every step was decidable.</Empty> : (
              <Table head={['Reason', 'Steps']}>{run.data.notEvaluable.map((r) => <tr key={r.reason}><Td className="text-xs">{r.reason}</Td><Td>{r.count}</Td></tr>)}</Table>
            )}
          </Card>
          <Card title="Changes">
            {run.data.changes.length === 0 ? <Empty>No changes.</Empty> : (
              <Table head={['Time', 'Outcome', 'Phase', 'Transition', 'Mode']}>
                {run.data.changes.slice(0, 200).map((c) => <tr key={c.at}><Td className="text-xs">{fmtDate(c.at)}</Td><Td><Badge status={c.outcome} /></Td><Td className="text-xs">{c.phase}</Td><Td className="text-xs">{c.transition}</Td><Td className="text-xs">{c.mode}</Td></tr>)}
              </Table>
            )}
          </Card>
        </div>
      ))}
    </>
  );
}
