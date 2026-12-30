import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ModalForm } from '@/components/modal';
import { ApiError, Badge, Card, Chip, Empty, Field, fmtDate, PageHeader, Table, Td } from '@/components/ui';
import { inputCls, smallButtonCls, smallGhostCls } from '@/components/styles';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { Baseline } from '@/lib/types';
import { calculateBaseline, decideBaseline } from '../../actions';

export const metadata = { title: 'Baselines' };

interface AssetLite { id: string; assetTag: string; name: string; equipmentType: string; parameters: { key: string; unit: string }[] }
interface Comparison {
  baselineId: string; comparable: boolean; reason?: string; unit: string | null; note?: string; meanShiftSigma?: number | null;
  rows?: { statistic: string; baseline: number; current: number; difference: number; percent: number | null }[];
  current?: Baseline['statistics']; dataQuality: Baseline['dataQuality'];
}

const n = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? +v.toFixed(3) : '—');
const MODES = ['running', 'running_occupied', 'running_unoccupied', 'start_up', 'off'];

export default async function BaselinesPage(props: PageProps<'/assets/[id]/baselines'>) {
  const { id } = await props.params;
  const sp = await props.searchParams;
  const session = await requireSession();
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const [asset, list] = await Promise.all([api<AssetLite>(`/api/asset/v1/assets/${id}`), api<Baseline[]>(`/api/monitoring/v1/assets/${id}/baselines`)]);
  if (!asset.ok) return <><PageHeader title="Baselines" /><ApiError result={asset} what="asset" /></>;
  const a = asset.data;
  const cmpId = typeof sp.compare === 'string' ? sp.compare : null;
  const cmpFrom = typeof sp.from === 'string' ? sp.from : null;
  const cmpTo = typeof sp.to === 'string' ? sp.to : null;
  const comparison = cmpId && cmpFrom && cmpTo
    ? await api<Comparison>(`/api/monitoring/v1/baselines/${cmpId}/compare?from=${encodeURIComponent(new Date(cmpFrom).toISOString())}&to=${encodeURIComponent(new Date(cmpTo).toISOString())}`)
    : null;
  const baselines = list.ok ? list.data : [];
  return (
    <>
      <PageHeader
        title={`Baselines · ${a.assetTag}`}
        subtitle={<>Statistics of this asset&apos;s own telemetry over periods an engineer chose. A baseline is used by rules only after a second engineer approves it. <Link className="text-brand hover:underline" href={`/assets/${a.id}`}>Back to the asset</Link></>}
      />
      <div role="note" className="mb-6 rounded-lg border border-line bg-inset p-3 text-sm">
        A baseline describes how this unit behaved in the chosen period; it is not an engineering limit. Only GOOD readings are used (and, with &ldquo;running only&rdquo;, only while run status was true). The approving engineer judges whether the period, the sample count and the exclusions are representative.
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Baselines" className="xl:col-span-2" action={engineer ? (
          <ModalForm wide triggerLabel="Add New Baseline" triggerClassName={smallGhostCls} title="Add New Baseline" description="Calculated from this asset's own GOOD readings in the period you choose. A second engineer approves it before rules use it." action={calculateBaseline.bind(null, a.id)} submitLabel="Calculate">
              <Field label="Parameter">
                <select name="parameterKey" required className={inputCls}>{a.parameters.map((p) => <option key={p.key} value={p.key}>{p.key} ({p.unit})</option>)}</select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Kind">
                  <select name="kind" className={inputCls}><option value="COMMISSIONING">Commissioning</option><option value="POST_MAINTENANCE">After maintenance</option><option value="HISTORICAL">Historical</option></select>
                </Field>
                <Field label="Operating mode" hint="Leave empty for all running periods">
                  <input name="operatingMode" list="baseline-modes" className={inputCls} />
                  <datalist id="baseline-modes">{MODES.map((m) => <option key={m} value={m} />)}</datalist>
                </Field>
                <Field label="From"><input type="datetime-local" name="from" required className={inputCls} /></Field>
                <Field label="To"><input type="datetime-local" name="to" required className={inputCls} /></Field>
              </div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="runningOnly" defaultChecked /> Running only (samples while run status was true)</label>
              <Field label="Assurance record (after maintenance only)"><input name="assuranceRecordId" className={inputCls} /></Field>
              <Field label="Why this period represents normal operation"><textarea name="rationale" required minLength={10} rows={3} className={inputCls} /></Field>
          </ModalForm>
        ) : undefined}>
          {!list.ok ? <ApiError result={list} what="baselines" /> : baselines.length === 0 ? <Empty>No baselines yet.</Empty> : (
            <Table head={['Parameter', 'Mode', 'Kind', 'Version', 'Period', 'Samples', 'Mean ± SD', 'P05 – P95', 'Decision']}>
              {baselines.map((b) => (
                <tr key={b.id}>
                  <Td className="font-mono text-xs">{b.parameterKey}</Td>
                  <Td className="text-xs">{b.operatingMode ?? 'any'}{b.runningOnly ? ' · running only' : ''}</Td>
                  <Td><Chip>{b.kind.replaceAll('_', ' ').toLowerCase()}</Chip></Td>
                  <Td>v{b.version} <Badge status={b.status} /></Td>
                  <Td className="text-xs">{fmtDate(b.periodFrom)} – {fmtDate(b.periodTo)}</Td>
                  <Td className="text-xs">
                    {b.statistics.sampleCount}
                    <details><summary className="cursor-pointer text-muted">quality</summary>
                      <p>{b.dataQuality.total} in period: {b.dataQuality.good} good, {b.dataQuality.uncertain} uncertain, {b.dataQuality.bad} bad; excluded {b.dataQuality.excludedNotRunning} not running, {b.dataQuality.excludedRunUnknown} run status unknown</p>
                      <p className="mt-1">Rationale: {b.rationale}</p>
                      <p className="mt-1 font-mono">sha256 {b.contentSha256.slice(0, 16)}…</p>
                    </details>
                  </Td>
                  <Td className="text-xs">{n(b.statistics.mean)} ± {n(b.statistics.stdDev)} {b.unit ?? ''}</Td>
                  <Td className="text-xs">{n(b.statistics.p05)} – {n(b.statistics.p95)}</Td>
                  <Td className="text-xs">
                    {b.status === 'IN_REVIEW' && engineer && b.calculatedBy !== session.userId ? (
                      <div className="flex flex-col gap-1">
                        <ActionForm action={decideBaseline.bind(null, a.id, b.id, 'APPROVED')} submitLabel="Approve" submitClassName={smallButtonCls} className="flex gap-1">
                          <input name="comment" placeholder="Comment" className={`${inputCls} py-1 text-xs`} />
                        </ActionForm>
                        <ActionForm action={decideBaseline.bind(null, a.id, b.id, 'REJECTED')} submitLabel="Reject" submitClassName={smallGhostCls} />
                      </div>
                    ) : b.status === 'IN_REVIEW' ? <span className="text-muted">awaiting a second engineer</span> : b.decidedAt ? <>by {b.decidedBy?.slice(0, 8)} {fmtDate(b.decidedAt)}</> : '—'}
                    {(b.status === 'APPROVED' || b.status === 'IN_REVIEW') && <p className="mt-1"><a className="text-brand hover:underline" href={`#compare-${b.id}`}>compare…</a></p>}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>


        <Card title="Compare a Period with a Baseline">
          {baselines.filter((b) => b.status === 'APPROVED' || b.status === 'IN_REVIEW').length === 0 ? <Empty>No baseline to compare with.</Empty> : (
            <form method="get" className="space-y-3">
              <Field label="Baseline">
                <select name="compare" defaultValue={cmpId ?? undefined} className={inputCls}>
                  {baselines.filter((b) => b.status === 'APPROVED' || b.status === 'IN_REVIEW').map((b) => <option key={b.id} id={`compare-${b.id}`} value={b.id}>{b.parameterKey} {b.operatingMode ?? ''} v{b.version} ({b.status.toLowerCase()})</option>)}
                </select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="From"><input type="datetime-local" name="from" required defaultValue={cmpFrom ?? undefined} className={inputCls} /></Field>
                <Field label="To"><input type="datetime-local" name="to" required defaultValue={cmpTo ?? undefined} className={inputCls} /></Field>
              </div>
              <button type="submit" className={smallButtonCls}>Compare</button>
            </form>
          )}
          {comparison && (!comparison.ok ? <ApiError result={comparison} what="comparison" /> : !comparison.data.comparable ? (
            <p className="mt-3 text-sm text-muted">Not comparable: {comparison.data.reason}</p>
          ) : (
            <div className="mt-4 space-y-2">
              <Table head={['Statistic', 'Baseline', 'Period', 'Difference', '%']}>
                {(comparison.data.rows ?? []).map((r) => <tr key={r.statistic}><Td className="font-mono text-xs">{r.statistic}</Td><Td>{n(r.baseline)}</Td><Td>{n(r.current)}</Td><Td>{n(r.difference)}</Td><Td>{r.percent === null ? '—' : `${n(r.percent)}%`}</Td></tr>)}
              </Table>
              <p className="text-xs text-muted">Mean shift: {comparison.data.meanShiftSigma == null ? '—' : `${n(comparison.data.meanShiftSigma)} baseline standard deviations`} · {comparison.data.current?.sampleCount} samples in the period. {comparison.data.note} Descriptive only: whether the difference matters is decided by approved rules and engineers.</p>
            </div>
          ))}
        </Card>
      </div>
    </>
  );
}
