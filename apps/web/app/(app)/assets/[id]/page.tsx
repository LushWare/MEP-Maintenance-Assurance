import { AlertTriangle, ArrowRight, CheckCircle2, CircleHelp, CircleDashed, ClipboardList, Cpu, Factory, Gauge, History, Info, ListChecks, ListTodo, Radio, Ruler, SlidersHorizontal, Wrench } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ActionForm } from '@/components/action-form';
import { AssetTabs, type AssetTab } from '@/components/asset-tabs';
import { RelatedConditionLinks, TimeAgo } from '@/components/condition-ui';
import { TimelineItem } from '@/components/explainer';
import { ModalForm } from '@/components/modal';
import { ApiError, Card, Chip, Empty, Field, ghostButtonCls, inputCls, PageHeader, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { relatedConditions } from '@/lib/condition-scope';
import { conditionWords, criticalityWords, eventWords, operatingStateWords, sensorHealthWords } from '@/lib/condition-words';
import { keyWords, unitWords } from '@/lib/criteria-words';
import { FIX, FIX_ORDER, type FixArea, gapWords, readingName as pw, readingValue, SENSOR_TEXT } from '@/lib/equipment-words';
import { hasRole, requireSession } from '@/lib/session';
import { evaluateNow, proposeLimitSet, proposeSetting, recordAssetEvent, recordSpecification, setMonitoring, voidAssetEvent } from '../actions';

const EVENT_TYPES = ['EQUIPMENT_FAULT', 'ABNORMAL_SHUTDOWN', 'COMPONENT_REPLACED', 'COMMISSIONED', 'RECOMMISSIONED', 'MAJOR_REPAIR'] as const;

interface AssetDetail {
  id: string; assetTag: string; name: string; status: string; criticality: string | null; monitoringEnabled: boolean; equipmentType: string; fsmEquipmentId: string;
  facility: { id: string; code: string; name: string }; template: { key: string; version: string; status: string; illustrative: boolean };
  configuration: Record<string, string>;
  components: { id: string; key: string; type: string; label: string }[];
  parameters: { id: string; key: string; unit: string; limitStatus: string; approvedLimitSet: LimitSet | null; pendingLimitSet: LimitSet | null }[];
  settings: { key: string; label: string; unit: string; purpose: string; status: string; approved: { valueNumber: number; version: number } | null }[];
  specifications: { key: string; label: string; group: string; dataType: string; unit: string | null; value: unknown; verified: boolean }[];
  sensorSlots: { key: string; parameterKey: string; classification: string }[];
}
interface LimitSet { version: number; designValue: number | null; warningLow: number | null; warningHigh: number | null; criticalLow: number | null; criticalHigh: number | null; expectedMin: number | null; expectedMax: number | null }
interface SensorFinding { parameterKey: string; externalRef: string; status: string; category: string | null; explanation: string }
interface Condition {
  condition: string;
  operatingState: { mode: string; state: string; reason: string; evaluatedAt: string } | null;
  sensorHealth: SensorFinding[] | null;
  instrumentationIssues: number;
  rules: { ruleKey: string; name: string; scope: string; phase: string; lastOutcome: string | null; lastEvaluation: { evaluatedAt: string; simulation: boolean; explanation: string; reasons: string[]; operatingMode: string } | null }[];
}
interface Latest { parameters: { parameterKey: string | null; unit: string; latest: { measuredAt: string; value: unknown; quality: string } | null; stale: boolean; dataPoint: { externalRef: string } }[] }
interface RuleReadiness { ruleKey: string; name: string; status: string; gaps: { kind: string; key: string; detail: string; blocking: boolean }[] }
interface DetectionReadiness {
  summary: { rules: number; ready: number; notApproved: number; requiresEngineeringConfiguration: number; requiresInstrumentation: number; notApplicable: number };
  rules: RuleReadiness[];
}
interface Procedure { procedureKey: string; title: string; equipmentTypes: string[] }
interface Readiness { procedure: { key: string; version: string; status: string }; issuable: boolean; issuableInSimulation: boolean; gaps: { kind: string; key: string; blocking: boolean; detail: string }[] }
interface Reference { id: string; referenceKey: string; title: string }
interface AssetEvent {
  id: string; eventType: string; occurredAt: string; source: string; componentType: string | null; description: string | null; externalRef: string | null;
  recordedBy: string; recordedAt: string; voidedAt: string | null; voidReason: string | null; component: { id: string; label: string } | null;
}
interface Todo { text: string; blocking: boolean; unlocks: Set<string> }

const CONDITION_STYLE: Record<string, { box: string; icon: typeof CheckCircle2; iconCls: string }> = {
  NORMAL: { box: 'border-ok/30 bg-ok/5', icon: CheckCircle2, iconCls: 'text-ok' },
  WATCH: { box: 'border-info/30 bg-info/5', icon: Info, iconCls: 'text-info' },
  WARNING: { box: 'border-warn/30 bg-warn/5', icon: AlertTriangle, iconCls: 'text-warn' },
  CRITICAL: { box: 'border-bad/30 bg-bad/5', icon: AlertTriangle, iconCls: 'text-bad' },
};
const OUTCOME: Record<string, { label: string; text: string; cls: string; icon: typeof CheckCircle2 }> = {
  TRIGGERED: { label: 'Found a problem', text: 'Something it looks at is outside what is expected.', cls: 'text-bad', icon: AlertTriangle },
  NOT_TRIGGERED: { label: 'All fine', text: 'Everything it looks at is as expected.', cls: 'text-ok', icon: CheckCircle2 },
  NOT_EVALUABLE: { label: 'Couldn’t check', text: 'A reading or an approved value it needs was missing.', cls: 'text-muted', icon: CircleHelp },
  NOT_APPLICABLE: { label: 'Not relevant right now', text: 'It only applies in another operating state.', cls: 'text-muted', icon: CircleDashed },
};
const RULE_STATUS: Record<string, { label: string; cls: string }> = {
  READY: { label: 'Running', cls: 'text-ok' }, NOT_APPROVED: { label: 'Waiting for approval', cls: 'text-muted' },
  REQUIRES_ENGINEERING_CONFIGURATION: { label: 'Needs values from an engineer', cls: 'text-warn' }, REQUIRES_INSTRUMENTATION: { label: 'Needs a sensor', cls: 'text-warn' },
};
const EVENT_TONE = (t: string) => (t === 'EQUIPMENT_FAULT' || t === 'ABNORMAL_SHUTDOWN' ? 'bad' : t.includes('COMMISSIONED') ? 'ok' : 'warn') as 'bad' | 'ok' | 'warn';
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const groupWords = (g: string) => (g ? g.replaceAll('_', ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) : 'Other');

/** Approved limits in a sentence: "Normally 18–24 °C. Warning below 16 or above 26. Urgent above 30." */
function limitWords(l: LimitSet, unit: string): string {
  const u = unitWords(unit);
  const pair = (lo: number | null, hi: number | null) => [lo !== null && `below ${lo}`, hi !== null && `above ${hi}`].filter(Boolean).join(' or ');
  const parts = [
    l.expectedMin !== null || l.expectedMax !== null ? `Normally ${l.expectedMin ?? '…'}–${l.expectedMax ?? '…'} ${u}` : l.designValue !== null ? `Designed for ${l.designValue} ${u}` : null,
    pair(l.warningLow, l.warningHigh) && `Warning ${pair(l.warningLow, l.warningHigh)}`,
    pair(l.criticalLow, l.criticalHigh) && `Urgent ${pair(l.criticalLow, l.criticalHigh)}`,
  ].filter(Boolean);
  return parts.join('. ') + (parts.length ? '.' : '');
}

export default async function AssetPage(props: PageProps<'/assets/[id]'>) {
  const { id } = await props.params;
  const sp = await props.searchParams;
  const tab: AssetTab = sp.tab === 'setup' ? 'setup' : sp.tab === 'history' ? 'history' : 'overview';
  const session = await requireSession();
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const [related, asset, condition, detection, latest, procedures, references, events] = await Promise.all([
    relatedConditions([id]),
    api<AssetDetail>(`/api/asset/v1/assets/${id}`),
    api<Condition>(`/api/monitoring/v1/assets/${id}/condition`),
    api<DetectionReadiness>(`/api/monitoring/v1/assets/${id}/detection-readiness`),
    api<Latest>(`/api/telemetry/v1/assets/${id}/latest`),
    api<Procedure[]>('/api/assurance/v1/procedures'),
    api<Reference[]>('/api/asset/v1/references'),
    api<AssetEvent[]>(`/api/asset/v1/assets/${id}/events?includeVoided=true`),
  ]);
  if (!asset.ok) return <ApiError result={asset} what="equipment" />;
  const a = asset.data;
  const procs = procedures.ok ? [...new Map(procedures.data.filter((p) => p.equipmentTypes.includes(a.equipmentType)).map((p) => [p.procedureKey, p])).values()] : [];
  const readiness = tab === 'setup' ? await Promise.all(procs.map((p) => api<Readiness>(`/api/assurance/v1/assets/${id}/procedures/${encodeURIComponent(p.procedureKey)}/readiness`))) : [];
  const missingSpecs = a.specifications.filter((s) => s.value === null).length;
  const refs = references.ok ? references.data : [];
  const sourceSelect = (name: string, required: boolean) => (
    <select name={name} required={required} defaultValue="" className={inputCls}>
      <option value="" disabled={required}>{refs.length ? (required ? 'Choose a document' : 'No document') : 'No documents yet'}</option>
      {refs.map((r) => <option key={r.id} value={r.id}>{r.title ?? r.referenceKey}</option>)}
    </select>
  );
  const specWriter = hasRole(session, 'HVAC_ENGINEER', 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR');
  const operator = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const d = detection.ok ? detection.data : null;
  const shownRules = d ? d.rules.filter((r) => r.status !== 'NOT_APPLICABLE') : [];
  const applicable = d ? d.summary.rules - d.summary.notApplicable : 0;
  const linked = new Set((latest.ok ? latest.data.parameters : []).map((p) => p.parameterKey));

  // One to-do list for the whole setup: every gap of every check and procedure, said once.
  const labels = {
    setting: (k: string) => a.settings.find((s) => s.key === k)?.label || keyWords(k),
    spec: (k: string) => { const s = a.specifications.find((x) => x.key === k); return { label: s?.label ?? keyWords(k), recorded: !!s && s.value !== null }; },
  };
  const todo = new Map<FixArea, Map<string, Todo>>();
  const note = (fix: FixArea, text: string, blocking: boolean, unlocks: string) => {
    const m = todo.get(fix) ?? new Map<string, Todo>();
    const t = m.get(text) ?? { text, blocking: false, unlocks: new Set<string>() };
    t.blocking ||= blocking; t.unlocks.add(unlocks); m.set(text, t); todo.set(fix, m);
  };
  for (const r of shownRules) for (const g of r.gaps) {
    const w = gapWords(g, labels);
    note(w.fix, w.fix === 'approval' ? `Approve the “${r.name}” check` : w.todo, g.blocking, `the “${r.name}” check`);
  }
  const checkTodos = [...todo.values()].reduce((n, m) => n + m.size, 0);
  readiness.forEach((res, i) => {
    if (!res.ok) return;
    for (const g of res.data.gaps) {
      const w = gapWords(g, labels);
      note(w.fix, w.fix === 'approval' ? `Approve the “${procs[i]!.title}” procedure` : w.todo, g.blocking, `the “${procs[i]!.title}” procedure`);
    }
  });
  const todoGroups = FIX_ORDER.filter((f) => todo.has(f)).map((f) => ({ fix: f, items: [...todo.get(f)!.values()] }));
  const todoCount = todoGroups.reduce((n, g) => n + g.items.length, 0);
  const fixHref = (f: FixArea) => (FIX[f].anchor === 'baselines' ? `/assets/${id}/baselines` : FIX[f].anchor.startsWith('#') ? `/assets/${id}?tab=setup${FIX[f].anchor}` : FIX[f].anchor);

  return (
    <>
      <PageHeader
        title={a.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{a.equipmentType}</span>
            <Link href={`/facilities/${a.facility.id}`} className="inline-flex items-center gap-1 text-brand hover:underline"><Factory aria-hidden className="h-3.5 w-3.5" />{a.facility.name}</Link>
            {a.criticality && <Chip tone={a.criticality === 'CRITICAL' ? 'bad' : a.criticality === 'HIGH' ? 'warn' : 'neutral'}>{criticalityWords(a.criticality)} importance</Chip>}
            <Chip tone={a.monitoringEnabled ? 'ok' : 'neutral'}>{a.monitoringEnabled ? 'Being watched' : 'Not watched'}</Chip>
            {a.template.illustrative && <Chip tone="info">Sample content</Chip>}
            <span className="text-xs text-subtle">Tag {a.assetTag}</span>
          </span>
        }
        action={operator ? (
          <div className="flex flex-wrap gap-2">
            <ActionForm action={setMonitoring.bind(null, id, !a.monitoringEnabled)} submitLabel={a.monitoringEnabled ? 'Stop watching' : 'Start watching'} submitClassName={ghostButtonCls} />
            <ActionForm action={evaluateNow.bind(null, id)} submitLabel="Check now" submitClassName={ghostButtonCls} />
          </div>
        ) : undefined}
      />
      <AssetTabs id={id} current={tab} setupGaps={checkTodos} />

      {tab === 'overview' && (
        <div className="space-y-6">
          <RelatedConditionLinks params={{ assetId: id }} {...related} />

          {!condition.ok ? <ApiError result={condition} what="condition" /> : (() => {
            const c = condition.data;
            const w = conditionWords[c.condition] ?? { label: c.condition, text: '' };
            const st = CONDITION_STYLE[c.condition] ?? { box: 'border-line bg-inset', icon: CircleHelp, iconCls: 'text-muted' };
            const found = c.rules.filter((r) => r.lastOutcome === 'TRIGGERED').length;
            const fine = c.rules.filter((r) => r.lastOutcome === 'NOT_TRIGGERED').length;
            return (
              <section className={`rounded-2xl border p-5 ${st.box}`}>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex gap-3">
                    <st.icon aria-hidden className={`h-8 w-8 shrink-0 ${st.iconCls}`} />
                    <div>
                      <p className="text-lg font-semibold">{w.label}</p>
                      <p className="text-sm text-soft">{w.text}</p>
                      {c.rules.length > 0 && <p className="mt-1 text-sm text-soft">{plural(c.rules.length, 'check')} ran: {fine} all fine{found ? `, ${found} found a problem` : ''}.</p>}
                      {!a.monitoringEnabled && <p className="mt-1 text-sm text-warn">This equipment is not being watched, so nothing new is checked.</p>}
                    </div>
                  </div>
                  {c.operatingState && <p className="rounded-xl bg-surface px-3 py-2 text-sm"><span className="text-muted">Right now it is </span><b>{operatingStateWords(c.operatingState.state).toLowerCase()}</b><span className="block text-xs text-muted">checked <TimeAgo at={c.operatingState.evaluatedAt} /></span></p>}
                </div>
                {c.instrumentationIssues > 0 && <p className="mt-3 text-sm"><Link href="/condition?kind=instrumentation" className="font-medium text-brand hover:underline">{plural(c.instrumentationIssues, 'sensor problem')}</Link><span className="text-soft">: readings from {c.instrumentationIssues === 1 ? 'that sensor' : 'those sensors'} can’t be trusted until fixed.</span></p>}
                {c.rules.length > 0 && (
                  <ul className="mt-4 divide-y divide-line rounded-xl border border-line bg-surface">
                    {c.rules.map((r) => {
                      const o = r.lastOutcome ? OUTCOME[r.lastOutcome] : undefined;
                      const Icon = o?.icon ?? CircleDashed;
                      return (
                        <li key={r.ruleKey} className="flex gap-3 px-4 py-3 text-sm">
                          <Icon aria-hidden className={`mt-0.5 h-4 w-4 shrink-0 ${o?.cls ?? 'text-subtle'}`} />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium">{r.name}</span>
                              <span className={`text-xs font-medium ${o?.cls ?? 'text-muted'}`}>{o?.label ?? 'Not checked yet'}{r.lastEvaluation && <span className="font-normal text-muted"> · <TimeAgo at={r.lastEvaluation.evaluatedAt} /></span>}</span>
                            </div>
                            <p className="text-soft">
                              {o?.text ?? 'It runs when the next readings arrive.'}
                              {r.lastOutcome === 'TRIGGERED' && <> <Link href={`/condition?assetId=${id}`} className="text-brand hover:underline">See what was found</Link></>}
                              {r.lastOutcome === 'NOT_EVALUABLE' && <> <Link href={`/assets/${id}?tab=setup`} className="text-brand hover:underline">See what’s missing</Link></>}
                            </p>
                            {r.lastEvaluation?.simulation && <p className="mt-0.5 text-xs text-muted">Practice run: this check isn’t approved yet, so it never raises alerts.</p>}
                            {r.lastEvaluation && (
                              <details className="mt-1 text-xs text-muted">
                                <summary className="cursor-pointer text-brand">Technical details</summary>
                                <p className="mt-1 break-words">{r.lastEvaluation.explanation}</p>
                                {r.lastEvaluation.reasons?.length ? <ul className="ml-4 mt-1 list-disc">{r.lastEvaluation.reasons.map((x) => <li key={x}>{x}</li>)}</ul> : null}
                              </details>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {c.rules.length === 0 && <p className="mt-3 text-sm text-muted">No checks have run yet. {a.monitoringEnabled ? 'They run as readings arrive, or press “Check now”.' : 'Start watching it to begin.'}</p>}
              </section>
            );
          })()}

          <Card title="Latest Readings" icon={Gauge} action={<Link href="/devices" className="text-xs text-brand hover:underline">Sensors and devices</Link>}>
            {!latest.ok ? <ApiError result={latest} what="readings" /> : latest.data.parameters.length === 0 ? <Empty>No sensor is linked to this equipment yet. Link one from IoT Devices.</Empty> : (
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {latest.data.parameters.map((p) => (
                  <li key={p.dataPoint.externalRef} className={`rounded-xl border p-3 ${p.stale || !p.latest ? 'border-dashed border-line' : 'border-line'}`}>
                    <p className="text-xs text-muted">{pw(p.parameterKey)}</p>
                    <p className="mt-1 text-2xl font-semibold tabular-nums">{p.latest ? readingValue(p.latest.value) : '—'} <span className="text-sm font-normal text-muted">{unitWords(p.unit)}</span></p>
                    <p className="mt-1 text-xs">
                      {!p.latest ? <span className="text-muted">Nothing received yet</span>
                        : p.stale ? <span className="text-warn">Out of date: last one <TimeAgo at={p.latest.measuredAt} /></span>
                        : p.latest.quality !== 'GOOD' ? <span className="text-warn">May be wrong · <TimeAgo at={p.latest.measuredAt} /></span>
                        : <span className="text-muted"><TimeAgo at={p.latest.measuredAt} /></span>}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            {condition.ok && condition.data.sensorHealth && condition.data.sensorHealth.length > 0 && (() => {
              const bad = condition.data.sensorHealth.filter((f) => f.status !== 'OK');
              return bad.length === 0 ? <p className="mt-3 flex items-center gap-1.5 text-xs text-ok"><CheckCircle2 aria-hidden className="h-3.5 w-3.5" />All {plural(condition.data.sensorHealth.length, 'sensor')} are working.</p> : (
                <ul className="mt-4 space-y-1.5 rounded-xl border border-warn/30 bg-warn/5 p-3 text-sm">
                  {bad.map((f) => (
                    <li key={`${f.parameterKey}:${f.externalRef}`} className="flex gap-2" title={f.explanation}>
                      <Radio aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
                      <span><b>{pw(f.parameterKey)} sensor: {sensorHealthWords(f.status).toLowerCase()}.</b> <span className="text-soft">{SENSOR_TEXT[f.status] ?? f.explanation}</span></span>
                    </li>
                  ))}
                </ul>
              );
            })()}
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            {d && (
              <Card title="Ready to Watch?" icon={ListChecks} action={<Link href={`/assets/${id}?tab=setup`} className="text-xs text-brand hover:underline">Open setup</Link>}>
                <p className="text-sm"><b className="text-2xl">{d.summary.ready}</b> <span className="text-soft">of {plural(applicable, 'check')} can run</span></p>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-inset"><div className="h-full rounded-full bg-ok" style={{ width: `${applicable ? (d.summary.ready / applicable) * 100 : 0}%` }} /></div>
                {todoGroups.length > 0 ? (
                  <ul className="mt-4 space-y-1.5 text-sm">
                    {todoGroups.map((g) => (
                      <li key={g.fix}><Link href={fixHref(g.fix)} className="group flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-inset"><span>{FIX[g.fix].title} <span className="text-muted">({g.items.length})</span></span><ArrowRight aria-hidden className="h-4 w-4 text-subtle group-hover:text-brand" /></Link></li>
                    ))}
                  </ul>
                ) : applicable > 0 && <p className="mt-3 flex items-center gap-1.5 text-sm text-ok"><CheckCircle2 aria-hidden className="h-4 w-4" />Everything is set up.</p>}
                <p className="mt-3 text-xs text-muted">Nothing is guessed. A check only runs once an engineer has entered the values from the manufacturer’s documents and a second engineer has approved them.</p>
              </Card>
            )}
            <Card title="Recently" icon={History} action={<Link href={`/assets/${id}?tab=history`} className="text-xs text-brand hover:underline">Full history</Link>}>
              {!events.ok ? <ApiError result={events} what="events" /> : (() => {
                const recent = events.data.filter((e) => !e.voidedAt).slice(0, 4);
                return recent.length === 0 ? <Empty>Nothing recorded yet.</Empty> : (
                  <ol className="ml-1 border-l border-line">
                    {recent.map((ev) => (
                      <TimelineItem key={ev.id} tone={EVENT_TONE(ev.eventType)}>
                        <p className="text-sm font-medium">{eventWords(ev.eventType)}{ev.component?.label && <span className="font-normal text-muted">: {ev.component.label}</span>}</p>
                        <p className="text-xs text-muted"><TimeAgo at={ev.occurredAt} /></p>
                      </TimelineItem>
                    ))}
                  </ol>
                );
              })()}
            </Card>
          </div>
        </div>
      )}

      {tab === 'setup' && (
        <div className="space-y-6">
          <Card title="What’s Left to Set Up" icon={ListTodo}>
            {!detection.ok ? <ApiError result={detection} what="checks" /> : todoGroups.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-ok"><CheckCircle2 aria-hidden className="h-5 w-5" />Nothing. Every check and procedure for this equipment has what it needs.</p>
            ) : (
              <>
                <p className="mb-4 text-sm text-soft">{plural(todoCount, 'thing')} to do before every check and procedure can be used. Work from top to bottom.</p>
                <ol className="space-y-3">
                  {todoGroups.map((g, i) => (
                    <li key={g.fix} className="rounded-xl border border-line p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-start gap-3">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand/10 text-sm font-semibold text-brand">{i + 1}</span>
                          <div><p className="font-medium">{FIX[g.fix].title}</p><p className="text-xs text-muted">{FIX[g.fix].who}</p></div>
                        </div>
                        <Link href={fixHref(g.fix)} className={smallGhostCls}>Go there</Link>
                      </div>
                      <ul className="ml-10 mt-2 space-y-1 text-sm">
                        {g.items.map((t) => (
                          <li key={t.text} className="flex gap-2">
                            <CircleDashed aria-hidden className={`mt-0.5 h-4 w-4 shrink-0 ${t.blocking ? 'text-warn' : 'text-subtle'}`} />
                            <span>{t.text}{!t.blocking && <span className="text-muted"> (nice to have)</span>}<span className="block text-xs text-muted">Needed by {[...t.unlocks].slice(0, 2).join(' and ')}{t.unlocks.size > 2 ? ` and ${t.unlocks.size - 2} more` : ''}</span></span>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </Card>

          <div className="grid gap-6 xl:grid-cols-2">
            <Card title="Checks on This Equipment" icon={ListChecks}>
              {!detection.ok ? <ApiError result={detection} what="checks" /> : shownRules.length === 0 ? <Empty>No checks apply to this kind of equipment.</Empty> : (
                <ul className="divide-y divide-line">
                  {shownRules.map((r) => {
                    const s = RULE_STATUS[r.status] ?? { label: r.status.replaceAll('_', ' ').toLowerCase(), cls: 'text-muted' };
                    const missing = r.gaps.filter((g) => g.blocking).length;
                    return (
                      <li key={r.ruleKey} className="flex items-start justify-between gap-3 py-2.5">
                        <span className="flex items-start gap-2 text-sm font-medium">{r.status === 'READY' ? <CheckCircle2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-ok" /> : <CircleDashed aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-subtle" />}{r.name}</span>
                        <span className={`shrink-0 text-right text-xs font-medium ${s.cls}`}>{s.label}{r.status !== 'READY' && missing > 0 && <span className="block font-normal text-muted">{plural(missing, 'thing')} missing</span>}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>

            <Card title="Maintenance Procedures" icon={Wrench}>
              {procs.length === 0 ? <Empty>No procedures for this kind of equipment yet.</Empty> : (
                <ul className="divide-y divide-line">
                  {readiness.map((r, i) => !r.ok ? <li key={i} className="py-2"><ApiError result={r} what="procedure" /></li> : (
                    <li key={r.data.procedure.key} className="flex items-start justify-between gap-3 py-2.5">
                      <span className="flex items-start gap-2 text-sm font-medium">{r.data.issuable ? <CheckCircle2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-ok" /> : <CircleDashed aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-subtle" />}{procs[i]!.title}</span>
                      <span className={`shrink-0 text-right text-xs font-medium ${r.data.issuable ? 'text-ok' : 'text-warn'}`}>{r.data.issuable ? 'Ready to use' : `${plural(r.data.gaps.filter((g) => g.blocking).length, 'thing')} missing`}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <div id="limits" className="scroll-mt-6">
            <Card title="Limits" icon={Ruler} action={engineer ? (
              <ModalForm wide triggerLabel="Add New Limits" triggerClassName={smallGhostCls} title="Add New Limits" description="Copy the numbers from the manufacturer’s document. Another HVAC engineer checks them against it before they are used." action={proposeLimitSet.bind(null, id)} submitLabel="Send for approval">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Which reading?"><select name="parameterKey" className={inputCls}>{a.parameters.filter((p) => p.limitStatus !== 'NOT_REQUIRED').map((p) => <option key={p.key} value={p.key}>{pw(p.key)} ({unitWords(p.unit)})</option>)}</select></Field>
                  <Field label="Unit" hint="As written in the document, e.g. Pa, degC"><input name="unit" required className={inputCls} /></Field>
                </div>
                <p className="text-xs text-muted">Fill in only the numbers the document gives. Leave the rest empty.</p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Designed for"><input name="design" type="number" step="any" className={inputCls} /></Field>
                  <Field label="Normally at least"><input name="expected_min" type="number" step="any" className={inputCls} /></Field>
                  <Field label="Normally at most"><input name="expected_max" type="number" step="any" className={inputCls} /></Field>
                  <Field label="Warn if below"><input name="warning_low" type="number" step="any" className={inputCls} /></Field>
                  <Field label="Warn if above"><input name="warning_high" type="number" step="any" className={inputCls} /></Field>
                  <span />
                  <Field label="Urgent if below"><input name="critical_low" type="number" step="any" className={inputCls} /></Field>
                  <Field label="Urgent if above"><input name="critical_high" type="number" step="any" className={inputCls} /></Field>
                </div>
                <Field label="Only while it is…" hint="Optional, e.g. running"><input name="operatingMode" className={inputCls} /></Field>
                <Field label="Where in the document?" hint="Page, table or calculation"><textarea name="rationale" required minLength={10} className={inputCls} /></Field>
                <Field label="Document" hint="Add documents under Engineering → Approvals → Sources">{sourceSelect('sourceReferenceIds', true)}</Field>
              </ModalForm>
            ) : undefined}>
              <p className="mb-2 text-sm text-soft">The range each reading should stay in, from the manufacturer’s data.</p>
              <ul className="divide-y divide-line">
                {a.parameters.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="font-medium">{pw(p.key)}</p>
                      {p.approvedLimitSet ? <p className="text-sm text-soft">{limitWords(p.approvedLimitSet, p.unit)}</p> : p.limitStatus === 'NOT_REQUIRED' ? <p className="text-sm text-muted">No limits needed for this reading.</p> : !p.pendingLimitSet && <p className="text-sm text-muted">No limits yet.</p>}
                      {p.pendingLimitSet && <p className="text-xs text-warn">Waiting for approval: {limitWords(p.pendingLimitSet, p.unit)}</p>}
                    </div>
                    {p.approvedLimitSet ? <Chip tone="ok">Approved</Chip> : p.pendingLimitSet ? <Chip tone="warn">Waiting for approval</Chip> : p.limitStatus === 'UNCONFIGURED' ? <Chip tone="warn">Missing</Chip> : null}
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <div id="settings" className="scroll-mt-6">
              <Card title="Settings" icon={SlidersHorizontal} action={engineer && a.settings.length ? (
                <ModalForm triggerLabel="Add New Setting" triggerClassName={smallGhostCls} title="Add New Setting" description="Another HVAC engineer approves it before it is used." action={proposeSetting.bind(null, id)} submitLabel="Send for approval">
                  <Field label="Which setting?"><select name="settingKey" className={inputCls}>{a.settings.map((s) => <option key={s.key} value={s.key}>{s.label || keyWords(s.key)} ({unitWords(s.unit)})</option>)}</select></Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Value"><input name="value" type="number" step="any" required className={inputCls} /></Field>
                    <Field label="Unit"><input name="unit" required className={inputCls} /></Field>
                  </div>
                  <Field label="Where does it come from?"><textarea name="rationale" required minLength={10} className={inputCls} /></Field>
                  <Field label="Document" hint="Add documents under Engineering → Approvals → Sources">{sourceSelect('sourceReferenceIds', true)}</Field>
                </ModalForm>
              ) : undefined}>
                {a.settings.length === 0 ? <Empty>This kind of equipment has no settings to enter.</Empty> : (
                  <ul className="divide-y divide-line">
                    {a.settings.map((s) => (
                      <li key={s.key} className="flex items-start justify-between gap-3 py-2.5">
                        <div className="min-w-0"><p className="text-sm font-medium">{s.label || keyWords(s.key)}</p>{s.purpose && <p className="text-xs text-muted">{s.purpose}</p>}</div>
                        <span className="shrink-0 text-right text-sm">{s.approved ? <b>{s.approved.valueNumber} {unitWords(s.unit)}</b> : <Chip tone="warn">{s.status === 'UNCONFIGURED' ? 'Missing' : 'Waiting for approval'}</Chip>}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>

            <Card title="Parts and Sensors" icon={Cpu}>
              <p className="text-sm font-medium">Parts</p>
              {a.components.length ? <ul className="mt-1.5 flex flex-wrap gap-1.5">{a.components.map((c) => <li key={c.id}><Chip>{c.label}</Chip></li>)}</ul> : <p className="text-sm text-muted">No parts listed.</p>}
              <p className="mt-4 text-sm font-medium">Sensors it needs</p>
              {(() => {
                const slots = a.sensorSlots.filter((s) => s.classification === 'MANDATORY');
                const have = slots.filter((s) => linked.has(s.parameterKey)).length;
                return slots.length === 0 ? <p className="text-sm text-muted">None required.</p> : (
                  <>
                    <p className="text-xs text-muted">{have} of {slots.length} linked</p>
                    <ul className="mt-2 space-y-1 text-sm">
                      {slots.map((s) => <li key={s.key} className="flex items-center gap-2">{linked.has(s.parameterKey) ? <CheckCircle2 aria-hidden className="h-4 w-4 text-ok" /> : <CircleDashed aria-hidden className="h-4 w-4 text-warn" />}{pw(s.parameterKey)}{!linked.has(s.parameterKey) && <Link href="/devices" className="ml-auto text-xs text-brand hover:underline">Link one</Link>}</li>)}
                    </ul>
                  </>
                );
              })()}
            </Card>
          </div>

          <div id="nameplate" className="scroll-mt-6">
            <Card title="Nameplate Details" icon={ClipboardList} action={missingSpecs ? <Chip tone="warn">{missingSpecs} missing</Chip> : undefined}>
              <p className="mb-3 text-sm text-soft">Copied from the plate on the equipment or the manufacturer&apos;s documents.</p>
              {a.specifications.length === 0 ? <Empty>No details needed for this kind of equipment.</Empty> : (
                <div className="space-y-4">
                  {[...new Set(a.specifications.map((s) => s.group))].map((grp) => (
                    <div key={grp}>
                      <p className="text-xs font-medium uppercase tracking-wide text-muted">{groupWords(grp)}</p>
                      <ul className="grid gap-x-6 sm:grid-cols-2">
                        {a.specifications.filter((s) => s.group === grp).map((s) => (
                          <li key={s.key} className="flex items-center justify-between gap-3 border-b border-line py-2 text-sm">
                            <span className="min-w-0">{s.label}</span>
                            {s.value === null ? (
                              specWriter ? (
                                <ModalForm triggerLabel="Add" triggerClassName={smallGhostCls} title={`Add ${s.label}`} description="Read it from the nameplate or the manufacturer's document, and name that document so someone can check it." action={recordSpecification.bind(null, id, s.dataType)} submitLabel="Save">
                                  <input type="hidden" name="fieldKey" value={s.key} />
                                  <input type="hidden" name="unit" value={s.unit ?? ''} />
                                  <Field label={`${s.label}${s.unit ? ` (${unitWords(s.unit)})` : ''}`}><input name="value" required className={inputCls} /></Field>
                                  <Field label="Document" hint="Without a document the value can't be checked">{sourceSelect('sourceReferenceId', false)}</Field>
                                </ModalForm>
                              ) : <span className="text-xs text-subtle">Not filled in</span>
                            ) : (
                              <span className="text-right"><b>{String(s.value)}{s.unit ? ` ${unitWords(s.unit)}` : ''}</b><span className={`block text-xs ${s.verified ? 'text-ok' : 'text-muted'}`}>{s.verified ? 'Checked' : 'Not checked yet'}</span></span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
          <p className="text-xs text-subtle" title={`${a.template.key} v${a.template.version}`}>Parts, readings and checks come from the standard setup for this kind of equipment.</p>
        </div>
      )}

      {tab === 'history' && <HistoryTab id={id} events={events} components={a.components} canAdd={hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')} canVoid={operator} />}
    </>
  );
}

function HistoryTab({ id, events, components, canAdd, canVoid }: { id: string; events: Awaited<ReturnType<typeof api<AssetEvent[]>>>; components: AssetDetail['components']; canAdd: boolean; canVoid: boolean }) {
  if (!events.ok) return <ApiError result={events} what="events" />;
  const live = events.data.filter((e) => !e.voidedAt);
  const crossed = events.data.filter((e) => e.voidedAt);
  const since = Date.now() - 90 * 86_400_000;
  const recent = (t: string) => live.filter((e) => e.eventType === t && new Date(e.occurredAt).getTime() >= since).length;
  const months = new Map<string, AssetEvent[]>();
  for (const e of live) {
    const k = new Date(e.occurredAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    months.set(k, [...(months.get(k) ?? []), e]);
  }
  const tiles: { label: string; value: number; tone: string }[] = [
    { label: 'Faults', value: recent('EQUIPMENT_FAULT'), tone: 'text-bad' },
    { label: 'Unexpected shutdowns', value: recent('ABNORMAL_SHUTDOWN'), tone: 'text-bad' },
    { label: 'Parts replaced', value: recent('COMPONENT_REPLACED'), tone: 'text-warn' },
    { label: 'Major repairs', value: recent('MAJOR_REPAIR'), tone: 'text-warn' },
  ];
  const row = (ev: AssetEvent): ReactNode => (
    <TimelineItem key={ev.id} tone={ev.voidedAt ? 'muted' : EVENT_TONE(ev.eventType)}>
      <div className={`flex flex-wrap items-start justify-between gap-2 ${ev.voidedAt ? 'opacity-60' : ''}`}>
        <div>
          <p className={`text-sm font-medium ${ev.voidedAt ? 'line-through' : ''}`}>{eventWords(ev.eventType)}{(ev.component?.label ?? ev.componentType) && <span className="font-normal text-muted">: {ev.component?.label ?? ev.componentType}</span>}</p>
          <p className="text-xs text-muted">{new Date(ev.occurredAt).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} · <TimeAgo at={ev.occurredAt} />{ev.source === 'TELEMETRY' && ' · noticed from the readings'}{ev.externalRef && ` · reference ${ev.externalRef}`}</p>
          {ev.description && <p className="mt-0.5 text-sm text-soft">{ev.description}</p>}
          {ev.voidedAt && <p className="mt-0.5 text-xs text-muted">Crossed out because: {ev.voidReason}</p>}
        </div>
        {!ev.voidedAt && canVoid && (
          <ModalForm triggerLabel="Cross out" plusIcon={false} triggerClassName={smallGhostCls} title="Cross Out This Entry" description="Use this when it was recorded by mistake. It stays in the history, marked as wrong, and no longer counts." action={voidAssetEvent.bind(null, id, ev.id)} submitLabel="Cross out">
            <Field label="What was wrong with it?"><input name="reason" required className={inputCls} /></Field>
          </ModalForm>
        )}
      </div>
    </TimelineItem>
  );
  return (
    <div className="space-y-6">
      <section>
        <p className="mb-2 text-sm text-muted">In the last 90 days</p>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {tiles.map((t) => <li key={t.label} className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)]"><p className={`text-2xl font-semibold tabular-nums ${t.value ? t.tone : 'text-subtle'}`}>{t.value}</p><p className="text-sm text-soft">{t.label}</p></li>)}
        </ul>
      </section>
      <Card title="What Has Happened" icon={History} action={canAdd ? (
        <ModalForm triggerLabel="Add New Event" triggerClassName={smallGhostCls} title="Add New Event" description="Record a fault, shutdown, part replacement or commissioning. Entries can't be edited later; a wrong one is crossed out with a reason." action={recordAssetEvent.bind(null, id)} submitLabel="Save">
          <Field label="What happened?"><select name="eventType" required className={inputCls}>{EVENT_TYPES.map((t) => <option key={t} value={t}>{eventWords(t)}</option>)}</select></Field>
          <Field label="When?" hint="Leave empty if it was just now"><input type="datetime-local" name="occurredAt" className={inputCls} /></Field>
          <Field label="Which part?">
            <select name="component" className={inputCls}>
              <option value="">The whole equipment</option>
              {components.map((c) => <option key={c.id} value={`id:${c.id}`}>{c.label}</option>)}
            </select>
          </Field>
          <Field label="What did you see?" hint="Optional"><input name="description" maxLength={2000} className={inputCls} /></Field>
          <Field label="Reference number" hint="Optional: a work order, alarm or report number"><input name="externalRef" maxLength={200} className={inputCls} /></Field>
        </ModalForm>
      ) : undefined}>
        <p className="mb-4 text-sm text-soft">Faults, shutdowns, part replacements and commissioning. Some checks count these, for example “inspect after repeated faults”, so keep it up to date.</p>
        {live.length === 0 ? <Empty>Nothing recorded yet.</Empty> : (
          <div className="space-y-5">
            {[...months].map(([m, list]) => (
              <div key={m}>
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">{m}</p>
                <ol className="ml-1 border-l border-line">{list.map(row)}</ol>
              </div>
            ))}
          </div>
        )}
        {crossed.length > 0 && (
          <details className="mt-5 border-t border-line pt-3">
            <summary className="cursor-pointer text-sm text-brand">{plural(crossed.length, 'crossed-out entry', 'crossed-out entries')}</summary>
            <ol className="ml-1 mt-3 border-l border-line">{crossed.map(row)}</ol>
          </details>
        )}
      </Card>
    </div>
  );
}
