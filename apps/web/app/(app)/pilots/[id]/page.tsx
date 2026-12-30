import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { Classification, PilotStatus, type PilotRow } from '@/components/pilot-ui';
import { ApiError, Badge, Card, Empty, Field, fmtDate, ghostButtonCls, inputCls, PageHeader, smallGhostCls, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { activatePilot, decideReview, prepareReview, setPilotStatus, snapshotKpis } from '../actions';

interface ChecklistItem { key: string; scope: 'TENANT' | 'ASSET'; assetId: string | null; label: string; status: 'PASS' | 'WARNING' | 'GAP' | 'UNAVAILABLE'; blocking: boolean; detail: string; gaps?: string[] }
interface Checklist { status: string; at: string; items: ChecklistItem[]; blockingGaps: number; warnings: number; sha256: string }
interface Kpi { key: string; group: string; label: string; status: 'MEASURED' | 'NOT_MEASURED'; value: number | null; unit: string; numerator: number | null; denominator: number | null; reason?: string; classification: string; target: { target: number; comparator: string; met: boolean | null } | null }
interface KpiView { window: { from: string; to: string }; dataClassification: string; kpis: Kpi[]; sources: Record<string, boolean> }
interface PilotDetail extends PilotRow {
  events: { id: string; kind: string; fromStatus: string | null; toStatus: string | null; actorId: string; reason: string | null; occurredAt: string }[];
  kpiSnapshots: { id: string; windowFrom: string; windowTo: string; dataClassification: string; computedAt: string; sha256: string }[];
}
interface RunRow { id: string; scenarioKey: string; title: string; status: string; passed: number; failed: number; dataClassification: string; finishedAt: string }

const fmtKpi = (k: Kpi) => (k.value === null ? '—' : k.unit === 'ratio' ? `${(k.value * 100).toFixed(1)} %` : `${+k.value.toFixed(2)} ${k.unit}`);
const toLocalInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export default async function PilotPage(props: PageProps<'/pilots/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const p = encodeURIComponent(id);
  const [pilot, checklist, kpis, runs] = await Promise.all([
    api<PilotDetail>(`/api/assurance/v1/pilots/${p}`),
    api<Checklist>(`/api/assurance/v1/pilots/${p}/checklist`),
    api<KpiView>(`/api/assurance/v1/pilots/${p}/kpis`),
    api<RunRow[]>(`/api/assurance/v1/validation-runs?pilotId=${p}`),
  ]);
  if (!pilot.ok) return <ApiError result={pilot} what="pilot" />;
  const d = pilot.data;
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const canPrepare = hasRole(session, 'HVAC_ENGINEER', 'MAINTENANCE_SUPERVISOR');
  const canManage = hasRole(session, 'FACILITY_MANAGER', 'HVAC_ENGINEER', 'SYSTEM_ADMIN');
  const canSnapshot = hasRole(session, 'HVAC_ENGINEER', 'FACILITY_MANAGER', 'SYSTEM_ADMIN');
  const latest = d.reviews[0];
  const now = new Date();

  return (
    <>
      <PageHeader
        title={`${d.code} · ${d.name}`}
        subtitle={<span className="flex flex-wrap items-center gap-2"><PilotStatus status={d.status} /><Classification value={d.dataClassification} /><span>{d.kind}</span><span>{d.assetIds.length} asset(s)</span>{d.startsOn && <span>since {fmtDate(d.startsOn)}</span>}</span>}
        action={<Link href="/pilots" className={ghostButtonCls}>All pilots</Link>}
      />
      {d.dataClassification !== 'ACTUAL' && <p className="mb-4 rounded-md bg-raised p-3 text-sm text-muted">This deployment&apos;s data is {d.dataClassification}. Its KPIs and validation runs show how the platform behaves; they are not pilot performance and are never reported as such.</p>}
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card title="Engineering Commissioning Checklist" action={checklist.ok ? <span className="text-xs text-muted">computed {fmtDate(checklist.data.at)} · {checklist.data.blockingGaps} blocking · {checklist.data.warnings} warning(s)</span> : undefined}>
            {!checklist.ok ? <ApiError result={checklist} what="checklist" /> : (
              <Table head={['Item', 'Scope', 'Status', 'Detail']}>
                {checklist.data.items.map((i) => (
                  <tr key={`${i.assetId}|${i.key}`}>
                    <Td className="text-sm">{i.label}{i.blocking && i.status !== 'PASS' && <div className="text-xs font-semibold text-bad">blocks activation</div>}</Td>
                    <Td className="text-xs">{i.scope === 'TENANT' ? 'tenant' : <Link href={`/assets/${i.assetId}`} className="font-mono hover:underline">{i.assetId?.slice(0, 8)}</Link>}</Td>
                    <Td><Badge status={i.status} /></Td>
                    <Td className="text-xs">{i.detail}{i.gaps && i.gaps.length > 0 && <ul className="mt-1 list-disc pl-4 text-muted">{i.gaps.slice(0, 8).map((g) => <li key={g}>{g}</li>)}</ul>}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>

          <Card title="KPIs" action={kpis.ok ? <span className="text-xs text-muted">{fmtDate(kpis.data.window.from)} to {fmtDate(kpis.data.window.to)}</span> : undefined}>
            {!kpis.ok ? <ApiError result={kpis} what="KPIs" /> : (
              <>
                {Object.entries(kpis.data.sources).some(([, v]) => !v) && <p className="mb-2 text-sm text-bad">Not every source answered: {Object.entries(kpis.data.sources).filter(([, v]) => !v).map(([k]) => k).join(', ')}. Their KPIs are NOT MEASURED.</p>}
                <Table head={['KPI', 'Value', 'Basis', 'Target', 'Data']}>
                  {kpis.data.kpis.map((k) => (
                    <tr key={k.key}>
                      <Td className="text-sm">{k.label}<div className="text-xs text-subtle">{k.group}</div></Td>
                      <Td>{k.status === 'MEASURED' ? fmtKpi(k) : <Badge status="NOT_MEASURED" />}</Td>
                      <Td className="text-xs">{k.status === 'MEASURED' ? (k.numerator !== null ? `${k.numerator} / ${k.denominator}` : `n = ${k.denominator ?? '—'}`) : k.reason}</Td>
                      <Td className="text-xs">{k.target ? `${k.target.comparator === 'GTE' ? '≥' : '≤'} ${k.target.target} ${k.target.met === null ? '' : k.target.met ? '(met)' : '(not met)'}` : 'none agreed'}</Td>
                      <Td><Classification value={k.classification} /></Td>
                    </tr>
                  ))}
                </Table>
              </>
            )}
            {d.kpiSnapshots.length > 0 && (
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer font-medium">Snapshots ({d.kpiSnapshots.length})</summary>
                <ul className="mt-2 space-y-1 text-xs">{d.kpiSnapshots.map((s) => <li key={s.id}>{fmtDate(s.computedAt)}: {fmtDate(s.windowFrom)} to {fmtDate(s.windowTo)} · {s.dataClassification} · <span className="font-mono">{s.sha256.slice(0, 16)}…</span></li>)}</ul>
              </details>
            )}
            {canSnapshot && (
              <ActionForm action={snapshotKpis.bind(null, d.id)} submitLabel="Store snapshot" submitClassName={smallGhostCls} className="mt-3 flex flex-wrap items-end gap-2">
                <Field label="From"><input name="from" type="datetime-local" required defaultValue={toLocalInput(new Date(now.getTime() - 7 * 86_400_000))} className={inputCls} /></Field>
                <Field label="To"><input name="to" type="datetime-local" required defaultValue={toLocalInput(now)} className={inputCls} /></Field>
              </ActionForm>
            )}
          </Card>

          <Card title="Validation Runs on This Deployment">
            {!runs.ok ? <ApiError result={runs} what="validation runs" /> : runs.data.length === 0 ? <Empty>No run recorded against this deployment.</Empty> : (
              <Table head={['Scenario', 'Status', 'Checks', 'Data', 'Finished']}>
                {runs.data.slice(0, 20).map((r) => (
                  <tr key={r.id}><Td className="text-sm">{r.scenarioKey}<div className="text-xs text-muted">{r.title}</div></Td><Td><Badge status={r.status} /></Td><Td>{r.passed} / {r.passed + r.failed}</Td><Td><Classification value={r.dataClassification} /></Td><Td className="text-xs">{fmtDate(r.finishedAt)}</Td></tr>
                ))}
              </Table>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Commissioning Sign-Off">
            {d.reviews.length === 0 ? <Empty>No review prepared.</Empty> : (
              <ul className="divide-y divide-line text-sm">
                {d.reviews.map((r, idx) => (
                  <li key={r.id} className="py-3 first:pt-0">
                    <div className="flex items-center gap-2"><Badge status={r.decision ?? 'PENDING_REVIEW'} /><span className="text-xs text-muted">{fmtDate(r.preparedAt)} · {r.blockingGaps} gap(s) · <span className="font-mono">{r.checklistSha256.slice(0, 12)}</span></span></div>
                    {r.note && <p className="mt-1 text-xs">{r.note}</p>}
                    {r.decisionComment && <p className="mt-1 text-xs text-muted">{r.decisionComment} ({fmtDate(r.decidedAt)})</p>}
                    {idx === 0 && !r.decision && (canPrepare || engineer) && (
                      r.preparedBy === session.userId ? <p className="mt-1 text-xs text-muted">Another HVAC engineer decides this review (you prepared it).</p> : (
                        <ActionForm action={decideReview.bind(null, d.id, r.id)} submitLabel="Record decision" submitClassName={smallGhostCls} className="mt-2 space-y-1">
                          <select name="decision" className={inputCls}>{engineer && r.blockingGaps === 0 && <option value="APPROVED">Approve</option>}<option value="REJECTED">Reject</option></select>
                          <textarea name="comment" required minLength={10} rows={2} className={inputCls} placeholder="What you reviewed and why" />
                        </ActionForm>
                      )
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canPrepare && d.status !== 'ACTIVE' && d.status !== 'CLOSED' && (
              <ActionForm action={prepareReview.bind(null, d.id)} submitLabel="Prepare review from the checklist now" submitClassName={smallGhostCls} className="mt-3 space-y-1">
                <textarea name="note" rows={2} className={inputCls} placeholder="Note (optional)" />
              </ActionForm>
            )}
          </Card>
          {canManage && (
            <Card title="Status">
              {d.status === 'COMMISSIONING' && (
                <ActionForm action={activatePilot.bind(null, d.id)} submitLabel="Activate" className="space-y-2">
                  <p className="text-xs text-muted">Needs the newest review APPROVED and the checklist unchanged since.{latest?.decision !== 'APPROVED' && ' The newest review is not approved.'}</p>
                  <input name="reason" required minLength={10} className={inputCls} placeholder="Reason" />
                </ActionForm>
              )}
              {d.status !== 'CLOSED' && (
                <ActionForm action={setPilotStatus.bind(null, d.id)} submitLabel="Change status" submitClassName={smallGhostCls} className="mt-3 space-y-1">
                  <select name="status" className={inputCls}>{(d.status === 'ACTIVE' ? ['SUSPENDED', 'CLOSED'] : d.status === 'SUSPENDED' ? ['CLOSED'] : d.status === 'COMMISSIONING' ? ['PLANNING', 'CLOSED'] : ['COMMISSIONING', 'CLOSED']).map((x) => <option key={x}>{x}</option>)}</select>
                  <input name="reason" required minLength={10} className={inputCls} placeholder="Reason" />
                </ActionForm>
              )}
            </Card>
          )}
          <Card title="History">
            <ol className="space-y-2 text-xs">
              {d.events.map((e) => <li key={e.id}><span className="font-semibold">{e.kind.replaceAll('_', ' ').toLowerCase()}</span>{e.toStatus && e.fromStatus !== e.toStatus ? ` → ${e.toStatus}` : ''} · {fmtDate(e.occurredAt)}{e.reason && <div className="text-muted">{e.reason}</div>}</li>)}
            </ol>
          </Card>
        </div>
      </div>
    </>
  );
}
