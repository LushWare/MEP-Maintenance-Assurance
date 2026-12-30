import { GitCompare, LineChart } from 'lucide-react';
import { AssetTabs } from '@/components/asset-tabs';
import { TimeAgo } from '@/components/condition-ui';
import { ActionForm } from '@/components/action-form';
import { ModalForm } from '@/components/modal';
import { ApiError, Badge, Card, Empty, Field, PageHeader } from '@/components/ui';
import { inputCls, smallButtonCls, smallGhostCls } from '@/components/styles';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { paramWords, unitWords } from '@/lib/criteria-words';
import type { Baseline } from '@/lib/types';
import { calculateBaseline, decideBaseline } from '../../actions';

export const metadata = { title: 'Normal Readings' };

interface AssetLite { id: string; assetTag: string; name: string; equipmentType: string; parameters: { key: string; unit: string }[] }
interface Comparison {
  baselineId: string; comparable: boolean; reason?: string; unit: string | null; note?: string; meanShiftSigma?: number | null;
  rows?: { statistic: string; baseline: number; current: number; difference: number; percent: number | null }[];
  current?: Baseline['statistics']; dataQuality: Baseline['dataQuality'];
}

const n = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? +v.toFixed(3) : '—');
const MODES = ['running', 'running_occupied', 'running_unoccupied', 'start_up', 'off'];
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
const fmtDay = (v: string) => new Date(v).toLocaleDateString();
const toLocal = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const KIND: Record<string, string> = { COMMISSIONING: 'after commissioning', POST_MAINTENANCE: 'after maintenance', HISTORICAL: 'past period' };
const STATUS: Record<string, string> = { IN_REVIEW: 'Waiting for approval', APPROVED: 'In use', REJECTED: 'Turned down', SUPERSEDED: 'Replaced', DRAFT: 'Draft' };
const STAT: Record<string, string> = { mean: 'Average', p50: 'Middle value', p05: 'Low end', p95: 'High end', stdDev: 'Spread', min: 'Lowest', max: 'Highest' };

export default async function BaselinesPage(props: PageProps<'/assets/[id]/baselines'>) {
  const { id } = await props.params;
  const sp = await props.searchParams;
  const session = await requireSession();
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const [asset, list] = await Promise.all([api<AssetLite>(`/api/asset/v1/assets/${id}`), api<Baseline[]>(`/api/monitoring/v1/assets/${id}/baselines`)]);
  if (!asset.ok) return <><PageHeader title="Normal Readings" /><ApiError result={asset} what="equipment" /></>;
  const a = asset.data;
  const cmpId = typeof sp.compare === 'string' ? sp.compare : null;
  const cmpFrom = typeof sp.from === 'string' ? sp.from : null;
  const cmpTo = typeof sp.to === 'string' ? sp.to : null;
  const comparison = cmpId && cmpFrom && cmpTo
    ? await api<Comparison>(`/api/monitoring/v1/baselines/${cmpId}/compare?from=${encodeURIComponent(new Date(cmpFrom).toISOString())}&to=${encodeURIComponent(new Date(cmpTo).toISOString())}`)
    : null;
  const baselines = list.ok ? list.data : [];
  const pw = (k: string) => cap(paramWords(k));
  const comparable = baselines.filter((b) => b.status === 'APPROVED' || b.status === 'IN_REVIEW');
  return (
    <>
      <PageHeader
        title={a.name}
        subtitle={<span className="flex flex-wrap items-center gap-x-3"><span>{a.equipmentType}</span><span className="font-mono text-xs text-subtle">{a.assetTag}</span></span>}
      />
      <AssetTabs id={a.id} current="baselines" />
      <div className="space-y-6">
        <Card title="What Is Normal for This Equipment" icon={LineChart} action={engineer ? (
          <ModalForm wide triggerLabel="Add New Baseline" triggerClassName={smallGhostCls} title="Add New Baseline" description="Pick a period when the equipment was working well. Its own good readings from that period become “normal”. A second engineer approves it before checks use it." action={calculateBaseline.bind(null, a.id)} submitLabel="Work it out">
            <Field label="Reading"><select name="parameterKey" required className={inputCls}>{a.parameters.map((p) => <option key={p.key} value={p.key}>{pw(p.key)} ({unitWords(p.unit)})</option>)}</select></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="What kind of period?"><select name="kind" className={inputCls}><option value="COMMISSIONING">Just after commissioning</option><option value="POST_MAINTENANCE">Just after maintenance</option><option value="HISTORICAL">A normal past period</option></select></Field>
              <Field label="Only while" hint="Optional, e.g. running">
                <input name="operatingMode" list="baseline-modes" className={inputCls} />
                <datalist id="baseline-modes">{MODES.map((m) => <option key={m} value={m} />)}</datalist>
              </Field>
              <Field label="From"><input type="datetime-local" name="from" required className={inputCls} /></Field>
              <Field label="To"><input type="datetime-local" name="to" required className={inputCls} /></Field>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="runningOnly" defaultChecked /> Only use readings taken while it was running</label>
            <Field label="Why is this period normal?"><textarea name="rationale" required minLength={10} rows={3} className={inputCls} /></Field>
            <details><summary className="cursor-pointer text-xs text-brand">Link to a maintenance record (after maintenance only)</summary><div className="mt-2"><Field label="Maintenance record id"><input name="assuranceRecordId" className={inputCls} /></Field></div></details>
          </ModalForm>
        ) : undefined}>
          <p className="mb-4 text-sm text-soft">How this particular unit usually behaves, worked out from its own readings. It helps spot when it drifts away from its usual self. It is not a limit: limits come from the manufacturer&apos;s data.</p>
          {!list.ok ? <ApiError result={list} what="baselines" /> : baselines.length === 0 ? <Empty>Nothing worked out yet.</Empty> : (
            <ul className="grid gap-3 lg:grid-cols-2">
              {baselines.map((b) => {
                const u = unitWords(b.unit ?? '');
                const q = b.dataQuality;
                return (
                  <li key={b.id} className={`rounded-xl border border-line p-4 ${b.status === 'SUPERSEDED' || b.status === 'REJECTED' ? 'opacity-60' : ''}`}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-medium">{pw(b.parameterKey)}</p>
                        <p className="text-xs text-muted">{b.operatingMode ? `While ${b.operatingMode.replaceAll('_', ' ')}` : b.runningOnly ? 'While running' : 'Any time'} · {KIND[b.kind] ?? b.kind.toLowerCase()} · version {b.version}</p>
                      </div>
                      <Badge status={b.status} label={STATUS[b.status] ?? b.status.toLowerCase()} />
                    </div>
                    <p className="mt-3 text-2xl font-semibold tabular-nums">{n(b.statistics.mean)} <span className="text-sm font-normal text-muted">{u} on average</span></p>
                    <p className="text-sm text-soft">Most readings between {n(b.statistics.p05)} and {n(b.statistics.p95)} {u}</p>
                    <p className="mt-2 text-xs text-muted">From {b.statistics.sampleCount} good readings, {fmtDay(b.periodFrom)} to {fmtDay(b.periodTo)}</p>
                    <details className="mt-2 text-xs text-muted">
                      <summary className="cursor-pointer text-brand">More detail</summary>
                      <p className="mt-1">Lowest {n(b.statistics.min)}, highest {n(b.statistics.max)}, spread ±{n(b.statistics.stdDev)} {u}.</p>
                      <p className="mt-1">{q.total} readings in the period: {q.good} good, {q.uncertain} uncertain, {q.bad} poor. Left out: {q.excludedNotRunning} while not running, {q.excludedRunUnknown} with running state unknown.</p>
                      <p className="mt-1">Why this period: {b.rationale}</p>
                    </details>
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs">
                      {b.status === 'IN_REVIEW' && engineer && b.calculatedBy !== session.userId ? (
                        <>
                          <ActionForm action={decideBaseline.bind(null, a.id, b.id, 'APPROVED')} submitLabel="Approve" submitClassName={smallButtonCls} />
                          <ModalForm triggerLabel="Turn down" plusIcon={false} triggerClassName={smallGhostCls} title="Turn Down This Baseline" action={decideBaseline.bind(null, a.id, b.id, 'REJECTED')} submitLabel="Turn down">
                            <Field label="Why?" hint="Optional"><input name="comment" className={inputCls} /></Field>
                          </ModalForm>
                        </>
                      ) : b.status === 'IN_REVIEW' ? <span className="text-muted">Waiting for a second engineer to approve</span> : b.decidedAt ? <span className="text-muted">{STATUS[b.status] ?? b.status.toLowerCase()} <TimeAgo at={b.decidedAt} /></span> : null}
                      {(b.status === 'APPROVED' || b.status === 'IN_REVIEW') && <a className="ml-auto text-brand hover:underline" href={`?compare=${b.id}#compare`}>Compare with now</a>}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <div id="compare">
          <Card title="Compare a Recent Period" icon={GitCompare}>
            {comparable.length === 0 ? <Empty>Nothing to compare with yet.</Empty> : (
              <form method="get" className="flex flex-wrap items-end gap-3">
                <Field label="Normal readings">
                  <select name="compare" defaultValue={cmpId ?? undefined} className={inputCls}>
                    {comparable.map((b) => <option key={b.id} value={b.id}>{pw(b.parameterKey)}{b.operatingMode ? ` (${b.operatingMode.replaceAll('_', ' ')})` : ''}, version {b.version}</option>)}
                  </select>
                </Field>
                <Field label="From"><input type="datetime-local" name="from" required defaultValue={cmpFrom ?? toLocal(new Date(Date.now() - 7 * 86_400_000))} className={inputCls} /></Field>
                <Field label="To"><input type="datetime-local" name="to" required defaultValue={cmpTo ?? toLocal(new Date())} className={inputCls} /></Field>
                <button type="submit" className={smallButtonCls}>Compare</button>
              </form>
            )}
            {comparison && (!comparison.ok ? <div className="mt-3"><ApiError result={comparison} what="comparison" /></div> : !comparison.data.comparable ? (
              <p className="mt-3 text-sm text-muted">Can&apos;t compare: {comparison.data.reason}</p>
            ) : (
              <div className="mt-4">
                <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {(comparison.data.rows ?? []).map((r) => (
                    <li key={r.statistic} className="rounded-xl border border-line p-3">
                      <p className="text-xs text-muted">{STAT[r.statistic] ?? r.statistic}</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums">{n(r.current)} <span className="text-xs font-normal text-muted">now</span></p>
                      <p className="text-xs text-soft">normally {n(r.baseline)} · {r.difference >= 0 ? '+' : ''}{n(r.difference)}{r.percent === null ? '' : ` (${r.percent >= 0 ? '+' : ''}${n(r.percent)}%)`}</p>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs text-muted">From {comparison.data.current?.sampleCount} readings in the period. {comparison.data.note} This only shows the difference; whether it matters is decided by approved checks and engineers.</p>
              </div>
            ))}
          </Card>
        </div>
      </div>
    </>
  );
}
