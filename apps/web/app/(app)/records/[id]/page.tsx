import Link from 'next/link';
import { ClipboardCheck } from 'lucide-react';
import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, buttonCls, Card, Empty, Field, fmtDate, inputCls, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import type { Criterion, InspectionView } from '@/lib/inspection-types';
import { hasRole, requireSession } from '@/lib/session';
import { engineeringReview, reevaluate, review } from './actions';

interface RecordDetail {
  recordNumber: string; assetId: string; executionStatus: string; verificationStatus: string; outcomeStatus: string; assuranceStatus: string; createdAt: string;
  procedureVersion: { version: string; status: string; procedure: { procedureKey: string; title: string } };
  requirementVersion: { version: string; requirement: { requirementKey: string; title: string } };
  events: { seq: number; eventType: string; statusKind: string | null; fromStatus: string | null; toStatus: string | null; actorId: string; actorRoles: string[]; justification: string | null; occurredAt: string; payload: unknown; entryHash: string }[];
  historyIntegrity: { valid: boolean; brokenAt: number | null };
}

const smallGhost = 'inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-xs font-medium hover:bg-side disabled:opacity-50';
const dangerBtn = 'inline-flex items-center gap-1.5 rounded-md bg-bad px-3 py-2 text-sm font-medium text-white hover:bg-bad/90 disabled:opacity-50';
const fmtNum = (n: number | null) => (n === null ? '—' : String(+n.toFixed(4)));

export default async function RecordPage(props: PageProps<'/records/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const [r, iv] = await Promise.all([
    api<RecordDetail>(`/api/assurance/v1/records/${encodeURIComponent(id)}`),
    api<InspectionView>(`/api/assurance/v1/records/${encodeURIComponent(id)}/inspection`),
  ]);
  if (!r.ok) return <ApiError result={r} what="record" />;
  const d = r.data;
  const v = iv.ok ? iv.data : null;
  const performer = v?.record.performedBy.includes(session.userId) ?? false;
  const reviewer = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const ev = v?.latestEvaluation ?? null;
  const sealed = Boolean(v?.record.sealedAt);

  return (
    <>
      <PageHeader
        title={d.recordNumber}
        subtitle={`${d.procedureVersion.procedure.title} v${d.procedureVersion.version} · ${d.requirementVersion.requirement.requirementKey}`}
        action={
          <Link href={`/records/${id}/inspection`} className={buttonCls}>
            <ClipboardCheck className="h-4 w-4" aria-hidden /> {v?.inspection ? 'Open inspection' : 'Inspection'}
          </Link>
        }
      />
      <div className="grid gap-4 lg:grid-cols-4">
        {[
          ['Execution', d.executionStatus, 'Was the work done?'],
          ['Procedure verification', d.verificationStatus, 'Was it done properly and evidenced?'],
          ['Maintenance outcome', d.outcomeStatus, 'Did the equipment reach the intended condition?'],
          ['Assurance', d.assuranceStatus, 'Derived from the three above'],
        ].map(([k, val, hint]) => (
          <Card key={k}>
            <p className="text-xs uppercase tracking-wide text-slate-500">{k}</p>
            <div className="mt-2"><Badge status={val!} /></div>
            <p className="mt-2 text-xs text-slate-500">{hint}</p>
          </Card>
        ))}
      </div>
      {!iv.ok && <div className="mt-6"><ApiError result={iv} what="inspection and verification" /></div>}

      {v && (
        <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_340px]">
          <div className="space-y-6">
            <Card
              title={<>Verification {ev && <span className="ml-2 text-xs font-normal text-slate-500">{ev.trigger.replaceAll('_', ' ').toLowerCase()} · {fmtDate(ev.evaluatedAt)}</span>}</>}
              action={reviewer && ev && !sealed && !v.record.engineeringReviewedBy ? (
                <ActionForm action={reevaluate.bind(null, id)} submitLabel="Re-evaluate" submitClassName={smallGhost} />
              ) : undefined}
            >
              {!ev ? (
                <Empty>{v.inspection ? 'Verification runs when the inspection is submitted.' : 'No inspection yet.'}</Empty>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-md bg-side p-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2"><span className="font-medium">Engine outcome:</span> <Badge status={ev.outcome} /></div>
                    <p className="mt-1">{ev.outcomeExplanation}</p>
                    {ev.caveats.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-slate-600">{ev.caveats.map((c) => <li key={c}>{c}</li>)}</ul>}
                  </div>
                  <CriteriaTable criteria={ev.criteria.criteria} />
                  <p className="font-mono text-[10px] text-slate-400">inputs sha256 {ev.inputsSha256} · {ev.engineVersion}</p>
                </div>
              )}
            </Card>

            {v.window && v.window.status !== 'NOT_STARTED' && (
              <Card title="Post-maintenance observation">
                <div className="flex items-center gap-2 text-sm">
                  <Badge status={v.window.status === 'COMPLETE' ? 'APPROVED' : v.window.status === 'PENDING' ? 'PENDING' : 'NOT_EVALUABLE'} label={v.window.status.toLowerCase()} />
                  <span>{v.window.detail}</span>
                </div>
                <p className="mt-2 text-xs text-slate-500">The window length is the asset&apos;s approved setting. When it ends, the engine evaluates telemetry stability automatically.</p>
              </Card>
            )}
          </div>

          <aside className="space-y-6">
            <Card title="Inspection">
              {v.inspection ? (
                <dl className="space-y-1 text-sm">
                  <div className="flex justify-between"><dt className="text-slate-500">Status</dt><dd><Badge status={v.inspection.status === 'LOCKED' || v.inspection.status === 'SUBMITTED' ? 'APPROVED' : 'OPEN'} label={v.inspection.status.replaceAll('_', ' ')} /></dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">Started</dt><dd>{fmtDate(v.inspection.startedAt)}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">Submitted</dt><dd>{fmtDate(v.inspection.submittedAt)}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">Findings open</dt><dd>{v.inputs?.findings.filter((f) => !f.resolved).length ?? 0}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">Evidence items</dt><dd>{v.evidence.length}</dd></div>
                </dl>
              ) : <Empty>Not started</Empty>}
            </Card>

            {d.verificationStatus === 'PENDING_REVIEW' && !sealed && (
              <Card title="Supervisor review">
                {!reviewer ? <p className="text-sm text-slate-600">A maintenance supervisor or HVAC engineer reviews the submitted procedure.</p>
                  : performer ? <p className="text-sm text-slate-600">You recorded part of this work, so someone else must review it (segregation of duties).</p>
                  : (
                    <div className="space-y-4">
                      <p className="text-sm text-slate-600">Check the steps, measurements and evidence in the <Link className="underline" href={`/records/${id}/inspection`}>inspection</Link>, then decide.</p>
                      <ActionForm action={review.bind(null, id, 'VERIFY')} submitLabel="Verify procedure" className="space-y-2">
                        <input name="note" placeholder="Comment (optional)" className={inputCls} />
                      </ActionForm>
                      <details>
                        <summary className="cursor-pointer text-sm font-medium">Return or reject</summary>
                        <div className="mt-3 space-y-3">
                          <ActionForm action={review.bind(null, id, 'RETURN')} submitLabel="Return for rework" submitClassName={smallGhost} className="space-y-2">
                            <textarea name="note" required minLength={10} rows={2} placeholder="What must be corrected (min 10 characters)" className={inputCls} />
                          </ActionForm>
                          <ActionForm action={review.bind(null, id, 'REJECT')} submitLabel="Reject" submitClassName={dangerBtn} className="space-y-2">
                            <textarea name="note" required minLength={10} rows={2} placeholder="Why the work is rejected (min 10 characters)" className={inputCls} />
                          </ActionForm>
                        </div>
                      </details>
                    </div>
                  )}
              </Card>
            )}

            {(d.verificationStatus === 'INCOMPLETE' || d.verificationStatus === 'REJECTED') && reviewer && !performer && !sealed && (
              <Card title="Rework">
                <p className="mb-3 text-sm text-slate-600">
                  {d.verificationStatus === 'INCOMPLETE' ? 'The procedure did not pass its procedural criteria (for example an unresolved major finding). Resolve findings in the inspection, then return it.' : 'The work was rejected. Return it to the technician to redo it.'}
                </p>
                <ActionForm action={review.bind(null, id, 'RETURN')} submitLabel="Return for rework" submitClassName={smallGhost} className="space-y-2">
                  <textarea name="note" required minLength={10} rows={2} placeholder="What must be done (min 10 characters)" className={inputCls} />
                </ActionForm>
              </Card>
            )}

            {v.record.engineeringReviewRequired && (
              <Card title="Engineering review">
                {v.record.engineeringReviewedBy ? (
                  <p className="text-sm">Reviewed {fmtDate(v.record.engineeringReviewedAt)}. See the record history for the justification.</p>
                ) : d.verificationStatus !== 'VERIFIED' ? (
                  <p className="text-sm text-slate-600">Required. Available once the procedure is verified.</p>
                ) : d.outcomeStatus === 'PENDING_MEASUREMENT' ? (
                  <p className="text-sm text-slate-600">Required. Available once the outcome is measured.</p>
                ) : !engineer ? (
                  <p className="text-sm text-slate-600">Required: an HVAC engineer must review this outcome.</p>
                ) : performer ? (
                  <p className="text-sm text-slate-600">You recorded part of this work, so another engineer must review it.</p>
                ) : (
                  <ActionForm action={engineeringReview.bind(null, id)} submitLabel="Record engineering review" className="space-y-3">
                    <Field label="Decision" hint={d.outcomeStatus === 'INCONCLUSIVE' ? 'The engine could not decide; resolve the outcome from the evidence.' : 'Outcome results come from the engine; you can confirm them.'}>
                      <select name="resolution" required className={inputCls}>
                        {d.outcomeStatus === 'INCONCLUSIVE' ? (
                          <>
                            <option value="SUCCESSFUL">Resolve as successful</option>
                            <option value="PARTIALLY_SUCCESSFUL">Resolve as partially successful</option>
                            <option value="UNSUCCESSFUL">Resolve as unsuccessful</option>
                          </>
                        ) : (
                          <option value="CONFIRM">Confirm {d.outcomeStatus.replaceAll('_', ' ').toLowerCase()}</option>
                        )}
                      </select>
                    </Field>
                    <Field label="Engineering justification" hint="Minimum 20 characters. Recorded in the record's hash-chained history.">
                      <textarea name="justification" required minLength={20} rows={3} className={inputCls} />
                    </Field>
                  </ActionForm>
                )}
              </Card>
            )}
          </aside>
        </div>
      )}

      <Card className="mt-6" title={<>History {d.historyIntegrity.valid ? <Badge status="APPROVED" label="hash chain intact" /> : <Badge status="BAD" label={`chain broken at #${d.historyIntegrity.brokenAt}`} />}</>}>
        <ol className="space-y-3 text-sm">
          {d.events.map((e) => (
            <li key={e.seq}>
              <span className="font-medium">#{e.seq} {e.eventType.replaceAll('_', ' ').toLowerCase()}</span>
              {e.statusKind && <span className="ml-2 text-xs">{e.statusKind.toLowerCase()}: {e.fromStatus?.replaceAll('_', ' ')} → <span className="font-medium">{e.toStatus?.replaceAll('_', ' ')}</span></span>}
              <span className="ml-2 text-xs text-slate-500">{fmtDate(e.occurredAt)} · {e.actorRoles.join(', ') || 'user'} · {e.actorId}</span>
              {e.justification && <p className="mt-1 rounded bg-side px-2 py-1 text-xs">“{e.justification}”</p>}
              {e.payload != null && (
                <details className="mt-1"><summary className="cursor-pointer text-xs text-slate-500">details</summary><pre className="mt-1 overflow-x-auto rounded bg-side p-2 text-xs">{JSON.stringify(e.payload, null, 2)}</pre></details>
              )}
              <p className="font-mono text-[10px] text-slate-400">{e.entryHash}</p>
            </li>
          ))}
        </ol>
      </Card>
    </>
  );
}

function CriteriaTable({ criteria }: { criteria: Criterion[] }) {
  const groups: [string, Criterion[]][] = [
    ['Procedure (decides verification)', criteria.filter((c) => c.procedural)],
    ['Outcome (decides the maintenance outcome)', criteria.filter((c) => !c.procedural)],
  ];
  return (
    <div className="space-y-4">
      {groups.map(([title, rows]) => rows.length > 0 && (
        <div key={title}>
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">{title}</p>
          <Table head={['Criterion', 'Result', 'Before', 'After', 'Approved value', 'Why']}>
            {rows.map((c) => (
              <tr key={c.criterionKey}>
                <Td><span className="font-medium">{c.label}</span><span className="block text-xs text-slate-500">{c.significance.toLowerCase()} · {c.kind.replaceAll('_', ' ').toLowerCase()}</span></Td>
                <Td><Badge status={c.result} label={c.result.replaceAll('_', ' ')} /></Td>
                <Td>{fmtNum(c.preValue)}</Td>
                <Td>{fmtNum(c.postValue)}</Td>
                <Td>{c.limitValue === null ? '—' : <>{fmtNum(c.limitValue)}{c.limitSource && <span className="block text-xs text-slate-500">{c.limitSource.key} v{c.limitSource.version}</span>}</>}</Td>
                <Td className="text-xs text-slate-600">{c.explanation}</Td>
              </tr>
            ))}
          </Table>
        </div>
      ))}
    </div>
  );
}
