import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Empty, Field, fmtDate, inputCls, PageHeader, smallGhostCls, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { commissionPoint, verifyCommissioning } from './actions';

export const metadata = { title: 'Sensor commissioning' };

interface Check { key: string; status: string; detail: string }
interface CommissioningRecord {
  id: string; dataPointId: string; assetId: string | null; parameterKey: string | null; result: 'PASSED' | 'FAILED'; checks: Check[];
  referenceCheck: { comparison: { telemetryMean: number; referenceValue: number; unit: string; difference: number; allowed: number | null; within: boolean | null } | null } | null;
  performedBy: string; performedAt: string; verificationDecision: 'ACCEPTED' | 'REJECTED' | null; verifiedBy: string | null; verifiedAt: string | null; verificationComment: string | null;
}

const round = (v: number) => String(+v.toFixed(3));

export default async function CommissioningPage() {
  const session = await requireSession();
  const canPerform = hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const canVerify = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  const records = await api<CommissioningRecord[]>('/api/telemetry/v1/commissioning');

  return (
    <>
      <PageHeader
        title="Sensor commissioning"
        subtitle="Each point is checked for identity, configuration, mapping, calibration, communication and agreement with a reference instrument, then verified by a second person. The allowed difference comes only from the stated sensor accuracy and instrument uncertainty; nothing is assumed. Physical installation is done by qualified personnel with appropriate isolation."
      />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <Card title="Commissioning records">
            {!records.ok ? <ApiError result={records} what="commissioning records" /> : records.data.length === 0 ? <Empty>No point has been commissioned yet.</Empty> : (
              <Table head={['Point', 'Result', 'Reference check', 'Performed', 'Verification']}>
                {records.data.slice(0, 100).map((r) => {
                  const failing = r.checks.filter((c) => c.status === 'FAIL' || c.status === 'MISSING');
                  const cmp = r.referenceCheck?.comparison;
                  const mine = r.performedBy === session.userId;
                  return (
                    <tr key={r.id}>
                      <Td className="text-xs"><div className="font-mono">{r.parameterKey ?? r.dataPointId}</div><div className="text-subtle">{r.dataPointId}</div></Td>
                      <Td>
                        <Badge status={r.result} />
                        {failing.length > 0 && <ul className="mt-1 text-xs text-bad">{failing.map((c) => <li key={c.key}>{c.key}: {c.detail}</li>)}</ul>}
                      </Td>
                      <Td className="text-xs">{cmp ? <>telemetry {round(cmp.telemetryMean)} vs reference {round(cmp.referenceValue)} {cmp.unit}<br />difference {round(cmp.difference)}, allowed {cmp.allowed === null ? 'not stated' : `±${round(cmp.allowed)}`}</> : r.checks.find((c) => c.key === 'REFERENCE_CHECK')?.detail ?? '—'}</Td>
                      <Td className="text-xs">{fmtDate(r.performedAt)}</Td>
                      <Td className="text-xs">
                        {r.verificationDecision ? <><Badge status={r.verificationDecision} /><div>{fmtDate(r.verifiedAt)}</div>{r.verificationComment && <div className="text-muted">{r.verificationComment}</div>}</>
                          : !canVerify ? <Badge status="AWAITING_VERIFICATION" />
                          : mine ? <span className="text-muted">awaiting a second person (you performed it)</span>
                          : (
                            <ActionForm action={verifyCommissioning.bind(null, r.id)} submitLabel="Record" submitClassName={smallGhostCls} className="space-y-1">
                              <select name="decision" className={inputCls} defaultValue={r.result === 'PASSED' ? 'ACCEPTED' : 'REJECTED'}>
                                {r.result === 'PASSED' && <option value="ACCEPTED">Accept</option>}
                                <option value="REJECTED">Reject</option>
                              </select>
                              <input name="comment" className={inputCls} placeholder="Comment (required to reject)" />
                            </ActionForm>
                          )}
                      </Td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </Card>
        </div>
        {canPerform && (
          <Card title="Commission a data point">
            <ActionForm action={commissionPoint} submitLabel="Commission" className="space-y-3">
              <Field label="Data point id" hint="From the IoT devices page"><input name="dataPointId" required className={inputCls} /></Field>
              <Field label="Reading window (s)" hint="Telemetry compared with the reference; default: the point's stale-after time"><input name="windowSeconds" type="number" min={5} className={inputCls} /></Field>
              <Field label="Reference reading" hint="Taken now with a calibrated instrument; leave empty for status points"><div className="flex gap-1"><input name="referenceValue" type="number" step="any" className={inputCls} placeholder="value" /><input name="referenceUnit" className={inputCls} placeholder="unit" /></div></Field>
              <Field label="Reference taken at"><input name="referenceAt" type="datetime-local" className={inputCls} /></Field>
              <Field label="Instrument"><div className="grid grid-cols-2 gap-1"><input name="instrumentKind" className={inputCls} placeholder="kind" /><input name="instrumentSerial" className={inputCls} placeholder="serial number" /></div></Field>
              <Field label="Instrument calibration valid until / stated uncertainty" hint="From its calibration certificate"><div className="flex gap-1"><input name="instrumentCalUntil" type="date" className={inputCls} /><input name="instrumentUncertainty" type="number" step="any" className={inputCls} placeholder="±" /></div></Field>
              <Field label="Evidence"><div className="flex gap-1"><select name="evidenceKind" className={inputCls}>{['PHOTO', 'DOCUMENT', 'CERTIFICATE', 'OTHER'].map((x) => <option key={x}>{x}</option>)}</select><input name="evidenceRef" className={inputCls} placeholder="reference" /></div></Field>
              <Field label="Notes"><textarea name="notes" className={inputCls} rows={2} /></Field>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
