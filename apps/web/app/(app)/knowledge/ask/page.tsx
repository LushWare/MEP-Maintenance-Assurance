import { AskKnowledge } from '@/components/ask-knowledge';
import { KnowledgeTabs } from '@/components/knowledge';
import { Card, Empty, fmtDate, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';

export const metadata = { title: 'Ask engineering knowledge' };

interface AnswerLog { id: string; question: string; mode: string; model: string | null; answered: boolean; askedBy: string; createdAt: string; fallbackReason: string | null }

const EQUIPMENT_TYPES = [
  { key: 'AHU', label: 'AHU' },
  { key: 'CHW_PUMP', label: 'Chilled-water pump' },
];

export default async function AskPage() {
  const session = await requireSession();
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const history = await api<AnswerLog[]>('/api/asset/v1/knowledge/answers');

  return (
    <>
      <PageHeader
        hideTitle
        title="Ask engineering knowledge"
        subtitle="Ask in plain words. The answer comes only from approved knowledge items and approved documents, and every statement links to the passage it rests on. When nothing approved covers the question, nothing is answered."
      />
      <KnowledgeTabs active="/knowledge/ask" />
      <AskKnowledge equipmentTypes={EQUIPMENT_TYPES} />

      <Card className="mt-6" title={engineer ? 'Recent questions (everyone)' : 'Your recent questions'}>
        {!history.ok ? <p className="text-sm text-bad">{history.message}</p> : history.data.length === 0 ? <Empty>No questions yet.</Empty> : (
          <Table head={['Asked', 'Question', 'Answer', ...(engineer ? ['By'] : [])]}>
            {history.data.map((h) => (
              <tr key={h.id}>
                <Td className="whitespace-nowrap text-xs">{fmtDate(h.createdAt)}</Td>
                <Td>{h.question}</Td>
                <Td className="text-xs">
                  {h.answered ? (h.mode === 'MODEL' ? `answered (${h.model})` : 'answered (quoted)') : <span className="text-warn">not answered</span>}
                  {h.fallbackReason && <span className="block text-muted">model not used: {h.fallbackReason}</span>}
                </Td>
                {engineer && <Td className="font-mono text-[10px]">{h.askedBy}</Td>}
              </tr>
            ))}
          </Table>
        )}
        {engineer && <p className="mt-3 text-xs text-muted">Unanswered questions show where approved knowledge is missing.</p>}
      </Card>
    </>
  );
}
