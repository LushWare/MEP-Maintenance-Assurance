import { ApiError, Badge, Card, fmtDate, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';

interface RecordDetail {
  recordNumber: string; assetId: string; executionStatus: string; verificationStatus: string; outcomeStatus: string; assuranceStatus: string; createdAt: string;
  procedureVersion: { version: string; status: string; procedure: { procedureKey: string; title: string } };
  requirementVersion: { version: string; requirement: { requirementKey: string; title: string } };
  events: { seq: number; eventType: string; actorId: string; occurredAt: string; payload: unknown; entryHash: string }[];
  historyIntegrity: { valid: boolean; brokenAt: number | null };
}

export default async function RecordPage(props: PageProps<'/records/[id]'>) {
  const { id } = await props.params;
  const r = await api<RecordDetail>(`/api/assurance/v1/records/${id}`);
  if (!r.ok) return <ApiError result={r} what="record" />;
  const d = r.data;
  return (
    <>
      <PageHeader title={d.recordNumber} subtitle={`${d.procedureVersion.procedure.title} · ${d.requirementVersion.requirement.requirementKey}`} />
      <div className="grid gap-6 lg:grid-cols-4">
        {[['Execution', d.executionStatus], ['Verification', d.verificationStatus], ['Outcome', d.outcomeStatus], ['Assurance', d.assuranceStatus]].map(([k, v]) => (
          <Card key={k}><p className="text-xs uppercase tracking-wide text-slate-500">{k}</p><div className="mt-2"><Badge status={v!} /></div></Card>
        ))}
      </div>
      <Card className="mt-6" title={<>History {d.historyIntegrity.valid ? <Badge status="APPROVED" label="hash chain intact" /> : <Badge status="BAD" label={`chain broken at #${d.historyIntegrity.brokenAt}`} />}</>}>
        <ol className="space-y-3 text-sm">
          {d.events.map((e) => (
            <li key={e.seq}>
              <span className="font-medium">#{e.seq} {e.eventType}</span> <span className="text-xs text-slate-500">{fmtDate(e.occurredAt)} · {e.actorId}</span>
              <pre className="mt-1 overflow-x-auto rounded bg-side p-2 text-xs">{JSON.stringify(e.payload, null, 2)}</pre>
              <p className="font-mono text-[10px] text-slate-400">{e.entryHash}</p>
            </li>
          ))}
        </ol>
      </Card>
      <p className="mt-4 text-xs text-slate-500">Inspection, verification and sealing screens follow in the next phase (docs/maintenance-assurance/16-development-roadmap.md).</p>
    </>
  );
}
