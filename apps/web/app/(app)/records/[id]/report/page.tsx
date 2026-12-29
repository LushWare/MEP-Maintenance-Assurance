import Link from 'next/link';
import type { ReactNode } from 'react';
import { ActionForm } from '@/components/action-form';
import { PrintButton } from '@/components/print-button';
import { ApiError, Badge, fmtDate, PageHeader, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import type { Criterion } from '@/lib/inspection-types';
import { hasRole, requireSession } from '@/lib/session';
import { issueReport } from '../actions';

export const metadata = { title: 'Verification report' };

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

interface ReportStep {
  key: string; title: string; stepType: string; required: boolean; applies: 'YES' | 'NO' | 'UNDETERMINED'; notApplicableReason: string | null;
  answer: { completed: boolean; value: Json; notes: string | null; respondedBy: string; respondedAt: string; revision: number; revisions: number; offline: boolean; earlier?: { revision: number; completed: boolean; value: Json; notes: string | null; respondedBy: string; respondedAt: string }[] } | null;
}
interface Report {
  schema: string; generatedAt: string; generatedBy: { id: string; roles: string[] }; simulation: boolean; contentSha256: string;
  record: {
    recordNumber: string; triggerKind: string; triggerRuleKey: string | null; executionStatus: string; verificationStatus: string; outcomeStatus: string; assuranceStatus: string;
    engineeringReviewRequired: boolean; engineeringReviewedBy: string | null; engineeringReviewedAt: string | null; performedBy: string[]; createdAt: string; sealedAt: string | null; snapshotSha256: string | null;
  };
  asset: { id: string; assetTag?: string | null; equipmentType?: string; configuration?: Record<string, string>; criticality?: string | null; note?: string };
  requirement: { key: string; title: string; version: string; status: string };
  procedure: { key: string; title: string; version: string; status: string; documentSha256: string };
  inspection: {
    status: string; startedAt: string | null; startedBy: string | null; submittedAt: string | null; submittedBy: string | null;
    sections: { key: string; title: string; steps: ReportStep[] }[];
    measurements: { key: string; phase: string; value: number; unit: string; uncertainty: number | null; method: string; measuredAt: string; recordedBy: string; revision: number; revisions: number; earlier?: { revision: number; value: number; unit: string; method: string; measuredAt: string; recordedBy: string }[]; telemetryWindow: { start: string; end: string | null; samples: number | null } | null; offline: boolean }[];
    evidence: { id: string; stepKey: string | null; kind: string; mimeType: string; sizeBytes: number; sha256: string; capturedAt: string; capturedBy: string; offline: boolean; fileIntegrity: string }[];
    findings: { id: string; stepKey: string; defect: string; description: string | null; resolved: boolean; resolvedBy: string | null; resolvedAt: string | null; resolutionNote: string | null }[];
    offlineSync: { id: string; deviceId: string | null; receivedAt: string; itemCount: number; applied: number; replayed: number; rejected: number }[];
  } | null;
  signOffs: { seq: number; actorId: string; occurredAt: string; stepKey?: string; sha256?: string; recordedDataSha256?: string }[];
  clarifications: { id: string; stepKey: string | null; question: string; requestedBy: string; requestedAt: string; answer: string | null; answeredBy: string | null; answeredAt: string | null }[];
  verification: { trigger: string; evaluatedAt: string; outcome: string; outcomeExplanation: string; caveats: string[]; criteria: { criteria: Criterion[] }; inputsSha256: string; engineVersion: string; evaluationCount: number } | null;
  decisions: { seq: number; eventType: string; statusKind: string | null; fromStatus: string | null; toStatus: string | null; actorId: string; actorRoles: string[]; justification: string | null; occurredAt: string }[];
  history: { integrity: { valid: boolean; brokenAt: number | null }; head: string | null; events: { seq: number; eventType: string; actorId: string; occurredAt: string; entryHash: string }[] };
}
interface Issued { id: string; sha256: string; generatedAt: string; generatedBy: string; parameters: { historyHead?: string; sizeBytes?: number } | null }

const nice = (s: string | null | undefined) => (s ? s.replaceAll('_', ' ').toLowerCase() : '—');
const show = (v: Json): string => (v === null || v === undefined ? '—' : Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v));
const num = (n: number | null) => (n === null ? '—' : String(+n.toFixed(4)));

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="break-inside-avoid-page border-t border-line pt-4">
      <h2 className="mb-3 text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Rows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(0,12rem)_1fr] gap-x-4 gap-y-1 text-sm">
      {rows.map(([k, v]) => [<dt key={`${k}-k`} className="text-muted">{k}</dt>, <dd key={`${k}-v`}>{v}</dd>])}
    </dl>
  );
}

function T({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead><tr className="border-b border-line text-muted">{head.map((h) => <th key={h} className="py-1 pr-3 font-medium">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  );
}
const C = ({ children, className = '' }: { children: ReactNode; className?: string }) => <td className={`py-1 pr-3 align-top ${className}`}>{children}</td>;

export default async function ReportPage(props: PageProps<'/records/[id]/report'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const [r, issued] = await Promise.all([
    api<Report>(`/api/assurance/v1/records/${encodeURIComponent(id)}/verification-report`),
    api<Issued[]>(`/api/assurance/v1/records/${encodeURIComponent(id)}/reports`),
  ]);
  if (!r.ok) return <ApiError result={r} what="verification report" />;
  const d = r.data;
  const canIssue = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER') && (d.inspection?.status === 'SUBMITTED' || d.inspection?.status === 'LOCKED');

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title={`Verification report · ${d.record.recordNumber}`}
          subtitle={<><Link className="underline" href={`/records/${id}`}>Back to the record</Link>. This preview is built from the stored record now. Issuing stores these exact bytes as an immutable file and writes its SHA-256 to the record history.</>}
          action={<div className="flex flex-wrap gap-2"><PrintButton />{canIssue && <ActionForm action={issueReport.bind(null, id)} submitLabel="Issue report" />}</div>}
        />
        {issued.ok && issued.data.length > 0 && (
          <div className="mb-6 rounded-xl border border-line bg-surface p-4 text-sm">
            <p className="mb-2 font-medium">Issued reports</p>
            <ul className="space-y-1">
              {issued.data.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-2">
                  <a className={smallGhostCls} href={`/reports/${x.id}`}>Download JSON</a>
                  <span>{fmtDate(x.generatedAt)}</span>
                  <span className="font-mono text-[10px] text-subtle">sha256 {x.sha256}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <article className="space-y-6 rounded-xl border border-line bg-surface p-6 print:border-0 print:p-0">
        <header className="space-y-2">
          <p className="text-xs uppercase tracking-wide text-muted">Maintenance verification report</p>
          <h1 className="text-2xl font-bold">{d.record.recordNumber}</h1>
          <p className="text-sm">{d.procedure.title} v{d.procedure.version} · {d.requirement.key} · asset {d.asset.assetTag ?? d.asset.id}</p>
          {d.simulation && (
            <p role="note" className="rounded-lg border border-warn/40 bg-warn/10 p-2 text-sm font-medium text-warn">
              SIMULATION: the procedure version used is {nice(d.procedure.status)}, not approved. This report is not evidence of assured maintenance.
            </p>
          )}
          <div className="flex flex-wrap gap-3 text-sm">
            {([['Execution', d.record.executionStatus], ['Verification', d.record.verificationStatus], ['Outcome', d.record.outcomeStatus], ['Assurance', d.record.assuranceStatus]] as const).map(([k, v]) => (
              <span key={k} className="inline-flex items-center gap-1.5"><span className="text-muted">{k}</span> <Badge status={v} label={nice(v)} /></span>
            ))}
          </div>
        </header>

        <Section title="Record">
          <Rows rows={[
            ['Opened', fmtDate(d.record.createdAt)],
            ['Trigger', `${nice(d.record.triggerKind)}${d.record.triggerRuleKey ? ` · ${d.record.triggerRuleKey}` : ''}`],
            ['Performed by', d.record.performedBy.join(', ') || '—'],
            ['Engineering review', d.record.engineeringReviewRequired ? (d.record.engineeringReviewedBy ? `${d.record.engineeringReviewedBy}, ${fmtDate(d.record.engineeringReviewedAt)}` : 'required, not yet recorded') : 'not required'],
            ['Sealed', d.record.sealedAt ? `${fmtDate(d.record.sealedAt)} · snapshot ${d.record.snapshotSha256}` : 'not sealed'],
            ['Asset', <>{d.asset.assetTag ?? d.asset.id} · {d.asset.equipmentType ?? '—'}{d.asset.configuration && <span className="block text-xs text-muted">{Object.entries(d.asset.configuration).map(([k, v]) => `${k}: ${v}`).join(' · ')}</span>}{d.asset.note && <span className="block text-xs text-warn">{d.asset.note}</span>}</>],
            ['Procedure', <>{d.procedure.key} v{d.procedure.version} ({nice(d.procedure.status)})<span className="block font-mono text-[10px] text-subtle">sha256 {d.procedure.documentSha256}</span></>],
            ['Requirement', `${d.requirement.key} v${d.requirement.version} · ${d.requirement.title}`],
          ]} />
        </Section>

        {!d.inspection ? <Section title="Inspection"><p className="text-sm text-muted">No inspection recorded.</p></Section> : (
          <>
            <Section title="Inspection">
              <Rows rows={[
                ['Status', nice(d.inspection.status)],
                ['Started', `${fmtDate(d.inspection.startedAt)}${d.inspection.startedBy ? ` · ${d.inspection.startedBy}` : ''}`],
                ['Submitted', `${fmtDate(d.inspection.submittedAt)}${d.inspection.submittedBy ? ` · ${d.inspection.submittedBy}` : ''}`],
                ['Captured offline', d.inspection.offlineSync.length ? d.inspection.offlineSync.map((b) => `${fmtDate(b.receivedAt)}: ${b.applied} applied, ${b.replayed} replayed, ${b.rejected} rejected`).join('; ') : 'nothing'],
              ]} />
            </Section>

            <Section title="Steps and answers">
              {d.inspection.sections.map((s) => (
                <div key={s.key} className="mb-4">
                  <p className="mb-1 text-sm font-medium">{s.title}</p>
                  <T head={['Step', 'Applies', 'Answer', 'By', 'Revisions']}>
                    {s.steps.map((st) => (
                      <tr key={st.key}>
                        <C><span className="font-medium">{st.title}</span><span className="block text-muted">{nice(st.stepType)}{st.required ? ' · required' : ''}</span></C>
                        <C>{st.applies === 'YES' ? 'yes' : <span className="text-muted">{st.applies === 'NO' ? 'no' : 'undetermined'}{st.notApplicableReason ? `: ${st.notApplicableReason}` : ''}</span>}</C>
                        <C>{st.answer ? <>{st.answer.completed ? '✓ ' : '✗ '}{show(st.answer.value)}{st.answer.notes && <span className="block text-muted">“{st.answer.notes}”</span>}</> : <span className="text-muted">no answer</span>}</C>
                        <C>{st.answer ? <>{st.answer.respondedBy}<span className="block text-muted">{fmtDate(st.answer.respondedAt)}{st.answer.offline ? ' · offline' : ''}</span></> : '—'}</C>
                        <C>{st.answer ? <>{st.answer.revisions}{(st.answer.earlier ?? []).map((e) => <span key={e.revision} className="block text-muted">r{e.revision}: {show(e.value)} · {fmtDate(e.respondedAt)}</span>)}</> : '—'}</C>
                      </tr>
                    ))}
                  </T>
                </div>
              ))}
            </Section>

            <Section title="Measurements">
              {d.inspection.measurements.length === 0 ? <p className="text-sm text-muted">None.</p> : (
                <T head={['Measurement', 'Phase', 'Value', 'Method', 'Measured', 'Revisions']}>
                  {d.inspection.measurements.map((m) => (
                    <tr key={m.key}>
                      <C className="font-mono">{m.key}</C>
                      <C>{nice(m.phase)}</C>
                      <C>{num(m.value)} {m.unit}{m.uncertainty !== null && ` ± ${num(m.uncertainty)}`}</C>
                      <C>{nice(m.method)}{m.telemetryWindow && <span className="block text-muted">{m.telemetryWindow.samples} samples, {fmtDate(m.telemetryWindow.start)} to {fmtDate(m.telemetryWindow.end)}</span>}</C>
                      <C>{fmtDate(m.measuredAt)} · {m.recordedBy}{m.offline ? ' · offline' : ''}</C>
                      <C>{m.revisions}{(m.earlier ?? []).map((e) => <span key={e.revision} className="block text-muted">r{e.revision}: {num(e.value)} {e.unit} · {fmtDate(e.measuredAt)}</span>)}</C>
                    </tr>
                  ))}
                </T>
              )}
            </Section>

            <Section title="Evidence">
              {d.inspection.evidence.length === 0 ? <p className="text-sm text-muted">None.</p> : (
                <T head={['Kind', 'Step', 'Captured', 'File check', 'SHA-256']}>
                  {d.inspection.evidence.map((e) => (
                    <tr key={e.id}>
                      <C>{nice(e.kind)}<span className="block text-muted">{e.mimeType}, {Math.round(e.sizeBytes / 1024)} KB</span></C>
                      <C className="font-mono">{e.stepKey ?? '—'}</C>
                      <C>{fmtDate(e.capturedAt)} · {e.capturedBy}{e.offline ? ' · offline' : ''}</C>
                      <C><Badge status={e.fileIntegrity === 'VERIFIED' ? 'APPROVED' : 'BAD'} label={nice(e.fileIntegrity)} /></C>
                      <C className="break-all font-mono text-[10px]">{e.sha256}</C>
                    </tr>
                  ))}
                </T>
              )}
            </Section>

            <Section title="Findings">
              {d.inspection.findings.length === 0 ? <p className="text-sm text-muted">None.</p> : (
                <T head={['Step', 'Defect', 'Description', 'Resolution']}>
                  {d.inspection.findings.map((f) => (
                    <tr key={f.id}>
                      <C className="font-mono">{f.stepKey}</C>
                      <C><Badge status={f.defect} label={nice(f.defect)} /></C>
                      <C>{f.description ?? '—'}</C>
                      <C>{f.resolved ? `${f.resolutionNote ?? 'resolved'} · ${f.resolvedBy}, ${fmtDate(f.resolvedAt)}` : <span className="text-warn">open</span>}</C>
                    </tr>
                  ))}
                </T>
              )}
            </Section>
          </>
        )}

        <Section title="Sign-off">
          {d.signOffs.length === 0 ? <p className="text-sm text-muted">Not signed.</p> : (
            <ul className="space-y-1 text-sm">
              {d.signOffs.map((s) => <li key={s.seq}>{s.actorId}, {fmtDate(s.occurredAt)}<span className="block font-mono text-[10px] text-subtle">attestation {s.sha256} · recorded data {s.recordedDataSha256}</span></li>)}
            </ul>
          )}
        </Section>

        <Section title="Clarifications">
          {d.clarifications.length === 0 ? <p className="text-sm text-muted">None requested.</p> : (
            <ol className="space-y-2 text-sm">
              {d.clarifications.map((c) => (
                <li key={c.id}>
                  <p><span className="text-muted">Q ({c.requestedBy}, {fmtDate(c.requestedAt)}{c.stepKey ? `, ${c.stepKey}` : ''}):</span> {c.question}</p>
                  <p>{c.answer !== null ? <><span className="text-muted">A ({c.answeredBy}, {fmtDate(c.answeredAt)}):</span> {c.answer}</> : <span className="text-warn">Not answered.</span>}</p>
                </li>
              ))}
            </ol>
          )}
        </Section>

        <Section title="Verification">
          {!d.verification ? <p className="text-sm text-muted">Not evaluated.</p> : (
            <div className="space-y-3">
              <p className="text-sm"><Badge status={d.verification.outcome} label={nice(d.verification.outcome)} /> {d.verification.outcomeExplanation}</p>
              {d.verification.caveats.length > 0 && <ul className="list-disc pl-5 text-xs text-soft">{d.verification.caveats.map((c) => <li key={c}>{c}</li>)}</ul>}
              <T head={['Criterion', 'Result', 'Before', 'After', 'Approved value', 'Why']}>
                {d.verification.criteria.criteria.map((c) => (
                  <tr key={c.criterionKey}>
                    <C><span className="font-medium">{c.label}</span><span className="block text-muted">{c.procedural ? 'procedure' : 'outcome'} · {nice(c.significance)}</span></C>
                    <C><Badge status={c.result} label={nice(c.result)} /></C>
                    <C>{num(c.preValue)}</C>
                    <C>{num(c.postValue)}</C>
                    <C>{c.limitValue === null ? '—' : <>{num(c.limitValue)}{c.limitSource && <span className="block text-muted">{c.limitSource.key} v{c.limitSource.version}</span>}</>}</C>
                    <C className="text-soft">{c.explanation}</C>
                  </tr>
                ))}
              </T>
              <p className="font-mono text-[10px] text-subtle">{nice(d.verification.trigger)} · {fmtDate(d.verification.evaluatedAt)} · {d.verification.evaluationCount} evaluation(s) · inputs sha256 {d.verification.inputsSha256} · {d.verification.engineVersion}</p>
            </div>
          )}
        </Section>

        <Section title="Decisions">
          {d.decisions.length === 0 ? <p className="text-sm text-muted">None yet.</p> : (
            <T head={['#', 'Decision', 'By', 'When', 'Justification']}>
              {d.decisions.map((x) => (
                <tr key={x.seq}>
                  <C>{x.seq}</C>
                  <C>{x.statusKind ? `${nice(x.statusKind)}: ${nice(x.fromStatus)} → ${nice(x.toStatus)}` : nice(x.eventType)}</C>
                  <C>{x.actorId}<span className="block text-muted">{x.actorRoles.join(', ').toLowerCase()}</span></C>
                  <C>{fmtDate(x.occurredAt)}</C>
                  <C>{x.justification ?? '—'}</C>
                </tr>
              ))}
            </T>
          )}
        </Section>

        <Section title="Integrity">
          <Rows rows={[
            ['Record history', d.history.integrity.valid ? `hash chain intact, ${d.history.events.length} events` : `chain BROKEN at event #${d.history.integrity.brokenAt}`],
            ['History head', <span key="h" className="break-all font-mono text-[10px]">{d.history.head ?? '—'}</span>],
            ['Report content', <span key="c" className="break-all font-mono text-[10px]">sha256 {d.contentSha256}</span>],
            ['Generated', `${fmtDate(d.generatedAt)} by ${d.generatedBy.id} (${d.generatedBy.roles.join(', ').toLowerCase()}) · ${d.schema}`],
          ]} />
          <p className="mt-2 text-xs text-muted">The content hash of a preview changes with every generation (it includes the time). An issued report keeps its bytes; download it to check its SHA-256.</p>
        </Section>
      </article>
    </>
  );
}
