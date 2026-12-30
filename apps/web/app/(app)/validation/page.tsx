import { ActionForm } from '@/components/action-form';
import { Classification } from '@/components/pilot-ui';
import { ApiError, Badge, Card, Empty, Field, fmtDate, inputCls, PageHeader, smallGhostCls, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { moveDefect, reportDefect } from './actions';

export const metadata = { title: 'Validation and Defects' };

interface Summary { scenarios: { id: string; scenarioKey: string; title: string; status: string; passed: number; failed: number; dataClassification: string; createdAt: string }[]; passed: number; failed: number; checks: number }
interface Defect { id: string; number: number; title: string; description: string; severity: string; category: string; status: string; resolution: string | null; retestRunId: string | null; foundIn: string | null; affectedArea: string | null; createdAt: string; updatedAt: string }

const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const CATEGORIES = [
  'ENGINEERING_CALCULATION', 'ANOMALY_DETECTION', 'RECOMMENDATION', 'EQUIPMENT_SENSOR_MAPPING', 'TELEMETRY_LOSS_OR_DUPLICATION', 'WORK_ORDER_SYNC', 'OUTCOME_CLASSIFICATION',
  'EVIDENCE', 'OFFLINE_SYNC', 'SECURITY_TENANT_ISOLATION', 'END_TO_END_WORKFLOW', 'USABILITY', 'PERFORMANCE', 'DEPLOYMENT', 'OTHER',
];
const MOVES: Record<string, string[]> = { OPEN: ['IN_PROGRESS', 'RESOLVED', 'WONT_FIX', 'DUPLICATE'], IN_PROGRESS: ['OPEN', 'RESOLVED', 'WONT_FIX', 'DUPLICATE'], RESOLVED: ['VERIFIED', 'OPEN'], WONT_FIX: ['OPEN'], DUPLICATE: ['OPEN'], VERIFIED: [] };

export default async function ValidationPage() {
  const session = await requireSession();
  const canMove = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'SYSTEM_ADMIN');
  const [summary, defects] = await Promise.all([
    api<Summary>('/api/assurance/v1/validation-runs/summary'),
    api<Defect[]>('/api/assurance/v1/defects'),
  ]);
  const passedRuns = summary.ok ? summary.data.scenarios.filter((r) => r.status === 'PASSED') : [];

  return (
    <>
      <PageHeader
        title="Validation and Defects"
        subtitle="The latest recorded run of each scenario, and the defect register. Every scenario run is SIMULATED: it shows the software behaves as specified, not how site equipment performed. A defect is VERIFIED only by a passed run recorded after the fix."
      />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card title="Scenarios (Latest Run Each)" action={summary.ok ? <span className="text-xs text-muted">{summary.data.passed} passed · {summary.data.failed} not passed · {summary.data.checks} checks</span> : undefined}>
            {!summary.ok ? <ApiError result={summary} what="validation runs" /> : summary.data.scenarios.length === 0 ? <Empty>No run recorded. Run the scenarios with RECORD_RUNS=1.</Empty> : (
              <Table head={['Scenario', 'Status', 'Checks', 'Data', 'Recorded']}>
                {summary.data.scenarios.map((r) => (
                  <tr key={r.id}><Td className="text-sm">{r.scenarioKey}<div className="text-xs text-muted">{r.title}</div></Td><Td><Badge status={r.status} /></Td><Td>{r.passed} / {r.passed + r.failed}</Td><Td><Classification value={r.dataClassification} /></Td><Td className="text-xs">{fmtDate(r.createdAt)}</Td></tr>
                ))}
              </Table>
            )}
          </Card>
          <Card title="Defect Register">
            {!defects.ok ? <ApiError result={defects} what="defects" /> : defects.data.length === 0 ? <Empty>No defect reported.</Empty> : (
              <Table head={['#', 'Defect', 'Severity', 'Status', 'Move']}>
                {defects.data.map((d) => (
                  <tr key={d.id}>
                    <Td className="font-mono text-xs">{d.number}</Td>
                    <Td className="text-sm">{d.title}<div className="text-xs text-muted">{d.category}{d.affectedArea ? ` · ${d.affectedArea}` : ''}{d.foundIn ? ` · found in ${d.foundIn}` : ''}</div>{d.resolution && <div className="text-xs">Resolution: {d.resolution}</div>}</Td>
                    <Td><Badge status={d.severity === 'CRITICAL' || d.severity === 'HIGH' ? 'CRITICAL' : d.severity === 'MEDIUM' ? 'WARNING' : 'UNKNOWN'} label={d.severity} /></Td>
                    <Td><Badge status={d.status} />{d.retestRunId && <div className="font-mono text-[10px] text-subtle">retest {d.retestRunId.slice(0, 8)}</div>}</Td>
                    <Td>
                      {canMove && (MOVES[d.status] ?? []).length > 0 && (
                        <ActionForm action={moveDefect.bind(null, d.id)} submitLabel="Move" submitClassName={smallGhostCls} className="space-y-1">
                          <select name="status" className={inputCls}>{MOVES[d.status]!.map((x) => <option key={x}>{x}</option>)}</select>
                          {d.status !== 'RESOLVED' && <input name="resolution" className={inputCls} placeholder="Resolution (for RESOLVED, WONT_FIX, DUPLICATE)" />}
                          {d.status === 'RESOLVED' && <select name="retestRunId" className={inputCls}><option value="">Retest run…</option>{passedRuns.map((r) => <option key={r.id} value={r.id}>{r.scenarioKey} · {fmtDate(r.createdAt)}</option>)}</select>}
                          <input name="comment" required minLength={3} className={inputCls} placeholder="Comment" />
                        </ActionForm>
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>
        <Card title="Report a Defect">
          <ActionForm action={reportDefect} submitLabel="Report" className="space-y-3">
            <Field label="Title"><input name="title" required minLength={5} className={inputCls} /></Field>
            <Field label="Description"><textarea name="description" required minLength={10} rows={4} className={inputCls} /></Field>
            <Field label="Severity"><select name="severity" className={inputCls} defaultValue="MEDIUM">{SEVERITIES.map((x) => <option key={x}>{x}</option>)}</select></Field>
            <Field label="Category"><select name="category" className={inputCls}>{CATEGORIES.map((x) => <option key={x}>{x}</option>)}</select></Field>
            <Field label="Affected area"><input name="affectedArea" className={inputCls} /></Field>
            <Field label="Steps to reproduce"><textarea name="reproduction" rows={3} className={inputCls} /></Field>
            <Field label="Found in" hint='e.g. "pilot week 3, AHU-02"'><input name="foundIn" className={inputCls} /></Field>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
