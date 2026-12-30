import { AlertTriangle, CheckCircle2, CircleHelp, ClipboardList, Cog, Cpu, Factory, Gauge, History, Info, ListChecks, Radio, Ruler, SlidersHorizontal, Wrench } from 'lucide-react';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { AssetTabs, type AssetTab } from '@/components/asset-tabs';
import { RelatedConditionLinks, TimeAgo } from '@/components/condition-ui';
import { TimelineItem } from '@/components/explainer';
import { ModalForm } from '@/components/modal';
import { ApiError, Card, Chip, Empty, Field, ghostButtonCls, inputCls, PageHeader, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { relatedConditions } from '@/lib/condition-scope';
import { conditionWords, criticalityWords, eventWords, limitStatusWords, operatingStateWords, sensorHealthWords } from '@/lib/condition-words';
import { keyWords, paramWords, unitWords } from '@/lib/criteria-words';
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
interface DetectionReadiness {
  summary: { rules: number; ready: number; notApproved: number; requiresEngineeringConfiguration: number; requiresInstrumentation: number; notApplicable: number };
  requiresEngineeringConfiguration: { kind: string; key: string; rules: string[] }[];
  rules: { ruleKey: string; name: string; version: string; versionStatus: string; scope: string; approved: boolean; category: string; detectionMethod: string; severity: string; escalation: string[]; status: string; summary: string; gaps: { kind: string; key: string; detail: string; blocking: boolean }[] }[];
}
interface Procedure { procedureKey: string; title: string; equipmentTypes: string[] }
interface Readiness { procedure: { key: string; version: string; status: string }; issuable: boolean; issuableInSimulation: boolean; gaps: { kind: string; key: string; blocking: boolean; detail: string }[] }
interface Reference { id: string; referenceKey: string; title: string }
interface AssetEvent {
  id: string; eventType: string; occurredAt: string; source: string; componentType: string | null; description: string | null; externalRef: string | null;
  recordedBy: string; recordedAt: string; voidedAt: string | null; voidReason: string | null; component: { id: string; label: string } | null;
}

const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
const pw = (k: string | null | undefined) => cap(paramWords(k ?? undefined));
const CONDITION_STYLE: Record<string, { box: string; icon: typeof CheckCircle2; iconCls: string }> = {
  NORMAL: { box: 'border-ok/30 bg-ok/5', icon: CheckCircle2, iconCls: 'text-ok' },
  WATCH: { box: 'border-info/30 bg-info/5', icon: Info, iconCls: 'text-info' },
  WARNING: { box: 'border-warn/30 bg-warn/5', icon: AlertTriangle, iconCls: 'text-warn' },
  CRITICAL: { box: 'border-bad/30 bg-bad/5', icon: AlertTriangle, iconCls: 'text-bad' },
};
const OUTCOME: Record<string, { label: string; cls: string }> = {
  TRIGGERED: { label: 'Found a problem', cls: 'text-bad' }, NOT_TRIGGERED: { label: 'OK', cls: 'text-ok' }, NOT_EVALUABLE: { label: 'Couldn’t check', cls: 'text-muted' },
};
const RULE_STATUS: Record<string, { label: string; cls: string }> = {
  READY: { label: 'Running', cls: 'text-ok' }, NOT_APPROVED: { label: 'Not approved for use yet', cls: 'text-muted' },
  REQUIRES_ENGINEERING_CONFIGURATION: { label: 'Needs values from an engineer', cls: 'text-warn' }, REQUIRES_INSTRUMENTATION: { label: 'Needs a sensor', cls: 'text-warn' },
};

/** Approved limits in a sentence: "Normal 18–24 °C. Warning below 16 or above 26. Urgent above 30." */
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
  const missingLimits = a.parameters.filter((p) => p.limitStatus === 'UNCONFIGURED').length;
  const missingSettings = a.settings.filter((s) => s.status === 'UNCONFIGURED').length;
  const missingSpecs = a.specifications.filter((s) => s.value === null).length;
  const setupGaps = missingLimits + missingSettings;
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

  return (
    <>
      <PageHeader
        title={a.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{a.equipmentType}</span>
            <span className="font-mono text-xs text-subtle">{a.assetTag}</span>
            <Link href={`/facilities/${a.facility.id}`} className="inline-flex items-center gap-1 text-brand hover:underline"><Factory aria-hidden className="h-3.5 w-3.5" />{a.facility.name}</Link>
            {a.criticality && <Chip tone={a.criticality === 'CRITICAL' ? 'bad' : a.criticality === 'HIGH' ? 'warn' : 'neutral'}>{criticalityWords(a.criticality)} importance</Chip>}
            {a.template.illustrative && <Chip tone="info">Sample content</Chip>}
          </span>
        }
        action={operator ? (
          <div className="flex flex-wrap gap-2">
            <ActionForm action={setMonitoring.bind(null, id, !a.monitoringEnabled)} submitLabel={a.monitoringEnabled ? 'Stop watching' : 'Start watching'} submitClassName={ghostButtonCls} />
            <ActionForm action={evaluateNow.bind(null, id)} submitLabel="Check now" submitClassName={ghostButtonCls} />
          </div>
        ) : undefined}
      />
      <AssetTabs id={id} current={tab} setupGaps={setupGaps} />

      {tab === 'overview' && (
        <div className="space-y-6">
          <RelatedConditionLinks params={{ assetId: id }} {...related} />

          {!condition.ok ? <ApiError result={condition} what="condition" /> : (() => {
            const c = condition.data;
            const w = conditionWords[c.condition] ?? { label: c.condition, text: '' };
            const st = CONDITION_STYLE[c.condition] ?? { box: 'border-line bg-inset', icon: CircleHelp, iconCls: 'text-muted' };
            return (
              <section className={`rounded-2xl border p-5 ${st.box}`}>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex gap-3">
                    <st.icon aria-hidden className={`h-8 w-8 shrink-0 ${st.iconCls}`} />
                    <div>
                      <p className="text-lg font-semibold">{w.label}</p>
                      <p className="text-sm text-soft">{w.text}</p>
                      {!a.monitoringEnabled && <p className="mt-1 text-sm text-warn">This equipment is not being watched, so nothing new is checked.</p>}
                    </div>
                  </div>
                  {c.operatingState && <p className="text-sm text-soft" title={c.operatingState.reason}><span className="text-muted">Right now: </span><b>{operatingStateWords(c.operatingState.state)}</b><span className="block text-xs text-muted">checked <TimeAgo at={c.operatingState.evaluatedAt} /></span></p>}
                </div>
                {c.instrumentationIssues > 0 && <p className="mt-3 text-sm"><Link href="/condition?kind=instrumentation" className="font-medium text-brand hover:underline">{c.instrumentationIssues} sensor or connection problem{c.instrumentationIssues === 1 ? '' : 's'}</Link><span className="text-soft">: readings affected by {c.instrumentationIssues === 1 ? 'it' : 'them'} can’t be trusted until fixed.</span></p>}
                {c.rules.length > 0 && (
                  <ul className="mt-4 divide-y divide-line rounded-xl border border-line bg-surface">
                    {c.rules.map((r) => {
                      const o = r.lastOutcome ? OUTCOME[r.lastOutcome] : undefined;
                      return (
                        <li key={r.ruleKey} className="px-4 py-3 text-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium">{r.name}</span>
                            <span className={`text-xs font-medium ${o?.cls ?? 'text-muted'}`}>{o?.label ?? 'Not checked yet'}{r.lastEvaluation && <span className="font-normal text-muted"> · <TimeAgo at={r.lastEvaluation.evaluatedAt} /></span>}</span>
                          </div>
                          {r.lastEvaluation?.explanation && <p className="mt-1 text-soft">{r.lastEvaluation.explanation}</p>}
                          {r.lastEvaluation?.simulation && <p className="mt-1 text-xs text-muted">Practice run: this check is not approved for use yet, so it never raises alerts.</p>}
                          {r.lastEvaluation?.reasons?.length ? <details className="mt-1 text-xs text-muted"><summary className="cursor-pointer text-brand">Why?</summary><ul className="ml-4 mt-1 list-disc">{r.lastEvaluation.reasons.map((x) => <li key={x}>{x}</li>)}</ul></details> : null}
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
                    <p className="mt-1 text-2xl font-semibold tabular-nums">{p.latest ? String(p.latest.value) : '—'} <span className="text-sm font-normal text-muted">{unitWords(p.unit)}</span></p>
                    <p className="mt-1 text-xs">
                      {!p.latest ? <span className="text-muted">No readings yet</span>
                        : p.stale ? <span className="text-warn">Old reading, <TimeAgo at={p.latest.measuredAt} /></span>
                        : p.latest.quality !== 'GOOD' ? <span className="text-warn">{p.latest.quality === 'BAD' ? 'Poor' : 'Uncertain'} quality · <TimeAgo at={p.latest.measuredAt} /></span>
                        : <span className="text-muted"><TimeAgo at={p.latest.measuredAt} /></span>}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            {condition.ok && condition.data.sensorHealth && condition.data.sensorHealth.length > 0 && (() => {
              const bad = condition.data.sensorHealth.filter((f) => f.status !== 'OK');
              return bad.length === 0 ? <p className="mt-3 flex items-center gap-1.5 text-xs text-ok"><CheckCircle2 aria-hidden className="h-3.5 w-3.5" />All {condition.data.sensorHealth.length} sensors are working.</p> : (
                <ul className="mt-4 space-y-1.5 rounded-xl border border-warn/30 bg-warn/5 p-3 text-sm">
                  {bad.map((f) => <li key={`${f.parameterKey}:${f.externalRef}`} className="flex gap-2"><Radio aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-warn" /><span><b>{pw(f.parameterKey)} sensor: {sensorHealthWords(f.status).toLowerCase()}</b><span className="text-soft">. {f.explanation}</span></span></li>)}
                </ul>
              );
            })()}
          </Card>

          {d && (
            <Card title="Ready to Watch?" icon={ListChecks} action={<Link href={`/assets/${id}?tab=setup`} className="text-xs text-brand hover:underline">Open setup</Link>}>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                <p className="text-sm"><b className="text-lg">{d.summary.ready}</b> of {d.summary.rules - d.summary.notApplicable} checks can run</p>
                <div className="h-2 min-w-[10rem] flex-1 overflow-hidden rounded-full bg-inset"><div className="h-full rounded-full bg-ok" style={{ width: `${d.summary.rules - d.summary.notApplicable ? (d.summary.ready / (d.summary.rules - d.summary.notApplicable)) * 100 : 0}%` }} /></div>
              </div>
              {(setupGaps > 0 || d.summary.requiresInstrumentation > 0) && (
                <ul className="mt-3 space-y-1 text-sm text-soft">
                  {missingLimits > 0 && <li>• {missingLimits} reading{missingLimits === 1 ? '' : 's'} still need{missingLimits === 1 ? 's' : ''} approved limits</li>}
                  {missingSettings > 0 && <li>• {missingSettings} setting{missingSettings === 1 ? '' : 's'} still need{missingSettings === 1 ? 's' : ''} a value</li>}
                  {d.summary.requiresInstrumentation > 0 && <li>• {d.summary.requiresInstrumentation} check{d.summary.requiresInstrumentation === 1 ? '' : 's'} need{d.summary.requiresInstrumentation === 1 ? 's' : ''} a sensor that isn’t linked</li>}
                </ul>
              )}
              <p className="mt-3 text-xs text-muted">Nothing is guessed: a check only runs once an HVAC engineer has entered values from the manufacturer’s documents and a second engineer has approved them.</p>
            </Card>
          )}
        </div>
      )}

      {tab === 'setup' && (
        <div className="space-y-6">
          <Card title="Checks on This Equipment" icon={ListChecks}>
            {!detection.ok ? <ApiError result={detection} what="checks" /> : shownRules.length === 0 ? <Empty>No checks apply to this kind of equipment.</Empty> : (
              <ul className="divide-y divide-line">
                {shownRules.map((r) => {
                  const s = RULE_STATUS[r.status] ?? { label: r.status.replaceAll('_', ' ').toLowerCase(), cls: 'text-muted' };
                  return (
                    <li key={r.ruleKey} className="py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="flex items-center gap-2 font-medium">{r.status === 'READY' ? <CheckCircle2 aria-hidden className="h-4 w-4 text-ok" /> : <CircleHelp aria-hidden className="h-4 w-4 text-subtle" />}{r.name}</span>
                        <span className={`text-xs font-medium ${s.cls}`}>{s.label}</span>
                      </div>
                      {r.summary && <p className="ml-6 mt-0.5 text-sm text-soft">{r.summary}</p>}
                      {r.gaps.length > 0 && <ul className="ml-6 mt-1 space-y-0.5 text-xs text-muted">{r.gaps.map((g) => <li key={`${g.kind}:${g.key}`}>• {g.detail}{g.blocking ? '' : ' (optional)'}</li>)}</ul>}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card title="Limits" icon={Ruler} action={engineer ? (
            <ModalForm wide triggerLabel="Add New Limits" triggerClassName={smallGhostCls} title="Add New Limits" description="Take every number from the document you name. Another HVAC engineer checks them against it before they are used." action={proposeLimitSet.bind(null, id)} submitLabel="Send for approval">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Reading"><select name="parameterKey" className={inputCls}>{a.parameters.filter((p) => p.limitStatus !== 'NOT_REQUIRED').map((p) => <option key={p.key} value={p.key}>{pw(p.key)} ({unitWords(p.unit)})</option>)}</select></Field>
                <Field label="Unit" hint="The same unit as the reading, e.g. Pa, degC"><input name="unit" required className={inputCls} /></Field>
              </div>
              <p className="text-xs text-muted">Fill in only the values the document gives.</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Design value"><input name="design" type="number" step="any" className={inputCls} /></Field>
                <Field label="Normally at least"><input name="expected_min" type="number" step="any" className={inputCls} /></Field>
                <Field label="Normally at most"><input name="expected_max" type="number" step="any" className={inputCls} /></Field>
                <Field label="Warn below"><input name="warning_low" type="number" step="any" className={inputCls} /></Field>
                <Field label="Warn above"><input name="warning_high" type="number" step="any" className={inputCls} /></Field>
                <span />
                <Field label="Urgent below"><input name="critical_low" type="number" step="any" className={inputCls} /></Field>
                <Field label="Urgent above"><input name="critical_high" type="number" step="any" className={inputCls} /></Field>
              </div>
              <Field label="Only in this operating mode" hint="Optional, e.g. running"><input name="operatingMode" className={inputCls} /></Field>
              <Field label="Where exactly in the document?" hint="Page, table or calculation"><textarea name="rationale" required minLength={10} className={inputCls} /></Field>
              <Field label="Document" hint="Add documents under Engineering → Approvals → Sources">{sourceSelect('sourceReferenceIds', true)}</Field>
            </ModalForm>
          ) : undefined}>
            <ul className="divide-y divide-line">
              {a.parameters.map((p) => (
                <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="font-medium">{pw(p.key)} <span className="text-xs font-normal text-muted">{unitWords(p.unit)}</span></p>
                    {p.approvedLimitSet && <p className="text-sm text-soft">{limitWords(p.approvedLimitSet, p.unit)}</p>}
                    {p.pendingLimitSet && <p className="text-xs text-warn">Waiting for approval: {limitWords(p.pendingLimitSet, p.unit)}</p>}
                  </div>
                  <span className={`text-xs font-medium ${p.limitStatus === 'APPROVED' ? 'text-ok' : p.limitStatus === 'UNCONFIGURED' ? 'text-warn' : 'text-muted'}`}>{limitStatusWords(p.limitStatus)}</span>
                </li>
              ))}
            </ul>
          </Card>

          <div className="grid gap-6 xl:grid-cols-2">
            <Card title="Settings" icon={SlidersHorizontal} action={engineer ? (
              <ModalForm triggerLabel="Add New Setting" triggerClassName={smallGhostCls} title="Add New Setting" description="Another HVAC engineer approves it before it is used." action={proposeSetting.bind(null, id)} submitLabel="Send for approval">
                <Field label="Setting"><select name="settingKey" className={inputCls}>{a.settings.map((s) => <option key={s.key} value={s.key}>{s.label || keyWords(s.key)} ({unitWords(s.unit)})</option>)}</select></Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Value"><input name="value" type="number" step="any" required className={inputCls} /></Field>
                  <Field label="Unit"><input name="unit" required className={inputCls} /></Field>
                </div>
                <Field label="Where does it come from?"><textarea name="rationale" required minLength={10} className={inputCls} /></Field>
                <Field label="Document" hint="Add documents under Engineering → Approvals → Sources">{sourceSelect('sourceReferenceIds', true)}</Field>
              </ModalForm>
            ) : undefined}>
              {a.settings.length === 0 ? <Empty>No settings for this kind of equipment.</Empty> : (
                <ul className="divide-y divide-line">
                  {a.settings.map((s) => (
                    <li key={s.key} className="flex items-start justify-between gap-3 py-2.5">
                      <div className="min-w-0"><p className="text-sm font-medium">{s.label || keyWords(s.key)}</p><p className="text-xs text-muted">{s.purpose}</p></div>
                      <span className="text-right text-sm">{s.approved ? <b>{s.approved.valueNumber} {unitWords(s.unit)}</b> : <span className="text-xs text-warn">{s.status === 'UNCONFIGURED' ? 'No value yet' : 'Waiting for approval'}</span>}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title="Parts and Sensors" icon={Cpu}>
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Parts</p>
              <ul className="mt-1 flex flex-wrap gap-1.5">{a.components.map((c) => <li key={c.id}><Chip>{c.label}</Chip></li>)}</ul>
              <p className="mt-4 text-xs font-medium uppercase tracking-wide text-muted">Sensors it must have</p>
              <ul className="mt-1 flex flex-wrap gap-1.5">{a.sensorSlots.filter((s) => s.classification === 'MANDATORY').map((s) => <li key={s.key}><Chip tone="info">{pw(s.parameterKey)}</Chip></li>)}</ul>
            </Card>
          </div>

          <Card title="Nameplate Details" icon={ClipboardList} action={missingSpecs ? <span className="text-xs text-muted">{missingSpecs} not recorded yet</span> : undefined}>
            <p className="mb-3 text-sm text-soft">Values from the equipment&apos;s nameplate or the manufacturer&apos;s documents.</p>
            <ul className="grid gap-x-6 sm:grid-cols-2">
              {a.specifications.map((s) => (
                <li key={s.key} className="flex items-center justify-between gap-3 border-b border-line py-2 text-sm">
                  <span className="min-w-0"><span className="block">{s.label}</span><span className="text-xs text-muted">{s.group}</span></span>
                  {s.value === null ? (
                    specWriter ? (
                      <ModalForm triggerLabel="Add value" triggerClassName={smallGhostCls} title={`Add ${s.label}`} description="Read it from the nameplate or the manufacturer's document, and name that document so the value can be checked." action={recordSpecification.bind(null, id, s.dataType)} submitLabel="Save value">
                        <input type="hidden" name="fieldKey" value={s.key} />
                        <input type="hidden" name="unit" value={s.unit ?? ''} />
                        <Field label={`${s.label}${s.unit ? ` (${unitWords(s.unit)})` : ''}`}><input name="value" required className={inputCls} /></Field>
                        <Field label="Document" hint="Without a document the value can't be checked">{sourceSelect('sourceReferenceId', false)}</Field>
                      </ModalForm>
                    ) : <span className="text-xs text-subtle">Not recorded</span>
                  ) : (
                    <span className="text-right"><b>{String(s.value)}{s.unit ? ` ${unitWords(s.unit)}` : ''}</b><span className={`block text-xs ${s.verified ? 'text-ok' : 'text-muted'}`}>{s.verified ? 'Checked' : 'Not checked yet'}</span></span>
                  )}
                </li>
              ))}
            </ul>
          </Card>

          <Card title="Maintenance Procedures" icon={Wrench}>
            {procs.length === 0 ? <Empty>No procedures for {a.equipmentType} yet.</Empty> : (
              <ul className="divide-y divide-line">
                {readiness.map((r, i) => !r.ok ? <li key={i} className="py-2"><ApiError result={r} what="procedure" /></li> : (
                  <li key={r.data.procedure.key} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-2 font-medium">{r.data.issuable ? <CheckCircle2 aria-hidden className="h-4 w-4 text-ok" /> : <CircleHelp aria-hidden className="h-4 w-4 text-subtle" />}{procs[i]!.title}</span>
                      <span className={`text-xs font-medium ${r.data.issuable ? 'text-ok' : 'text-warn'}`}>{r.data.issuable ? 'Ready to use' : `${r.data.gaps.filter((g) => g.blocking).length} thing(s) missing`}</span>
                    </div>
                    {r.data.gaps.length > 0 && <ul className="ml-6 mt-1 space-y-0.5 text-xs text-muted">{r.data.gaps.map((g) => <li key={`${g.kind}:${g.key}`}>• {g.detail}</li>)}</ul>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <p className="flex items-center gap-1.5 text-xs text-subtle"><Cog aria-hidden className="h-3.5 w-3.5" />Equipment type {a.template.key}, version {a.template.version}</p>
        </div>
      )}

      {tab === 'history' && (
        <Card title="What Has Happened" icon={History} action={hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER') ? (
          <ModalForm triggerLabel="Add New Event" triggerClassName={smallGhostCls} title="Add New Event" description="A fault, shutdown, part replacement or commissioning. Events can't be edited; a wrong one is crossed out with a reason." action={recordAssetEvent.bind(null, id)} submitLabel="Save event">
            <Field label="What happened?"><select name="eventType" required className={inputCls}>{EVENT_TYPES.map((t) => <option key={t} value={t}>{eventWords(t)}</option>)}</select></Field>
            <Field label="When" hint="Leave empty for now"><input type="datetime-local" name="occurredAt" className={inputCls} /></Field>
            <Field label="Which part?">
              <select name="component" className={inputCls}>
                <option value="">The whole equipment</option>
                {a.components.map((c) => <option key={c.id} value={`id:${c.id}`}>{c.label}</option>)}
              </select>
            </Field>
            <Field label="Details" hint="Optional"><input name="description" maxLength={2000} className={inputCls} /></Field>
            <Field label="Reference" hint="Optional: a work order, alarm or report number"><input name="externalRef" maxLength={200} className={inputCls} /></Field>
          </ModalForm>
        ) : undefined}>
          <p className="mb-4 text-sm text-soft">Faults, shutdowns, part replacements and commissioning. Some checks count these, for example “inspect after three faults”.</p>
          {!events.ok ? <ApiError result={events} what="events" /> : events.data.length === 0 ? <Empty>Nothing recorded yet.</Empty> : (
            <ol className="ml-1 border-l border-line">
              {events.data.map((ev) => (
                <TimelineItem key={ev.id} tone={ev.voidedAt ? 'muted' : ev.eventType === 'EQUIPMENT_FAULT' || ev.eventType === 'ABNORMAL_SHUTDOWN' ? 'bad' : ev.eventType.includes('COMMISSIONED') ? 'ok' : 'warn'}>
                  <div className={`flex flex-wrap items-start justify-between gap-2 ${ev.voidedAt ? 'opacity-60' : ''}`}>
                    <div>
                      <p className={`text-sm font-medium ${ev.voidedAt ? 'line-through' : ''}`}>{eventWords(ev.eventType)}{(ev.component?.label ?? ev.componentType) && <span className="font-normal text-muted">: {ev.component?.label ?? ev.componentType}</span>}</p>
                      <p className="text-xs text-muted"><TimeAgo at={ev.occurredAt} />{ev.externalRef && ` · ref ${ev.externalRef}`}{ev.source !== 'MANUAL' && ` · from ${ev.source.toLowerCase()}`}</p>
                      {ev.description && <p className="mt-0.5 text-sm text-soft">{ev.description}</p>}
                      {ev.voidedAt && <p className="mt-0.5 text-xs text-muted">Crossed out: {ev.voidReason}</p>}
                    </div>
                    {!ev.voidedAt && operator && (
                      <ModalForm triggerLabel="Cross out" plusIcon={false} triggerClassName={smallGhostCls} title="Cross Out This Event" description="It stays in the history, marked as wrong, and no longer counts." action={voidAssetEvent.bind(null, id, ev.id)} submitLabel="Cross out">
                        <Field label="Why is it wrong?"><input name="reason" required className={inputCls} /></Field>
                      </ModalForm>
                    )}
                  </div>
                </TimelineItem>
              ))}
            </ol>
          )}
        </Card>
      )}
    </>
  );
}
