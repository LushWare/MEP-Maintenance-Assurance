import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ModalForm } from '@/components/modal';
import { ApiError, Badge, Card, Empty, Field, fmtDate, ghostButtonCls, inputCls, PageHeader, smallGhostCls, Table, Td } from '@/components/ui';
import { RelatedConditionLinks } from '@/components/condition-ui';
import { api } from '@/lib/api';
import { relatedConditions } from '@/lib/condition-scope';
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

function limitsText(l: LimitSet | null, unit: string): string {
  if (!l) return '';
  const parts = [
    l.criticalLow != null && `crit ≤ ${l.criticalLow}`, l.warningLow != null && `warn ≤ ${l.warningLow}`, l.designValue != null && `design ${l.designValue}`,
    l.warningHigh != null && `warn ≥ ${l.warningHigh}`, l.criticalHigh != null && `crit ≥ ${l.criticalHigh}`,
  ].filter(Boolean);
  return `v${l.version}: ${parts.join(' · ')} ${unit}`;
}

export default async function AssetPage(props: PageProps<'/assets/[id]'>) {
  const { id } = await props.params;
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
  if (!asset.ok) return <ApiError result={asset} what="asset" />;
  const a = asset.data;
  const procs = procedures.ok ? [...new Map(procedures.data.filter((p) => p.equipmentTypes.includes(a.equipmentType)).map((p) => [p.procedureKey, p])).values()] : [];
  const readiness = await Promise.all(procs.map((p) => api<Readiness>(`/api/assurance/v1/assets/${id}/procedures/${encodeURIComponent(p.procedureKey)}/readiness`)));
  const unconfigured = a.parameters.filter((p) => p.limitStatus === 'UNCONFIGURED').length + a.settings.filter((s) => s.status === 'UNCONFIGURED').length;
  const refs = references.ok ? references.data : [];
  const sourceSelect = (name: string, required: boolean) => (
    <select name={name} required={required} defaultValue="" className={inputCls}>
      <option value="" disabled={required}>{refs.length ? (required ? 'Choose a source' : 'No source') : 'No sources yet'}</option>
      {refs.map((r) => <option key={r.id} value={r.id}>{r.title ?? r.referenceKey}</option>)}
    </select>
  );

  const specWriter = hasRole(session, 'HVAC_ENGINEER', 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR');
  return (
    <>
      <PageHeader
        title={`${a.assetTag} · ${a.name}`}
        subtitle={<>{a.equipmentType} at <Link href={`/facilities/${a.facility.id}`} className="text-brand hover:underline">{a.facility.code}</Link> · template {a.template.key}@{a.template.version} <Badge status={a.template.status} />{a.template.illustrative && <> <Badge status="UNKNOWN" label="illustrative content" /></>}</>}
        action={
          <div className="flex gap-2">
            {hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER') && (
              <>
                <ActionForm action={setMonitoring.bind(null, id, !a.monitoringEnabled)} submitLabel={a.monitoringEnabled ? 'Disable monitoring' : 'Enable monitoring'} submitClassName={ghostButtonCls} />
                <ActionForm action={evaluateNow.bind(null, id)} submitLabel="Evaluate rules now" submitClassName={ghostButtonCls} />
              </>
            )}
          </div>
        }
      />
      <RelatedConditionLinks params={{ assetId: id }} {...related} className="mb-6" />
      {unconfigured > 0 && (
        <div role="note" className="mb-6 rounded-lg border border-line bg-inset p-3 text-sm">
          <strong>{unconfigured}</strong> limits and settings are unconfigured. Rules that depend on them report <Badge status="NOT_EVALUABLE" /> until an HVAC engineer enters values from OEM documentation and a second engineer approves them. Nothing is defaulted.
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        <Card title={<>Condition {condition.ok && <Badge status={condition.data.condition} />} {condition.ok && condition.data.operatingState && <Badge status={condition.data.operatingState.state === 'UNKNOWN' ? 'UNKNOWN' : 'INFO'} label={`state ${condition.data.operatingState.state.toLowerCase()}`} title={condition.data.operatingState.reason} />}</>}>
          {condition.ok && condition.data.instrumentationIssues > 0 && (
            <p className="mb-2 rounded border border-info/30 bg-info/5 p-2 text-xs"><Link href={`/condition?kind=instrumentation`} className="font-medium text-brand hover:underline">{condition.data.instrumentationIssues} sensor or communication issue(s)</Link>: the condition of the affected parameters is unknown, not normal.</p>
          )}
          {!condition.ok ? <ApiError result={condition} what="condition" /> : condition.data.rules.length === 0 ? <Empty>Not evaluated yet. Enable monitoring and send telemetry, or evaluate now.</Empty> : (
            <ul className="divide-y divide-line text-sm">
              {condition.data.rules.map((r) => (
                <li key={r.ruleKey} className="py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{r.name}</span>
                    {r.lastOutcome && <Badge status={r.lastOutcome} />}
                    {r.lastEvaluation?.simulation && <Badge status="SIMULATION" label="simulation: rule not approved" />}
                    <span className="text-xs text-muted">{r.lastEvaluation?.operatingMode} · {fmtDate(r.lastEvaluation?.evaluatedAt)}</span>
                  </div>
                  <p className="mt-1 text-soft">{r.lastEvaluation?.explanation}</p>
                  {r.lastEvaluation?.reasons?.length ? <details className="mt-1 text-xs text-muted"><summary className="cursor-pointer">Why?</summary><ul className="ml-4 list-disc">{r.lastEvaluation.reasons.map((x) => <li key={x}>{x}</li>)}</ul></details> : null}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Live Data">
          {!latest.ok ? <ApiError result={latest} what="telemetry" /> : latest.data.parameters.length === 0 ? <Empty>No sensors mapped to this asset (IoT devices page).</Empty> : (
            <Table head={['Parameter', 'Value', 'Quality', 'Measured']}>
              {latest.data.parameters.map((p) => (
                <tr key={p.dataPoint.externalRef}>
                  <Td>{p.parameterKey}<div className="text-xs text-muted">{p.dataPoint.externalRef}</div></Td>
                  <Td>{p.latest ? `${String(p.latest.value)} ${p.unit}` : '—'}</Td>
                  <Td>{p.latest ? <Badge status={p.latest.quality} /> : <Badge status="UNKNOWN" label="no data" />}{p.stale && <> <Badge status="STALE" label="stale" /></>}</Td>
                  <Td className="text-xs">{fmtDate(p.latest?.measuredAt)}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card title="Sensor Health">
          {!condition.ok ? <ApiError result={condition} what="sensor health" /> : !condition.data.sensorHealth?.length ? <Empty>No sensor health yet (no mapped sensors, or not evaluated since Phase 4).</Empty> : (
            <Table head={['Parameter', 'Status', 'Detail']}>
              {condition.data.sensorHealth.map((f) => (
                <tr key={`${f.parameterKey}:${f.externalRef}`}>
                  <Td>{f.parameterKey}<div className="text-xs text-muted">{f.externalRef}</div></Td>
                  <Td><Badge status={f.status === 'OK' ? 'GOOD' : f.status === 'INACTIVE' ? 'UNKNOWN' : f.status === 'CALIBRATION_OVERDUE' ? 'UNCERTAIN' : 'BAD'} label={f.status.replaceAll('_', ' ').toLowerCase()} /></Td>
                  <Td className="text-xs text-soft">{f.explanation}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card title="Detection Readiness" action={<span className="flex gap-3"><Link className="text-sm text-brand hover:underline" href={`/assets/${a.id}/context`}>Operating context</Link><Link className="text-sm text-brand hover:underline" href={`/assets/${a.id}/baselines`}>Baselines</Link></span>}>
          {!detection.ok ? <ApiError result={detection} what="detection readiness" /> : (
            <div className="space-y-3 text-sm">
              <p className="text-xs text-muted">{detection.data.summary.ready} of {detection.data.summary.rules} rules ready · {detection.data.summary.notApproved} not approved for this tenant · {detection.data.summary.requiresEngineeringConfiguration} need engineering configuration · {detection.data.summary.requiresInstrumentation} need sensors · {detection.data.summary.notApplicable} not applicable</p>
              {detection.data.requiresEngineeringConfiguration.length > 0 && (
                <div className="rounded border border-line bg-inset p-2 text-xs">
                  <strong>Requires engineering configuration</strong> (approved values from OEM data or commissioning; nothing is defaulted):
                  <ul className="ml-4 mt-1 list-disc">{detection.data.requiresEngineeringConfiguration.map((g) => <li key={`${g.kind}:${g.key}`}><span className="font-mono">{g.key}</span> ({g.kind.toLowerCase()}) for {g.rules.join(', ')}</li>)}</ul>
                </div>
              )}
              <ul className="divide-y divide-line">
                {detection.data.rules.filter((r) => r.status !== 'NOT_APPLICABLE').map((r) => (
                  <li key={r.ruleKey} className="py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{r.name}</span>
                      <Badge status={r.status === 'READY' ? 'APPROVED' : r.status === 'NOT_APPROVED' ? 'SIMULATION' : 'NOT_EVALUABLE'} label={r.status.replaceAll('_', ' ').toLowerCase()} />
                      <span className="text-xs text-muted">{r.ruleKey} v{r.version} · {r.category.replaceAll('_', ' ').toLowerCase()} · {r.detectionMethod.toLowerCase()}{r.escalation.length ? ` · escalates to ${r.escalation.join(', ')}` : ''}</span>
                    </div>
                    {r.gaps.length > 0 && <ul className="ml-4 mt-1 list-disc text-xs text-soft">{r.gaps.map((g) => <li key={`${g.kind}:${g.key}`}><span className="font-mono">{g.kind}</span> {g.detail}{g.blocking ? '' : ' (not blocking)'}</li>)}</ul>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        <Card title="Procedure Readiness" className="xl:col-span-2">
          {procs.length === 0 ? <Empty>No procedures for {a.equipmentType}.</Empty> : (
            <div className="space-y-4">
              {readiness.map((r, i) => !r.ok ? <ApiError key={i} result={r} what="readiness" /> : (
                <div key={r.data.procedure.key}>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium">{procs[i]!.title}</span>
                    <span className="text-xs text-muted">{r.data.procedure.key} v{r.data.procedure.version}</span>
                    <Badge status={r.data.procedure.status} />
                    {r.data.issuable ? <Badge status="APPROVED" label="issuable" /> : <Badge status="NOT_EVALUABLE" label={`${r.data.gaps.filter((g) => g.blocking).length} blocking gaps`} />}
                  </div>
                  {r.data.gaps.length > 0 && (
                    <ul className="mt-1 ml-4 list-disc text-xs text-soft">{r.data.gaps.map((g) => <li key={`${g.kind}:${g.key}`}><span className="font-mono">{g.kind}</span> {g.key}: {g.detail}</li>)}</ul>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Parameters and Limits" action={engineer ? (
          <ModalForm wide triggerLabel="Add New Limits" triggerClassName={smallGhostCls} title="Add New Limits" description="Proposed for approval: another HVAC engineer checks them against the cited source. Take every value from that source." action={proposeLimitSet.bind(null, id)} submitLabel="Propose for approval">
                <Field label="Parameter"><select name="parameterKey" className={inputCls}>{a.parameters.filter((p) => p.limitStatus !== 'NOT_REQUIRED').map((p) => <option key={p.key} value={p.key}>{p.key} ({p.unit})</option>)}</select></Field>
                <Field label="Unit" hint="Must equal the parameter's canonical unit"><input name="unit" required className={inputCls} /></Field>
                <div className="grid grid-cols-2 gap-2">
                  {['design', 'warning_low', 'warning_high', 'critical_low', 'critical_high', 'expected_min', 'expected_max'].map((l) => <Field key={l} label={l}><input name={l} type="number" step="any" className={inputCls} /></Field>)}
                </div>
                <Field label="Operating mode (optional)"><input name="operatingMode" className={inputCls} /></Field>
                <Field label="Rationale" hint="Document, page, calculation"><textarea name="rationale" required minLength={10} className={inputCls} /></Field>
                <Field label="Source" hint="The document the values come from. Add new sources on Engineering → Approvals.">{sourceSelect('sourceReferenceIds', true)}</Field>
          </ModalForm>
        ) : undefined}>
          <Table head={['Parameter', 'Unit', 'Limits']}>
            {a.parameters.map((p) => (
              <tr key={p.id}>
                <Td className="font-mono text-xs">{p.key}</Td>
                <Td>{p.unit}</Td>
                <Td><Badge status={p.limitStatus} />{p.approvedLimitSet && <div className="mt-1 text-xs text-soft">{limitsText(p.approvedLimitSet, p.unit)}</div>}{p.pendingLimitSet && <div className="mt-1 text-xs text-warn">pending {limitsText(p.pendingLimitSet, p.unit)}</div>}</Td>
              </tr>
            ))}
          </Table>
        </Card>

        <Card title="Settings" action={engineer ? (
          <ModalForm triggerLabel="Add New Setting" triggerClassName={smallGhostCls} title="Add New Setting" description="Proposed for approval by another HVAC engineer." action={proposeSetting.bind(null, id)} submitLabel="Propose for approval">
                <Field label="Setting"><select name="settingKey" className={inputCls}>{a.settings.map((s) => <option key={s.key} value={s.key}>{s.key} ({s.unit})</option>)}</select></Field>
                <Field label="Value"><input name="value" type="number" step="any" required className={inputCls} /></Field>
                <Field label="Unit"><input name="unit" required className={inputCls} /></Field>
                <Field label="Rationale"><textarea name="rationale" required minLength={10} className={inputCls} /></Field>
                <Field label="Source" hint="The document the values come from. Add new sources on Engineering → Approvals.">{sourceSelect('sourceReferenceIds', true)}</Field>
          </ModalForm>
        ) : undefined}>
          <Table head={['Setting', 'Value', 'Status']}>
            {a.settings.map((s) => (
              <tr key={s.key}>
                <Td><span className="font-mono text-xs">{s.key}</span><div className="text-xs text-muted">{s.purpose}</div></Td>
                <Td>{s.approved ? `${s.approved.valueNumber} ${s.unit}` : '—'}</Td>
                <Td><Badge status={s.status} /></Td>
              </tr>
            ))}
          </Table>
        </Card>

        <Card title="Nameplate and OEM Values" className="xl:col-span-2">
          <Table head={['Field', 'Group', 'Value', 'Verified']}>
            {a.specifications.map((s) => (
              <tr key={s.key}>
                <Td>{s.label}<div className="font-mono text-xs text-muted">{s.key}</div></Td>
                <Td>{s.group}</Td>
                <Td>{s.value === null ? '—' : `${String(s.value)}${s.unit ? ` ${s.unit}` : ''}`}</Td>
                <Td>
                  {s.value === null ? <Badge status="UNKNOWN" label="not recorded" /> : s.verified ? <Badge status="APPROVED" label="verified" /> : <Badge status="IN_REVIEW" label="unverified" />}
                  {s.value === null && specWriter && (
                    <div className="mt-1">
                      <ModalForm triggerLabel="Add value" triggerClassName={smallGhostCls} title={`Add ${s.label}`} description="Read it from the nameplate or the manufacturer's document, and name that document so the value can be verified." action={recordSpecification.bind(null, id, s.dataType)} submitLabel="Record value">
                        <input type="hidden" name="fieldKey" value={s.key} />
                        <input type="hidden" name="unit" value={s.unit ?? ''} />
                        <Field label={`${s.label}${s.unit ? ` (${s.unit})` : ''}`}><input name="value" required className={inputCls} /></Field>
                        <Field label="Source" hint="Without a source the value cannot be verified.">{sourceSelect('sourceReferenceId', false)}</Field>
                      </ModalForm>
                    </div>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        </Card>

        <Card title="Asset Events" className="xl:col-span-2" action={hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER') ? (
          <ModalForm triggerLabel="Add New Event" triggerClassName={smallGhostCls} title="Add New Event" description="A fault, shutdown, replacement or commissioning. Events are never edited: a wrong one is voided with a reason." action={recordAssetEvent.bind(null, id)} submitLabel="Record event">
                <Field label="Event"><select name="eventType" required className={inputCls}>{EVENT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</select></Field>
                <Field label="Occurred at (UTC)" hint="Leave empty for now"><input type="datetime-local" name="occurredAt" className={inputCls} /></Field>
                <Field label="Component">
                  <select name="component" className={inputCls}>
                    <option value="">Whole asset</option>
                    {a.components.map((c) => <option key={c.id} value={`id:${c.id}`}>{c.label} ({c.type})</option>)}
                  </select>
                </Field>
                <Field label="External reference" hint="Work order, BMS alarm or report number"><input name="externalRef" maxLength={200} className={inputCls} /></Field>
                <div><Field label="Description"><input name="description" maxLength={2000} className={inputCls} /></Field></div>
          </ModalForm>
        ) : undefined}>
          <p className="mb-3 text-xs text-muted">Faults, shutdowns, replacements and commissioning. Event-based rules count the events recorded since the requirement was last assured. Events are never edited or deleted: a wrong entry is voided with a reason.</p>
          {!events.ok ? <ApiError result={events} what="asset events" /> : events.data.length === 0 ? <Empty>No events recorded.</Empty> : (
            <Table head={['Occurred', 'Event', 'Component', 'Details', '']}>
              {events.data.map((ev) => (
                <tr key={ev.id} className={ev.voidedAt ? 'opacity-60' : ''}>
                  <Td>{fmtDate(ev.occurredAt)}<div className="text-xs text-muted">{ev.source}</div></Td>
                  <Td><span className="font-mono text-xs">{ev.eventType}</span>{ev.voidedAt && <div><Badge status="REJECTED" label="voided" title={ev.voidReason ?? ''} /></div>}</Td>
                  <Td>{ev.component?.label ?? ev.componentType ?? '—'}</Td>
                  <Td>{ev.description ?? '—'}{ev.externalRef && <div className="text-xs text-muted">ref {ev.externalRef}</div>}{ev.voidedAt && <div className="text-xs text-muted">voided: {ev.voidReason}</div>}</Td>
                  <Td>
                    {!ev.voidedAt && hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER') && (
                      <ActionForm action={voidAssetEvent.bind(null, id, ev.id)} submitLabel="Void" submitClassName={ghostButtonCls} className="flex gap-2">
                        <input name="reason" required placeholder="Reason" className={inputCls} />
                      </ActionForm>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card title="Components">
          <ul className="grid grid-cols-2 gap-1 text-sm">{a.components.map((c) => <li key={c.id}>{c.label} <span className="text-xs text-muted">{c.type}</span></li>)}</ul>
        </Card>
        <Card title="Mandatory Sensor Slots">
          <ul className="space-y-1 text-sm">{a.sensorSlots.filter((s) => s.classification === 'MANDATORY').map((s) => <li key={s.key}><span className="font-mono text-xs">{s.parameterKey}</span></li>)}</ul>
        </Card>
      </div>
    </>
  );
}
