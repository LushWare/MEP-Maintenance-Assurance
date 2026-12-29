import Link from 'next/link';
import { ApiError, Badge, Card, Empty, fmtDate, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { requireSession } from '@/lib/session';
import type { Recommendation } from '@/lib/types';

export const metadata = { title: 'Recommendation basis' };

interface Basis {
  schema: string;
  trigger: {
    kind: string; anomalyId: string; ruleKey: string; ruleVersion: string; ruleType: string; ruleName: string; severity: string; anomalyType: string; explanation: string;
    observed: Record<string, unknown> | null; limitsUsed: Record<string, unknown> | null; settingsUsed: Record<string, unknown> | null;
    events: { eventId: string; eventType: string; occurredAt: string; componentType?: string | null }[];
    context: { assetCriticality?: string | null; areaCriticality?: string | null; occupancyState?: string | null; operatingMode?: string | null } | null;
  };
  requirement: { key: string; version: string; status: string; title: string; activity: string; objective: string; competency: string[]; verificationMethod: string; requiredEvidence: string[] };
  procedure: null | {
    key: string; version: string; status: string; title: string; documentSha256: string | null;
    output: {
      measurements: { measurementKey: string; title: string; unit: string; phase: string; required: boolean }[];
      evidence: { stepKey: string; kind: string; minCount: number; label: string }[];
      safety: { isolationRequired: boolean; lockoutTagoutRequired: boolean; permitsRequired: string[]; safetyGateSteps: string[] };
      competency: string[]; tools: string[];
      acceptanceCriteria: { criterionKey: string; label: string; kind: string; significance: string }[];
    };
  };
  sources: { referenceKey: string; title: string | null; status: string; citedBy: string[]; sections: string[]; notes: string[] }[];
  knowledge: { id: string; knowledgeKey: string; version: number; title: string; category: string; approvedAt: string | null }[];
  priority: { priority: string; reasons: string[] };
  gaps: string[];
}
type Detail = Recommendation & { basis: Basis | null; basisIntact: boolean | null; decidedAt: string | null; decisionComment: string | null };

const json = (v: unknown) => (v == null ? '—' : JSON.stringify(v, null, 1));
const yesNo = (v: boolean) => (v ? 'yes' : 'no');

export default async function RecommendationPage(props: PageProps<'/recommendations/[id]'>) {
  const { id } = await props.params;
  await requireSession();
  const r = await api<Detail>(`/api/assurance/v1/recommendations/${id}`);
  if (!r.ok) return <ApiError result={r} what="recommendation" />;
  const rec = r.data;
  const b = rec.basis;
  return (
    <>
      <PageHeader
        title={rec.requirementVersion.requirement.title}
        subtitle={<><Badge status={rec.status} /> {rec.priority} · {rec.triggerKind} · proposed {fmtDate(rec.proposedAt)} · <Link href={`/assets/${rec.assetId}`} className="text-brand hover:underline">asset</Link> · <Link href="/recommendations" className="text-brand hover:underline">all recommendations</Link></>}
      />
      {!b ? (
        <Card><Empty>This recommendation was proposed before bases were recorded.</Empty></Card>
      ) : (
        <div className="grid gap-6 xl:grid-cols-2">
          <Card title="Basis integrity" className="xl:col-span-2">
            <p className="text-sm">
              {rec.basisIntact ? <Badge status="APPROVED" label="hash verified" /> : <Badge status="REJECTED" label="hash mismatch" />}{' '}
              <span className="font-mono text-xs text-muted">sha256 {rec.basisSha256}</span>
            </p>
            <p className="mt-1 text-xs text-muted">Frozen when the recommendation was proposed. It is assembled from records (rule, requirement, procedure, sources, approved knowledge), never generated.</p>
            {b.gaps.length > 0 && (
              <div className="mt-3">
                <div className="text-sm font-medium">Gaps: this basis is not fully approved</div>
                <ul className="mt-1 list-disc pl-5 text-sm text-soft">{b.gaps.map((g) => <li key={g}>{g}</li>)}</ul>
              </div>
            )}
          </Card>

          <Card title="Trigger">
            <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted">Rule</dt><dd><span className="font-mono text-xs">{b.trigger.ruleKey}</span> v{b.trigger.ruleVersion} · {b.trigger.ruleName}</dd>
              <dt className="text-muted">Type</dt><dd>{b.trigger.ruleType} → {b.trigger.kind}</dd>
              <dt className="text-muted">Severity</dt><dd>{b.trigger.severity} · {b.trigger.anomalyType}</dd>
              <dt className="text-muted">Context</dt><dd>{b.trigger.context ? `asset ${b.trigger.context.assetCriticality ?? 'not assessed'} · area ${b.trigger.context.areaCriticality ?? 'not assessed'} · occupancy ${b.trigger.context.occupancyState ?? 'no schedule'} · ${b.trigger.context.operatingMode ?? ''}` : '—'}</dd>
            </dl>
            <p className="mt-2 whitespace-pre-line text-sm text-soft">{b.trigger.explanation}</p>
            {b.trigger.events.length > 0 && (
              <ul className="mt-2 text-sm">{b.trigger.events.map((e) => <li key={e.eventId}><span className="font-mono text-xs">{e.eventType}</span> {e.componentType ?? ''} · {fmtDate(e.occurredAt)}</li>)}</ul>
            )}
            <details className="mt-2 text-xs"><summary className="cursor-pointer">Observed values, limits and settings used</summary>
              <pre className="mt-1 overflow-x-auto whitespace-pre-wrap text-muted">observed {json(b.trigger.observed)}{'\n'}limits {json(b.trigger.limitsUsed)}{'\n'}settings {json(b.trigger.settingsUsed)}</pre>
            </details>
          </Card>

          <Card title="Priority">
            <p className="text-sm font-medium">{b.priority.priority}</p>
            <ul className="mt-1 list-disc pl-5 text-sm text-soft">{b.priority.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
            <p className="mt-2 text-xs text-muted">Initial priority only: the maintenance supervisor decides.</p>
          </Card>

          <Card title="Requirement">
            <p className="text-sm"><span className="font-mono text-xs">{b.requirement.key}</span> v{b.requirement.version} <Badge status={b.requirement.status} /></p>
            <p className="mt-1 text-sm text-soft">{b.requirement.objective}</p>
            <dl className="mt-2 grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted">Activity</dt><dd>{b.requirement.activity}</dd>
              <dt className="text-muted">Competency</dt><dd>{b.requirement.competency.join(', ') || '—'}</dd>
              <dt className="text-muted">Verification</dt><dd>{b.requirement.verificationMethod}</dd>
              <dt className="text-muted">Evidence</dt><dd>{b.requirement.requiredEvidence.join(', ') || '—'}</dd>
            </dl>
          </Card>

          <Card title="Procedure for this asset">
            {!b.procedure ? <Empty>No procedure in the catalogue.</Empty> : (
              <>
                <p className="text-sm"><span className="font-mono text-xs">{b.procedure.key}</span> v{b.procedure.version} <Badge status={b.procedure.status} /> {b.procedure.title}</p>
                <dl className="mt-2 grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm">
                  <dt className="text-muted">Isolation</dt><dd>{yesNo(b.procedure.output.safety.isolationRequired)} · LOTO {yesNo(b.procedure.output.safety.lockoutTagoutRequired)}</dd>
                  <dt className="text-muted">Permits</dt><dd>{b.procedure.output.safety.permitsRequired.join(', ') || '—'}</dd>
                  <dt className="text-muted">Competency</dt><dd>{b.procedure.output.competency.join(', ') || '—'}</dd>
                  <dt className="text-muted">Tools</dt><dd>{b.procedure.output.tools.join(', ') || '—'}</dd>
                </dl>
                <div className="mt-3 text-sm font-medium">Measurements</div>
                <ul className="text-sm text-soft">{b.procedure.output.measurements.map((m) => <li key={m.measurementKey}>{m.title} ({m.unit}, {m.phase}){m.required ? '' : ' · optional'}</li>)}</ul>
                <div className="mt-3 text-sm font-medium">Evidence</div>
                <ul className="text-sm text-soft">{b.procedure.output.evidence.map((e) => <li key={`${e.stepKey}:${e.kind}`}>{e.label}: {e.kind} × {e.minCount}</li>)}</ul>
                <div className="mt-3 text-sm font-medium">Acceptance criteria</div>
                <ul className="text-sm text-soft">{b.procedure.output.acceptanceCriteria.map((c) => <li key={c.criterionKey}>{c.label} <span className="text-xs text-muted">{c.significance}</span></li>)}</ul>
              </>
            )}
          </Card>

          <Card title="Sources" className="xl:col-span-2">
            {b.sources.length === 0 ? <Empty>No sources cited.</Empty> : (
              <Table head={['Reference', 'Status', 'Cited by', 'Sections']}>
                {b.sources.map((s) => (
                  <tr key={s.referenceKey}>
                    <Td><span className="font-mono text-xs">{s.referenceKey}</span>{s.title && <div className="text-xs text-muted">{s.title}</div>}</Td>
                    <Td><Badge status={s.status === 'NOT_IN_CATALOGUE' ? 'UNKNOWN' : s.status} label={s.status === 'NOT_IN_CATALOGUE' ? 'not in catalogue' : undefined} /></Td>
                    <Td className="text-xs">{s.citedBy.join(', ')}</Td>
                    <Td className="text-xs">{s.sections.join(', ') || '—'}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>

          <Card title="Approved engineering knowledge" className="xl:col-span-2">
            {b.knowledge.length === 0 ? <Empty>None approved for these keys.</Empty> : (
              <ul className="space-y-1 text-sm">
                {b.knowledge.map((k) => <li key={k.id}><Link href={`/knowledge/${k.id}`} className="text-brand hover:underline">{k.title}</Link> <span className="font-mono text-xs text-muted">{k.knowledgeKey} v{k.version}</span> · {k.category} · approved {fmtDate(k.approvedAt)}</li>)}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
