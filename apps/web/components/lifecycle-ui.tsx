import Link from 'next/link';
import { Check, Circle } from 'lucide-react';
import { resolveByMaintenance } from '@/app/(app)/(conditions)/condition/actions';
import { ActionForm } from '@/components/action-form';
import { Badge, Card, Chip, Empty, Field, fmtDate, ghostButtonCls, inputCls } from '@/components/ui';
import { hasRole, type Session } from '@/lib/session';
import type { AssuranceLifecycle, LifecycleEntry, MonitoringLifecycle, PostMaintenanceSession } from '@/lib/types';

const nice = (v: string) => v.replaceAll('_', ' ').toLowerCase();
const payload = (e: LifecycleEntry) => (e.payload ?? {}) as Record<string, unknown>;

/** What monitoring observed, in words. None of these says the maintenance succeeded. */
export const OUTCOME_TEXT: Record<string, string> = {
  APPARENTLY_RECOVERED: 'condition apparently recovered: the rule did not trigger in the observation window, with enough evaluable data',
  PERSISTS: 'original condition still present after the maintenance',
  RECURRING: 'condition raised again within the observation window',
  INSUFFICIENT_DATA: 'not enough usable data in the observation window to tell',
  NOT_OBSERVABLE: 'not observable from telemetry (a due date or an equipment event); judged from the inspection',
};

interface Stage { key: string; label: string; match: (e: LifecycleEntry) => boolean; at?: (e: LifecycleEntry) => string | null }

const WORK_STARTED = ['EN_ROUTE', 'ON_SITE'];
const WORK_CLOSED = ['COMPLETED', 'INVOICED', 'PAID'];

/** The 14 stages of the brief's example lifecycle (§16), each the first matching history entry. */
const STAGES: Stage[] = [
  { key: 'abnormal', label: 'Equipment condition detected as abnormal', match: (e) => e.source === 'anomaly' && e.eventType === 'DETECTED', at: (e) => (typeof payload(e).conditionSince === 'string' ? (payload(e).conditionSince as string) : e.occurredAt) },
  { key: 'anomaly', label: 'Anomaly created', match: (e) => e.source === 'anomaly' && e.eventType === 'DETECTED' },
  { key: 'alert', label: 'Condition alert generated', match: (e) => e.source === 'alert' && e.eventType === 'CREATED' },
  { key: 'ack', label: 'Alert acknowledged', match: (e) => (e.source === 'alert' || e.source === 'anomaly') && e.eventType === 'ACKNOWLEDGED' },
  { key: 'rec', label: 'Engineering recommendation generated', match: (e) => e.source === 'recommendation' && e.eventType === 'PROPOSED' },
  { key: 'approved', label: 'Recommendation approved', match: (e) => e.source === 'recommendation' && e.eventType === 'DECIDED' && e.toStatus === 'APPROVED' },
  { key: 'wo', label: 'FSM work order created', match: (e) => e.source === 'work-order' && ['CREATED', 'FOUND_EXISTING', 'LINKED_EXISTING', 'COVERED_BY_EXISTING'].includes(e.eventType) },
  { key: 'assigned', label: 'Technician assigned', match: (e) => e.source === 'work-order' && e.eventType === 'ASSIGNMENT_CHANGED' && !!payload(e).to },
  { key: 'started', label: 'Work order started', match: (e) => e.source === 'work-order' && e.eventType === 'STATUS_CHANGED' && WORK_STARTED.includes(e.toStatus ?? '') },
  { key: 'inspection', label: 'Digital inspection completed', match: (e) => e.source === 'assurance-record' && e.eventType === 'INSPECTION_SUBMITTED' },
  { key: 'verified', label: 'Supervisor verification completed', match: (e) => e.source === 'assurance-record' && e.eventType === 'STATUS_CHANGED' && e.statusKind === 'VERIFICATION' && ['VERIFIED', 'REJECTED'].includes(e.toStatus ?? '') },
  { key: 'closed', label: 'Work order closed in the FSM', match: (e) => e.source === 'work-order' && e.eventType === 'STATUS_CHANGED' && WORK_CLOSED.includes(e.toStatus ?? '') },
  { key: 'monitored', label: 'Equipment condition monitored again', match: (e) => e.source === 'anomaly' && e.eventType === 'MAINTENANCE_MONITORING_STARTED' },
  { key: 'observed', label: 'Anomaly recovered or remains unresolved', match: (e) => e.source === 'anomaly' && (e.eventType === 'RECOVERY_OBSERVED' || e.eventType === 'RESOLVED_BY_MAINTENANCE') },
];

const SOURCE_LABEL: Record<LifecycleEntry['source'], string> = {
  anomaly: 'anomaly', alert: 'alert', recommendation: 'recommendation', 'work-order': 'work order', 'assurance-record': 'assurance record',
};
const SOURCE_HREF = (e: LifecycleEntry): string | null => {
  if (e.source === 'alert') return `/alerts/${e.sourceId}`;
  if (e.source === 'recommendation') return `/recommendations/${e.sourceId}`;
  if (e.source === 'work-order') return `/work-orders/requests/${e.sourceId}`;
  if (e.source === 'assurance-record') return `/records/${e.sourceId}`;
  return null;
};

/** Stage detail: the status reached or the observation made. */
function stageNote(s: Stage, e: LifecycleEntry): string | null {
  const p = payload(e);
  if (s.key === 'verified') return e.toStatus === 'VERIFIED' ? 'verified (the work, from the inspection)' : 'rejected';
  if (s.key === 'observed') return e.eventType === 'RESOLVED_BY_MAINTENANCE' ? 'resolved by maintenance, by a person' : (OUTCOME_TEXT[String(p.outcome)] ?? nice(String(p.outcome ?? '')));
  if (s.key === 'monitored') return p.status === 'AWAITING_POLICY' ? 'waiting for an approved monitoring policy' : p.windowEndsAt ? `observing until ${fmtDate(String(p.windowEndsAt))}` : null;
  if (s.key === 'started' || s.key === 'closed') return `FSM ${e.toStatus}`;
  return null;
}

/**
 * The anomaly's maintenance lifecycle (brief §16): a stepper of the stages reached, with the time
 * and the responsible user, then every history entry in order. Read from each module's own history.
 */
export function LifecycleTimeline({ monitoring, assurance }: { monitoring: MonitoringLifecycle; assurance: AssuranceLifecycle | null }) {
  const entries = [...monitoring.entries, ...(assurance?.entries ?? [])].sort((x, y) => new Date(x.occurredAt).getTime() - new Date(y.occurredAt).getTime());
  const reached = STAGES.map((s) => ({ s, e: entries.find(s.match) ?? null }));
  // The last observation, not the first, decides the final stage.
  const last = [...entries].reverse().find(STAGES[13].match) ?? null;
  reached[13].e = last;
  return (
    <div className="space-y-4">
      <ol className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
        {reached.map(({ s, e }, i) => (
          <li key={s.key} className="flex gap-2 text-sm">
            <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${e ? 'bg-brand text-white' : 'border border-line text-subtle'}`}>
              {e ? <Check aria-hidden className="h-3 w-3" /> : <Circle aria-hidden className="h-2 w-2" />}
            </span>
            <span>
              <span className={e ? 'font-medium' : 'text-muted'}>{i + 1}. {s.label}</span>
              {e && <span className="block text-xs text-muted">{fmtDate(s.at ? s.at(e) : e.occurredAt)} · {e.actorId}{stageNote(s, e) ? ` · ${stageNote(s, e)}` : ''}</span>}
            </span>
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted">Work-order completion, verification of the work and the condition observed afterwards are separate stages: a completed work order does not show that the equipment recovered.</p>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted">All {entries.length} history entries</summary>
        <ol className="mt-2 space-y-1.5">
          {entries.map((e) => {
            const href = SOURCE_HREF(e);
            return (
              <li key={`${e.source}:${e.sourceId}:${e.seq}`} className="border-l-2 border-line pl-3">
                <span className="flex flex-wrap items-center gap-2">
                  <Chip>{href ? <Link href={href} className="hover:underline">{SOURCE_LABEL[e.source]}</Link> : SOURCE_LABEL[e.source]}</Chip>
                  <span className="font-medium">{nice(e.eventType)}</span>
                  {e.toStatus && <Badge status={e.toStatus} />}
                  <span className="text-xs text-muted">{fmtDate(e.occurredAt)} · {e.actorId}</span>
                </span>
              </li>
            );
          })}
        </ol>
      </details>
    </div>
  );
}

/** Monitoring after maintenance for one anomaly: sessions, observations and the resolution action. */
export function PostMaintenanceCard({ anomalyId, anomalyStatus, sessions, recurrences, session }: {
  anomalyId: string; anomalyStatus: string; sessions: PostMaintenanceSession[]; recurrences: MonitoringLifecycle['recurrences']; session: Session;
}) {
  const open = anomalyStatus === 'ACTIVE' || anomalyStatus === 'ACKNOWLEDGED';
  const canResolve = hasRole(session, 'HVAC_ENGINEER', 'MAINTENANCE_SUPERVISOR');
  return (
    <Card title="Monitoring after maintenance" action={<Link className="text-sm text-brand hover:underline" href="/condition/post-maintenance">Policy</Link>}>
      {sessions.length === 0 ? <Empty>No maintenance completed for this anomaly yet. Monitoring starts when the FSM reports the work completed or the inspection is submitted.</Empty> : (
        <ul className="divide-y divide-line text-sm">
          {sessions.map((s) => {
            const eligible = s.status === 'CONCLUDED' && s.outcome === 'APPARENTLY_RECOVERED' && s.verificationStatus === 'VERIFIED' && open;
            return (
              <li key={s.id} className="space-y-1 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge status={s.status} />{s.outcome && <Badge status={s.outcome} />}
                  <span className="text-xs text-muted">maintenance completed {fmtDate(s.maintenanceCompletedAt)} ({s.trigger === 'FSM_COMPLETED' ? 'FSM' : 'inspection submitted'})</span>
                  <Link className="text-xs text-brand hover:underline" href={`/records/${s.assuranceRecordId}`}>record</Link>
                </div>
                {s.status === 'AWAITING_POLICY' && <p className="text-xs text-warn">No approved monitoring policy: the observation window is the engineers&apos; decision, so observation waits for one.</p>}
                {s.windowEndsAt && <p className="text-xs text-soft">Window {Math.round((s.windowSeconds ?? 0) / 60)} min, until {fmtDate(s.windowEndsAt)} (policy v{s.policy?.version ?? '?'}): at least {s.minEvaluations} evaluable evaluations and {Math.round((s.minEvaluableShare ?? 0) * 100)}% evaluable.{s.counts ? ` So far ${s.counts.evaluable}/${s.counts.total} evaluable, ${s.counts.triggered} triggered.` : ''}</p>}
                {s.outcome && <p className="text-xs">{OUTCOME_TEXT[s.outcome]}</p>}
                {s.reasons.length > 0 && <ul className="ml-4 list-disc text-xs text-muted">{s.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
                <p className="text-xs text-soft">Verification of the work: {s.verificationStatus ? nice(s.verificationStatus) : 'not yet reviewed'}</p>
                {eligible && canResolve && (
                  <ActionForm action={resolveByMaintenance.bind(null, anomalyId, s.id)} submitLabel="Resolve by maintenance" submitClassName={ghostButtonCls} className="mt-2 space-y-2">
                    <Field label="Why" hint="Recovery was observed and the work verified; your judgement closes the anomaly. 10 characters or more."><textarea name="note" rows={2} className={inputCls} /></Field>
                  </ActionForm>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {recurrences.length > 0 && (
        <>
          <h3 className="mt-3 text-sm font-medium">Recurrence after maintenance</h3>
          <ul className="text-xs">
            {recurrences.map((r) => (
              <li key={r.id}>
                <Link className="text-brand hover:underline" href={`/condition/anomalies/${r.anomalyId === anomalyId ? r.maintainedAnomalyId : r.anomalyId}`}>{r.anomalyId === anomalyId ? 'maintained occurrence' : 'new occurrence'}</Link>{' '}
                raised {fmtDate(r.detectedAt)}, {Math.round(r.intervalSeconds / 3600)} h after the maintenance{r.withinWindow === null ? '' : r.withinWindow ? ', within the recurrence window' : ', outside the recurrence window'}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-2 text-xs text-muted">These are observations of the condition. Nothing here declares the maintenance successful; outcome assurance from pre and post measurements comes in Phase 5.</p>
    </Card>
  );
}
