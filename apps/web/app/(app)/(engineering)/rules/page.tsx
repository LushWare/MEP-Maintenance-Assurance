import { FlaskConical, Hourglass, Lightbulb, Radio, Target } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ActionForm } from '@/components/action-form';
import { Guarantees, Step } from '@/components/explainer';
import { ApiError, Badge, Card, Chip, Empty, fmtDate, PageHeader, smallButtonCls, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { adopt, decideRule } from './actions';

export const metadata = { title: 'Rules' };

interface Version { id: string; version: string; status: string; effectiveFrom: string | null; createdBy: string | null; createdAt?: string; changeNote?: string | null }
interface RuleRow { id: string; ruleKey: string; name: string; ruleType: string; scope: 'TENANT' | 'PLATFORM'; versions: Version[] }

/** What each kind of rule watches for, in words. */
const TYPES: Record<string, [string, string]> = {
  THRESHOLD: ['Limit', 'A reading goes past one of the asset\'s approved limits.'],
  OPERATING_RANGE: ['Operating range', 'A reading leaves its approved range while the equipment runs.'],
  TREND: ['Trend', 'A reading drifts faster than an approved rate.'],
  MULTI_PARAMETER: ['Combined readings', 'Several readings together point to a problem.'],
  CONDITION_BASED: ['Condition', 'The equipment is in a state it should not be in.'],
  EVENT_BASED: ['Event', 'An alarm or event is reported by the equipment or BMS.'],
  TIME_BASED: ['Time', 'Maintenance is due after a set time.'],
  RUNTIME_BASED: ['Run hours', 'Maintenance is due after a number of running hours.'],
  CYCLE_BASED: ['Start/stop cycles', 'Maintenance is due after a number of starts.'],
};
const EQUIPMENT: Record<string, string> = { AHU: 'AHU', CHWP: 'Chilled-water pump', CHW_PUMP: 'Chilled-water pump' };
const equipmentOf = (key: string) => EQUIPMENT[key.split('.')[0]!] ?? key.split('.')[0]!;

export default async function RulesPage() {
  const session = await requireSession();
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const rules = await api<RuleRow[]>('/api/monitoring/v1/rules');
  const who = (id: string | null) => (!id ? 'the platform' : id === session.userId ? 'you' : `user ${id.slice(0, 8)}`);

  const tenant = rules.ok ? rules.data.filter((r) => r.scope === 'TENANT') : [];
  const adopted = new Set(tenant.map((r) => r.ruleKey));
  const live = tenant.filter((r) => r.versions.some((v) => v.status === 'APPROVED'));
  const waiting = tenant.filter((r) => r.versions.some((v) => v.status === 'IN_REVIEW'));
  const stopped = tenant.filter((r) => !live.includes(r) && !waiting.includes(r));
  const examples = rules.ok ? rules.data.filter((r) => r.scope === 'PLATFORM' && !adopted.has(r.ruleKey)) : [];

  const Row = ({ r, children }: { r: RuleRow; children?: ReactNode }) => {
    const [type, help] = TYPES[r.ruleType] ?? [r.ruleType, ''];
    const approved = r.versions.find((v) => v.status === 'APPROVED');
    const latest = r.versions[0];
    const testable = approved ?? r.versions.find((v) => v.status === 'IN_REVIEW') ?? latest;
    return (
      <li className="rounded-xl border border-line p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{r.name}</span>
          <Chip tone="brand">{type}</Chip>
          <Chip>{equipmentOf(r.ruleKey)}</Chip>
        </div>
        {help && <p className="mt-1 text-sm text-soft">Watches for: {help.charAt(0).toLowerCase() + help.slice(1)}</p>}
        {children}
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
          {approved && <span>Live version {approved.version}{approved.effectiveFrom ? ` since ${fmtDate(approved.effectiveFrom)}` : ''}</span>}
          {engineer && testable && <Link href={`/rules/test?version=${testable.id}`} className="inline-flex items-center gap-1 text-brand hover:underline"><FlaskConical aria-hidden className="h-3.5 w-3.5" />Try it on past readings</Link>}
          {r.versions.length > 1 && (
            <details>
              <summary className="cursor-pointer text-brand">History ({r.versions.length} versions)</summary>
              <ul className="mt-1 space-y-0.5">{r.versions.map((v) => <li key={v.id}>Version {v.version} <Badge status={v.status} /> {v.createdAt && `· ${fmtDate(v.createdAt)}`}{v.changeNote ? ` · ${v.changeNote}` : ''}</li>)}</ul>
            </details>
          )}
          <details>
            <summary className="cursor-pointer">Technical name</summary>
            <span className="font-mono">{r.ruleKey} · {r.ruleType}</span>
          </details>
        </div>
      </li>
    );
  };

  const Section = ({ title, icon, hint, list, empty, children }: { title: string; icon: typeof Radio; hint: string; list: RuleRow[]; empty: string; children: (r: RuleRow) => ReactNode }) => (
    <Card title={`${title} (${list.length})`} icon={icon}>
      <p className="mb-3 text-sm text-soft">{hint}</p>
      {list.length === 0 ? <Empty>{empty}</Empty> : <ul className="space-y-3">{list.map((r) => <Row key={r.id} r={r}>{children(r)}</Row>)}</ul>}
    </Card>
  );

  return (
    <>
      <PageHeader
        hideTitle
        title="Rules"
        subtitle="Rules watch your equipment's readings and raise an anomaly when something looks wrong, or when maintenance is due. They use each asset's approved limits and settings, never their own numbers."
      />
      {!rules.ok ? <ApiError result={rules} what="rules" /> : (
        <div className="space-y-6">
          <Card title="How It Works" icon={Target}>
            <ol className="grid gap-5 lg:grid-cols-3">
              <Step n={1} title="Pick an example rule">The platform offers example rules. An HVAC engineer chooses one to use and sends it for approval.</Step>
              <Step n={2} title="A second engineer approves it">Until then it only runs quietly in simulation: you can try it on past readings, but it raises nothing.</Step>
              <Step n={3} title="It goes live">The approved rule watches live readings and raises anomalies for your team to look at.</Step>
            </ol>
            <Guarantees items={[
              'Example rules never raise anomalies on their own.',
              'Nobody approves a rule they sent for approval.',
              'Any rule can be tried on past readings before it goes live.',
              'Every change to a live rule is a new version that needs approval.',
            ]} />
          </Card>

          {waiting.length > 0 && (
            <Section title="Waiting for Approval" icon={Hourglass} hint="These run in simulation until another HVAC engineer approves them." list={waiting} empty="">
              {(r) => engineer && r.versions.filter((v) => v.status === 'IN_REVIEW').map((v) => (
                <div key={v.id} className="mt-3 rounded-lg border border-warn/30 bg-warn/5 p-3 text-sm">
                  <p>Version {v.version} sent by {who(v.createdBy)}.</p>
                  {v.createdBy === session.userId ? <p className="mt-1 text-xs text-muted">You sent this, so another HVAC engineer approves it.</p> : (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <ActionForm action={decideRule.bind(null, v.id, 'APPROVED')} submitLabel="Approve and go live" submitClassName={smallButtonCls} />
                      <ActionForm action={decideRule.bind(null, v.id, 'REJECTED')} submitLabel="Reject" submitClassName={smallGhostCls} />
                    </div>
                  )}
                </div>
              ))}
            </Section>
          )}

          <Section title="Live" icon={Radio} hint="These watch live readings and can raise anomalies." list={live} empty="No rules are live yet. Pick an example below to start.">
            {() => null}
          </Section>

          {stopped.length > 0 && (
            <Section title="Not in Use" icon={Hourglass} hint="Adopted, but no version is approved: every proposal was rejected or withdrawn." list={stopped} empty="">
              {() => null}
            </Section>
          )}

          <Section title="Examples You Can Use" icon={Lightbulb} hint="Illustrative rules from the platform, not approved engineering content. Using one copies it into your organisation for approval." list={examples} empty="You are already using every example rule.">
            {(r) => engineer && <div className="mt-3"><ActionForm action={adopt.bind(null, r.ruleKey)} submitLabel="Use this rule" submitClassName={smallButtonCls} /></div>}
          </Section>
        </div>
      )}
    </>
  );
}
