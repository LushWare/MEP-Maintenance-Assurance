import { CircleCheck, CircleMinus, CircleX, ClipboardCheck, Gauge, Router, Target } from 'lucide-react';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { CommissionModal } from '@/components/commission-modal';
import { TimeAgo } from '@/components/condition-ui';
import type { GatewayRow } from '@/components/device-ui';
import { Guarantees, Step } from '@/components/explainer';
import { ApiError, Badge, Card, Empty, inputCls, PageHeader, smallButtonCls, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { orgAssets, orgScope } from '@/lib/org';
import { applicable, CHECK_LABEL, checkLabel, type CommissioningRecord, comparisonWords, failed, STAGE, type Stage, stageOf } from '@/lib/commissioning-words';
import { paramWords } from '@/lib/criteria-words';
import { hasRole, requireSession } from '@/lib/session';
import type { AssetRow } from '@/lib/types';
import { verifyCommissioning } from './actions';

export const metadata = { title: 'Sensor Commissioning' };

const FILTERS: { key: Stage | 'ALL'; label: string }[] = [
  { key: 'TO_VERIFY', label: 'To verify' }, { key: 'FAILED', label: 'Failed' }, { key: 'ACCEPTED', label: 'Commissioned' }, { key: 'REJECTED', label: 'Rejected' }, { key: 'ALL', label: 'All' },
];

function CheckIcon({ status }: { status: string }) {
  if (status === 'PASS') return <CircleCheck aria-label="passed" className="h-4 w-4 shrink-0 text-ok" />;
  if (status === 'NOT_APPLICABLE') return <CircleMinus aria-label="not applicable" className="h-4 w-4 shrink-0 text-subtle" />;
  return <CircleX aria-label={status === 'MISSING' ? 'missing' : 'failed'} className="h-4 w-4 shrink-0 text-bad" />;
}

export default async function CommissioningPage({ searchParams }: PageProps<'/commissioning'>) {
  const sp = await searchParams;
  const session = await requireSession();
  const canPerform = hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const canVerify = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const [records, gatewaysAll, assets, scope] = await Promise.all([
    api<CommissioningRecord[]>('/api/telemetry/v1/commissioning'),
    api<GatewayRow[]>('/api/telemetry/v1/gateways'),
    orgAssets(),
    orgScope(),
  ]);
  // The organisation's gateways, and the records of its gateways or its equipment.
  const gateways = scope.byFacility(gatewaysAll, (g) => g.facilityId);
  const orgGateways = new Set(gateways.ok ? gateways.data.map((g) => g.id) : []);
  const gatewayById = new Map((gateways.ok ? gateways.data : []).map((g) => [g.id, g]));
  const assetById = new Map((assets.ok ? assets.data : []).map((a) => [a.id, a]));
  const who = (id: string | null) => (!id ? 'someone' : id === session.userId ? 'you' : `user ${id.slice(0, 8)}`);

  const all = records.ok ? records.data.filter((r) => (r.gatewayId && orgGateways.has(r.gatewayId)) || (r.assetId && scope.assetIds.has(r.assetId))) : [];
  const count = (s: Stage) => all.filter((r) => stageOf(r) === s).length;
  const requested = typeof sp.show === 'string' ? sp.show : '';
  const show = (FILTERS.some((f) => f.key === requested) ? requested : count('TO_VERIFY') ? 'TO_VERIFY' : 'ALL') as Stage | 'ALL';
  const list = (show === 'ALL' ? all : all.filter((r) => stageOf(r) === show)).slice(0, 100);

  return (
    <>
      <PageHeader
        hideTitle
        title="Sensor Commissioning"
        subtitle="Before a sensor's readings are trusted, it is checked end to end on site and compared with a calibrated instrument. A second person then verifies the result."
        action={canPerform ? <CommissionModal /> : undefined}
      />
      {!records.ok ? <ApiError result={records} what="commissioning records" /> : (
        <div className="space-y-6">
          <Card title="How It Works" icon={Target}>
            <ol className="grid gap-5 lg:grid-cols-3">
              <Step n={1} title="The system checks the point">Identity, unit, range, link to equipment, communication, calibration and recent readings: {Object.keys(CHECK_LABEL).length} checks in all.</Step>
              <Step n={2} title="You compare it with an instrument">Take a reading with a calibrated instrument. The system compares it with what the sensor reported at the same time.</Step>
              <Step n={3} title="A second person verifies it">A supervisor or HVAC engineer accepts it, and only then are its readings fully trusted.</Step>
            </ol>
            <Guarantees items={[
              'A point that failed a check is never accepted.',
              'Nobody verifies a point they commissioned themselves.',
              'The allowed difference comes only from the stated sensor accuracy and instrument uncertainty.',
              'Physical installation is done by qualified personnel with appropriate isolation.',
            ]} />
          </Card>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {([['TO_VERIFY', 'To verify', 'text-warn'], ['ACCEPTED', 'Commissioned', 'text-ok'], ['FAILED', 'Failed checks', 'text-bad'], ['REJECTED', 'Rejected', 'text-muted']] as const).map(([k, l, tone]) => (
              <Link key={k} href={`/commissioning?show=${k}`} className={`rounded-xl border bg-surface p-3 transition hover:border-brand/40 ${show === k ? 'border-brand/50 ring-2 ring-brand/15' : 'border-line'}`}>
                <p className="text-xs text-muted">{l}</p>
                <p className={`mt-0.5 text-2xl font-semibold tabular-nums ${tone}`}>{count(k)}</p>
              </Link>
            ))}
          </div>

          <Card
            title="Records"
            icon={ClipboardCheck}
            action={
              <nav aria-label="Show" className="flex flex-wrap gap-1 rounded-lg bg-inset p-1 text-xs">
                {FILTERS.map((f) => <Link key={f.key} href={`/commissioning?show=${f.key}`} aria-current={show === f.key ? 'page' : undefined} className={`rounded-md px-2.5 py-1 ${show === f.key ? 'bg-surface font-medium text-brand shadow-sm' : 'text-muted hover:text-ink'}`}>{f.label}</Link>)}
              </nav>
            }
          >
            {list.length === 0 ? <Empty>{all.length ? 'Nothing here.' : 'No point has been commissioned yet.'}</Empty> : (
              <ul className="space-y-3">
                {list.map((r) => {
                  const stage = stageOf(r);
                  const checks = r.checks.filter(applicable);
                  const passed = checks.filter((c) => c.status === 'PASS').length;
                  const problems = r.checks.filter(failed);
                  const cmp = r.referenceCheck?.comparison;
                  const asset = r.assetId ? assetById.get(r.assetId) : undefined;
                  const gateway = r.gatewayId ? gatewayById.get(r.gatewayId) : undefined;
                  const mine = r.performedBy === session.userId;
                  return (
                    <li key={r.id} className="rounded-xl border border-line p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-medium">{r.parameterKey ? paramWords(r.parameterKey).replace(/^./, (c) => c.toUpperCase()) : 'Data point'}</p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                            {asset && <Link href={`/assets/${asset.id}`} className="inline-flex items-center gap-1 hover:text-brand"><Gauge aria-hidden className="h-3.5 w-3.5" />{asset.name}</Link>}
                            {gateway && <Link href={`/devices/${gateway.id}`} className="inline-flex items-center gap-1 hover:text-brand"><Router aria-hidden className="h-3.5 w-3.5" />{gateway.name}</Link>}
                            <span>by {who(r.performedBy)} · <TimeAgo at={r.performedAt} /></span>
                          </p>
                        </div>
                        <Badge status={STAGE[stage].badge} label={STAGE[stage].label.toLowerCase()} />
                      </div>

                      <div className="mt-3">
                        <div className="flex items-center justify-between text-xs text-muted"><span>{passed} of {checks.length} checks passed</span>{r.checks.length > checks.length && <span>{r.checks.length - checks.length} not applicable</span>}</div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-inset"><div className={`h-full rounded-full ${problems.length ? 'bg-bad' : 'bg-ok'}`} style={{ width: `${checks.length ? (passed / checks.length) * 100 : 0}%` }} /></div>
                      </div>

                      {problems.length > 0 && (
                        <ul className="mt-3 space-y-1 rounded-lg border border-bad/30 bg-bad/5 p-3 text-sm">
                          {problems.map((c) => <li key={c.key} className="flex gap-2"><CheckIcon status={c.status} /><span><b>{checkLabel(c.key)}</b><span className="text-soft">: {c.detail}</span></span></li>)}
                        </ul>
                      )}
                      {cmp && <p className={`mt-3 text-sm ${cmp.within === false ? 'text-bad' : 'text-soft'}`}>{comparisonWords(cmp)}</p>}

                      <details className="mt-2">
                        <summary className="cursor-pointer text-xs text-brand">All checks</summary>
                        <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
                          {r.checks.map((c) => <li key={c.key} className="flex gap-2 text-xs"><CheckIcon status={c.status} /><span><span className={c.status === 'NOT_APPLICABLE' ? 'text-muted' : 'font-medium'}>{checkLabel(c.key)}</span><span className="block text-muted">{c.detail}</span></span></li>)}
                        </ul>
                      </details>

                      <div className="mt-3 border-t border-line pt-3 text-sm">
                        {r.verificationDecision ? (
                          <p className="text-soft">{r.verificationDecision === 'ACCEPTED' ? 'Accepted' : 'Rejected'} by {who(r.verifiedBy)} · <TimeAgo at={r.verifiedAt} />{r.verificationComment && <>: &ldquo;{r.verificationComment}&rdquo;</>}</p>
                        ) : !canVerify ? <p className="text-muted">Waiting for a supervisor or HVAC engineer to verify.</p>
                          : mine ? <p className="text-muted">You commissioned this, so another person verifies it.</p>
                          : r.result === 'PASSED' ? (
                            <div className="grid gap-2 sm:grid-cols-2">
                              <ActionForm action={verifyCommissioning.bind(null, r.id)} submitLabel="Accept" submitClassName={smallButtonCls} className="flex items-center gap-2">
                                <input type="hidden" name="decision" value="ACCEPTED" />
                                <input name="comment" placeholder="Comment (optional)" className={`${inputCls} py-1.5 text-xs`} />
                              </ActionForm>
                              <ActionForm action={verifyCommissioning.bind(null, r.id)} submitLabel="Reject" submitClassName={smallGhostCls} className="flex items-center gap-2">
                                <input type="hidden" name="decision" value="REJECTED" />
                                <input name="comment" required placeholder="Why (required)" className={`${inputCls} py-1.5 text-xs`} />
                              </ActionForm>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <ActionForm action={verifyCommissioning.bind(null, r.id)} submitLabel="Confirm rejection" submitClassName={smallGhostCls} className="flex flex-1 flex-wrap items-center gap-2">
                              <input type="hidden" name="decision" value="REJECTED" />
                              <input name="comment" required placeholder="What needs fixing (required)" className={`${inputCls} flex-1 py-1.5 text-xs`} />
                              </ActionForm>
                              {canPerform && <CommissionModal point={{ id: r.dataPointId }} triggerLabel="Commission again" triggerClassName={smallGhostCls} />}
                            </div>
                          )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
