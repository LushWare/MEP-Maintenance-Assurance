import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Badge, Card, Empty, ghostButtonCls, PageHeader, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { adopt, decideRule } from './actions';

export const metadata = { title: 'Rules' };

interface RuleRow {
  id: string; ruleKey: string; name: string; ruleType: string; scope: 'TENANT' | 'PLATFORM';
  versions: { id: string; version: string; status: string; effectiveFrom: string | null; createdBy: string | null }[];
}

export default async function RulesPage() {
  const session = await requireSession();
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const rules = await api<RuleRow[]>('/api/monitoring/v1/rules');
  const tenantKeys = new Set(rules.ok ? rules.data.filter((r) => r.scope === 'TENANT').map((r) => r.ruleKey) : []);
  return (
    <>
      <PageHeader hideTitle
        title="Engineering rules"
        subtitle="Platform rules are drafts. An HVAC engineer adopts a rule for this company; a different engineer approves it. Until then it runs in simulation and never raises anomalies."
      />
      <Card>
        {!rules.ok ? <ApiError result={rules} what="rules" /> : rules.data.length === 0 ? <Empty>No rules.</Empty> : (
          <Table head={['Rule', 'Scope', 'Versions', 'Action']}>
            {rules.data.map((r) => (
              <tr key={r.id}>
                <Td><span className="font-medium">{r.name}</span><div className="font-mono text-xs text-muted">{r.ruleKey} · {r.ruleType}</div></Td>
                <Td><Badge status={r.scope === 'TENANT' ? 'OPEN' : 'UNKNOWN'} label={r.scope.toLowerCase()} /></Td>
                <Td>{r.versions.map((v) => <div key={v.id} className="text-xs">v{v.version} <Badge status={v.status} />{engineer && <> · <Link className="text-brand hover:underline" href={`/rules/test?version=${v.id}`}>test against history</Link></>}</div>)}</Td>
                <Td>
                  {engineer && r.scope === 'PLATFORM' && !tenantKeys.has(r.ruleKey) && <ActionForm action={adopt.bind(null, r.ruleKey)} submitLabel="Adopt for review" submitClassName={ghostButtonCls} />}
                  {engineer && r.scope === 'TENANT' && r.versions.filter((v) => v.status === 'IN_REVIEW').map((v) =>
                    v.createdBy === session.userId ? <p key={v.id} className="text-xs text-muted">You adopted v{v.version}: another engineer approves.</p> : (
                      <div key={v.id} className="flex gap-2">
                        <ActionForm action={decideRule.bind(null, v.id, 'APPROVED')} submitLabel={`Approve v${v.version}`} submitClassName={ghostButtonCls} />
                        <ActionForm action={decideRule.bind(null, v.id, 'REJECTED')} submitLabel="Reject" submitClassName={ghostButtonCls} />
                      </div>
                    ),
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
