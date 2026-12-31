import { ArrowDown, ArrowUp, Equal, GitCompare, LineChart } from 'lucide-react';
import { AssetTabs } from '@/components/asset-tabs';
import { TimeAgo } from '@/components/condition-ui';
import { ActionForm } from '@/components/action-form';
import { ModalForm } from '@/components/modal';
import { ApiError, Card, Chip, Empty, Field, PageHeader } from '@/components/ui';
import { inputCls, smallButtonCls, smallGhostCls } from '@/components/styles';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { unitWords } from '@/lib/criteria-words';
import { MODE_WORDS, modeWords, readingName as pw, readingValue as n } from '@/lib/equipment-words';
import type { Baseline } from '@/lib/types';
import { calculateBaseline, decideBaseline } from '../../actions';

export const metadata = { title: 'Normal Readings' };

interface AssetLite { id: string; assetTag: string; name: string; equipmentType: string; parameters: { key: string; unit: string }[] }
interface Comparison {
  baselineId: string; comparable: boolean; reason?: string; unit: string | null; operatingMode?: string | null;
  rows?: { statistic: string; baseline: number; current: number; difference: number; percent: number | null }[];
  current?: Baseline['statistics']; dataQuality: Baseline['dataQuality'];
}
interface History { records: { id: string; recordNumber: string; procedure: { title: string }; createdAt: string }[] }

const fmtDay = (v: string) => new Date(v).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const toLocal = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const KIND: Record<string, string> = { COMMISSIONING: 'just after commissioning', POST_MAINTENANCE: 'just after maintenance', HISTORICAL: 'a normal past period' };
const STATUS: Record<string, { label: string; tone: 'ok' | 'warn' | 'neutral' | 'bad' }> = {
  IN_REVIEW: { label: 'Waiting for approval', tone: 'warn' }, APPROVED: { label: 'In use', tone: 'ok' }, REJECTED: { label: 'Turned down', tone: 'bad' }, SUPERSEDED: { label: 'Replaced', tone: 'neutral' }, DRAFT: { label: 'Draft', tone: 'neutral' },
};
const STAT: Record<string, string> = { mean: 'Average', p50: 'Middle reading', p05: 'Low end', p95: 'High end', stdDev: 'How much it varies', min: 'Lowest', max: 'Highest' };
const PERIODS = [{ label: 'Last 24 hours', days: 1 }, { label: 'Last 7 days', days: 7 }, { label: 'Last 30 days', days: 30 }];
const when = (b: Pick<Baseline, 'operatingMode' | 'runningOnly'>) => (b.operatingMode ? modeWords(b.operatingMode) : b.runningOnly ? 'While running' : 'Any time');

export default async function BaselinesPage(props: PageProps<'/assets/[id]/baselines'>) {
  const { id } = await props.params;
  const sp = await props.searchParams;
  const session = await requireSession();
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const [asset, list, hist] = await Promise.all([
    api<AssetLite>(`/api/asset/v1/assets/${id}`),
    api<Baseline[]>(`/api/monitoring/v1/assets/${id}/baselines`),
    api<History>(`/api/assurance/v1/outcome-assurance/assets/${encodeURIComponent(id)}`),
  ]);
  if (!asset.ok) return <><PageHeader title="Normal Readings" /><ApiError result={asset} what="equipment" /></>;
  const a = asset.data;
  const baselines = list.ok ? list.data : [];
  const comparable = baselines.filter((b) => b.status === 'APPROVED' || b.status === 'IN_REVIEW');
  const cmpId = typeof sp.compare === 'string' ? sp.compare : null;
  const cmpFrom = typeof sp.from === 'string' ? sp.from : null;
  const cmpTo = typeof sp.to === 'string' ? sp.to : null;
  const comparison = cmpId && cmpFrom && cmpTo
    ? await api<Comparison>(`/api/monitoring/v1/baselines/${cmpId}/compare?from=${encodeURIComponent(new Date(cmpFrom).toISOString())}&to=${encodeURIComponent(new Date(cmpTo).toISOString())}`)
    : null;
  const cmpBaseline = baselines.find((b) => b.id === cmpId);
  const records = hist.ok ? hist.data.records : [];
  const now = new Date();
  const presetHref = (bid: string, days: number) => `?compare=${bid}&from=${encodeURIComponent(toLocal(new Date(now.getTime() - days * 86_400_000)))}&to=${encodeURIComponent(toLocal(now))}#compare`;

  // Per reading: the ones that count now, and older ones folded away.
  const keys = [...new Set(baselines.map((b) => b.parameterKey))];
  const current = (k: string) => baselines.filter((b) => b.parameterKey === k && (b.status === 'APPROVED' || b.status === 'IN_REVIEW' || b.status === 'DRAFT'));
  const older = (k: string) => baselines.filter((b) => b.parameterKey === k && (b.status === 'SUPERSEDED' || b.status === 'REJECTED'));

  const card = (b: Baseline) => {
    const u = unitWords(b.unit ?? '');
    const q = b.dataQuality;
    const s = STATUS[b.status] ?? { label: b.status.toLowerCase(), tone: 'neutral' as const };
    return (
      <li key={b.id} className={`rounded-xl border border-line p-4 ${b.status === 'SUPERSEDED' || b.status === 'REJECTED' ? 'opacity-70' : ''}`}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="text-sm text-muted">{when(b)}</p>
          <Chip tone={s.tone}>{s.label}</Chip>
        </div>
        <p className="mt-2 text-2xl font-semibold tabular-nums">{n(b.statistics.mean)} <span className="text-sm font-normal text-muted">{u} on average</span></p>
        <p className="text-sm text-soft">Usually between <b>{n(b.statistics.p05)}</b> and <b>{n(b.statistics.p95)}</b> {u}</p>
        <p className="mt-2 text-xs text-muted">Worked out from {b.statistics.sampleCount.toLocaleString()} good readings taken {KIND[b.kind] ?? 'in a past period'}, {fmtDay(b.periodFrom)} to {fmtDay(b.periodTo)}.</p>
        <details className="mt-2 text-xs text-muted">
          <summary className="cursor-pointer text-brand">More detail</summary>
          <p className="mt-1">Lowest {n(b.statistics.min)} {u}, highest {n(b.statistics.max)} {u}. It typically varies by about {n(b.statistics.stdDev)} {u}.</p>
          <p className="mt-1">Of {q.total.toLocaleString()} readings in that period, {q.good.toLocaleString()} were good{q.uncertain ? `, ${q.uncertain} uncertain` : ''}{q.bad ? `, ${q.bad} poor` : ''}.{q.excludedNotRunning + q.excludedRunUnknown > 0 ? ` ${(q.excludedNotRunning + q.excludedRunUnknown).toLocaleString()} were left out because it wasn’t running or that wasn’t known.` : ''}</p>
          <p className="mt-1">Why this period: {b.rationale}</p>
          <p className="mt-1">Version {b.version}</p>
        </details>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs">
          {b.status === 'IN_REVIEW' && engineer && b.calculatedBy !== session.userId ? (
            <>
              <ActionForm action={decideBaseline.bind(null, a.id, b.id, 'APPROVED')} submitLabel="Approve" submitClassName={smallButtonCls} />
              <ModalForm triggerLabel="Turn down" plusIcon={false} triggerClassName={smallGhostCls} title="Turn Down These Normal Readings" description="They won't be used by any check." action={decideBaseline.bind(null, a.id, b.id, 'REJECTED')} submitLabel="Turn down">
                <Field label="Why?" hint="Optional"><input name="comment" className={inputCls} /></Field>
              </ModalForm>
            </>
          ) : b.status === 'IN_REVIEW' ? <span className="text-muted">A second engineer needs to approve these</span> : b.decidedAt ? <span className="text-muted">{s.label} <TimeAgo at={b.decidedAt} /></span> : null}
          {(b.status === 'APPROVED' || b.status === 'IN_REVIEW') && <a className="ml-auto text-brand hover:underline" href={presetHref(b.id, 7)}>Compare with the last 7 days</a>}
        </div>
      </li>
    );
  };

  return (
    <>
      <PageHeader
        title={a.name}
        subtitle={<span className="flex flex-wrap items-center gap-x-3"><span>{a.equipmentType}</span><span className="text-xs text-subtle">Tag {a.assetTag}</span></span>}
      />
      <AssetTabs id={a.id} current="baselines" />
      <div className="space-y-6">
        <Card title="What Is Normal for This Equipment" icon={LineChart} action={engineer ? (
          <ModalForm wide triggerLabel="Work Out Normal Readings" triggerClassName={smallGhostCls} title="Work Out Normal Readings" description="Pick a time when the equipment was working well. Its own good readings from then become “normal”. A second engineer approves them before any check uses them." action={calculateBaseline.bind(null, a.id)} submitLabel="Work it out">
            <Field label="Which reading?"><select name="parameterKey" required className={inputCls}>{a.parameters.map((p) => <option key={p.key} value={p.key}>{pw(p.key)} ({unitWords(p.unit)})</option>)}</select></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="What was happening then?"><select name="kind" className={inputCls}><option value="COMMISSIONING">It had just been commissioned</option><option value="POST_MAINTENANCE">It had just been maintained</option><option value="HISTORICAL">A normal, trouble-free time</option></select></Field>
              <Field label="Only count readings while it is…">
                <select name="operatingMode" defaultValue="" className={inputCls}>
                  <option value="">Any state</option>
                  {Object.entries(MODE_WORDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              <Field label="From"><input type="datetime-local" name="from" required className={inputCls} /></Field>
              <Field label="To"><input type="datetime-local" name="to" required className={inputCls} /></Field>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="runningOnly" defaultChecked /> Leave out readings taken while it was switched off</label>
            <Field label="Why was it working well then?"><textarea name="rationale" required minLength={10} rows={3} className={inputCls} /></Field>
            {records.length > 0 && (
              <Field label="Which maintenance was it after?" hint="Only if it had just been maintained">
                <select name="assuranceRecordId" defaultValue="" className={inputCls}>
                  <option value="">None</option>
                  {records.map((r) => <option key={r.id} value={r.id}>{r.procedure.title}, {fmtDay(r.createdAt)}</option>)}
                </select>
              </Field>
            )}
          </ModalForm>
        ) : undefined}>
          <p className="mb-4 text-sm text-soft">How this unit usually behaves, worked out from its own readings when it was working well. It helps notice when it slowly drifts away from its usual self. It is not a limit: limits come from the manufacturer.</p>
          {!list.ok ? <ApiError result={list} what="normal readings" /> : keys.length === 0 ? <Empty>Nothing worked out yet.{engineer ? ' Press “Work Out Normal Readings” and pick a good period.' : ' An HVAC engineer can work these out.'}</Empty> : (
            <div className="space-y-6">
              {keys.map((k) => {
                const cur = current(k);
                const old = older(k);
                return (
                  <section key={k}>
                    <h3 className="mb-2 font-medium">{pw(k)}</h3>
                    {cur.length ? <ul className="grid gap-3 lg:grid-cols-2">{cur.map(card)}</ul> : <p className="text-sm text-muted">Nothing in use right now.</p>}
                    {old.length > 0 && (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-xs text-brand">{old.length} older or turned-down version{old.length === 1 ? '' : 's'}</summary>
                        <ul className="mt-2 grid gap-3 lg:grid-cols-2">{old.map(card)}</ul>
                      </details>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </Card>

        <div id="compare" className="scroll-mt-6">
          <Card title="How Is It Doing Lately?" icon={GitCompare}>
            {comparable.length === 0 ? <Empty>Once normal readings are worked out, you can compare a recent period with them here.</Empty> : (
              <>
                <p className="mb-3 text-sm text-soft">Pick a reading and a period to see how it compares with normal.</p>
                <form method="get" className="flex flex-wrap items-end gap-3">
                  <Field label="Reading">
                    <select name="compare" defaultValue={cmpId ?? comparable[0]!.id} className={inputCls}>
                      {comparable.map((b) => <option key={b.id} value={b.id}>{pw(b.parameterKey)}{b.operatingMode ? `, ${modeWords(b.operatingMode).toLowerCase()}` : ''}{b.status === 'IN_REVIEW' ? ' (not approved yet)' : ''}</option>)}
                    </select>
                  </Field>
                  <Field label="From"><input type="datetime-local" name="from" required defaultValue={cmpFrom ?? toLocal(new Date(now.getTime() - 7 * 86_400_000))} className={inputCls} /></Field>
                  <Field label="To"><input type="datetime-local" name="to" required defaultValue={cmpTo ?? toLocal(now)} className={inputCls} /></Field>
                  <button type="submit" className={smallButtonCls}>Compare</button>
                </form>
                <p className="mt-2 flex flex-wrap gap-x-3 text-xs">
                  <span className="text-muted">Quick:</span>
                  {PERIODS.map((p) => <a key={p.days} href={presetHref(cmpId ?? comparable[0]!.id, p.days)} className="text-brand hover:underline">{p.label}</a>)}
                </p>
              </>
            )}
            {comparison && (!comparison.ok ? <div className="mt-3"><ApiError result={comparison} what="comparison" /></div> : !comparison.data.comparable ? (
              <p className="mt-4 rounded-xl bg-inset p-3 text-sm text-soft" title={comparison.data.reason}>Not enough good readings in that period to compare. Try a longer period.</p>
            ) : (() => {
              const u = unitWords(comparison.data.unit ?? cmpBaseline?.unit ?? '');
              const rows = comparison.data.rows ?? [];
              const mean = rows.find((r) => r.statistic === 'mean');
              const dir = mean ? Math.sign(mean.difference) : 0;
              const Icon = dir > 0 ? ArrowUp : dir < 0 ? ArrowDown : Equal;
              return (
                <div className="mt-5 space-y-4">
                  {mean && (
                    <div className="flex gap-3 rounded-xl border border-line bg-inset/50 p-4">
                      <Icon aria-hidden className="mt-1 h-6 w-6 shrink-0 text-brand" />
                      <div>
                        <p className="text-lg font-semibold">
                          {dir === 0 ? 'The average is the same as normal' : `The average is ${mean.percent === null ? `${n(Math.abs(mean.difference))} ${u}` : `${n(Math.abs(mean.percent))}%`} ${dir > 0 ? 'higher' : 'lower'} than normal`}
                        </p>
                        <p className="text-sm text-soft">{n(mean.current)} {u} now, against {n(mean.baseline)} {u} normally, from {comparison.data.current?.sampleCount.toLocaleString()} readings.</p>
                      </div>
                    </div>
                  )}
                  <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {rows.filter((r) => r.statistic !== 'mean').map((r) => (
                      <li key={r.statistic} className="rounded-xl border border-line p-3">
                        <p className="text-xs text-muted">{STAT[r.statistic] ?? r.statistic}</p>
                        <p className="mt-1 text-lg font-semibold tabular-nums">{n(r.current)} <span className="text-xs font-normal text-muted">{u} now</span></p>
                        <p className="text-xs text-soft">normally {n(r.baseline)}{r.difference !== 0 && <> · {r.difference > 0 ? 'up' : 'down'} {n(Math.abs(r.difference))}</>}</p>
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted">
                    {comparison.data.operatingMode ? `Normal readings are for “${modeWords(comparison.data.operatingMode).toLowerCase()}”, but this period includes every time it was running. ` : ''}
                    This only shows the difference. Whether it matters is decided by the approved checks and the engineers.
                  </p>
                </div>
              );
            })())}
          </Card>
        </div>
      </div>
    </>
  );
}
