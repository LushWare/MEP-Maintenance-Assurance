import Link from 'next/link';
import { ApiError, Badge, Card, Empty, fmtDate, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { orgScope } from '@/lib/org';
import type { RecordRow } from '@/lib/types';

export const metadata = { title: 'Assurance Records' };

export default async function RecordsPage() {
  const records = (await orgScope()).byAsset(await api<RecordRow[]>('/api/assurance/v1/records'), (r) => r.assetId);
  return (
    <>
      <PageHeader hideTitle title="Assurance Records" subtitle="Execution, verification and outcome are tracked separately; the assurance status is derived from all three." />
      <Card>
        {!records.ok ? <ApiError result={records} what="records" /> : records.data.length === 0 ? <Empty>No records yet.</Empty> : (
          <Table head={['Record', 'Procedure', 'Execution', 'Verification', 'Outcome', 'Assurance', 'Opened']}>
            {records.data.map((r) => (
              <tr key={r.id}>
                <Td className="font-medium"><Link href={`/records/${r.id}`} className="text-brand hover:underline">{r.recordNumber}</Link></Td>
                <Td>{r.procedureVersion.procedure.title}<div className="text-xs text-muted">v{r.procedureVersion.version} <Badge status={r.procedureVersion.status} /></div></Td>
                <Td><Badge status={r.executionStatus} /></Td>
                <Td><Badge status={r.verificationStatus} /></Td>
                <Td><Badge status={r.outcomeStatus} /></Td>
                <Td><Badge status={r.assuranceStatus} /></Td>
                <Td className="text-xs">{fmtDate(r.createdAt)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
