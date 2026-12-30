import { ArrowRight, ClipboardList, Lightbulb, Target } from 'lucide-react';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ModalForm } from '@/components/modal';
import { Guarantees, Step } from '@/components/explainer';
import { ProcedureStatus } from '@/components/procedure-view';
import { ApiError, Card, Chip, Empty, fmtDate, inputCls, PageHeader, smallButtonCls } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { adoptProcedure, createProcedure } from './actions';

export const metadata = { title: 'Procedures' };

interface Row {
  id: string; procedureKey: string; title: string; equipmentTypes: string[]; scope: 'TENANT' | 'PLATFORM'; adopted: boolean;
  published: { id: string; version: string; approvedAt: string | null } | null;
  open: { id: string; version: string; status: string } | null;
  versions: { id: string; version: string; status: string }[];
}
interface Requirement { requirementKey: string; title: string; equipmentType: string }
interface Template { equipmentType: string }

const EQUIPMENT: Record<string, string> = { AHU: 'AHU', CHW_PUMP: 'Chilled-water pump' };
const equipment = (types: string[]) => types.map((t) => EQUIPMENT[t] ?? t).join(', ');

export default async function ProceduresPage() {
  const session = await requireSession();
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const [list, requirements, templates] = await Promise.all([
    api<Row[]>('/api/assurance/v1/procedure-builder'),
    engineer ? api<Requirement[]>('/api/assurance/v1/requirements') : null,
    engineer ? api<Template[]>('/api/asset/v1/templates') : null,
  ]);
  const tenant = list.ok ? list.data.filter((r) => r.scope === 'TENANT') : [];
  const platform = list.ok ? list.data.filter((r) => r.scope === 'PLATFORM') : [];
  const types = templates?.ok ? [...new Set(templates.data.map((t) => t.equipmentType))].sort() : [];
  const reqs = requirements?.ok ? [...new Map(requirements.data.map((r) => [r.requirementKey, r])).values()] : [];

  return (
    <>
      <PageHeader
        hideTitle
        title="Procedures"
        subtitle="The step-by-step instructions technicians follow on site: safety checks, inspections, readings to take and photos to attach. Technicians only ever get approved procedures."
        action={engineer ? (
          <ModalForm wide triggerLabel="Add New Procedure" title="Add New Procedure" description="Created as a draft. You write the steps next; another HVAC engineer approves it before it is used." action={createProcedure} submitLabel="Create draft">
                <div className="grid gap-4 md:grid-cols-2">
                  <label className="block text-sm"><span className="font-medium">Name</span>
                    <input name="title" required minLength={5} placeholder="For example: AHU coil cleaning" className={`${inputCls} mt-1.5`} />
                  </label>
                  <label className="block text-sm"><span className="font-medium">For which equipment</span>
                    <select name="equipmentType" required className={`${inputCls} mt-1.5`}>{types.map((t) => <option key={t} value={t}>{EQUIPMENT[t] ?? t}</option>)}</select>
                  </label>
                </div>
                <label className="block text-sm"><span className="font-medium">What it is for</span>
                  <textarea name="objective" required minLength={10} rows={2} placeholder="For example: restore coil heat transfer and remove debris" className={`${inputCls} mt-1.5`} />
                </label>
                <fieldset>
                  <legend className="text-sm font-medium">Which maintenance requirements it meets</legend>
                  <p className="text-xs text-muted">Choose at least one. Only those for the chosen equipment will apply.</p>
                  <div className="mt-2 grid max-h-56 gap-1.5 overflow-y-auto rounded-lg border border-line p-3 md:grid-cols-2">
                    {reqs.length === 0 ? <span className="text-sm text-muted">No maintenance requirements found.</span> : reqs.map((r) => (
                      <label key={r.requirementKey} className="flex items-start gap-2 text-sm">
                        <input type="checkbox" name="requirementKeys" value={r.requirementKey} className="mt-1" />
                        <span>{r.title}<span className="block text-xs text-muted">{EQUIPMENT[r.equipmentType] ?? r.equipmentType}</span></span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <details>
                  <summary className="cursor-pointer text-xs text-brand">Procedure key (technical)</summary>
                  <input name="procedureKey" pattern="[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*" placeholder="Made from the equipment and name if left blank, e.g. AHU.PROC.COIL_CLEANING" className={`${inputCls} mt-1.5`} />
                </details>
          </ModalForm>
        ) : undefined}
      />
      {!list.ok ? <ApiError result={list} what="procedures" /> : (
        <div className="space-y-6">
          <Card title="How It Works" icon={Target}>
            <ol className="grid gap-5 lg:grid-cols-3">
              <Step n={1} title="Start from an example, or from scratch">Using an example copies it into your organisation as a draft you can change.</Step>
              <Step n={2} title="Engineers write the steps">Add safety gates, inspections and measurements, and name the documents they rest on. Preview it as a technician will see it.</Step>
              <Step n={3} title="A second engineer approves it">Approval publishes the version. New work orders use it from then on.</Step>
            </ol>
            <Guarantees items={[
              'Technicians only receive approved procedures.',
              'Nobody approves their own draft.',
              'A published version never changes: edits become a new version.',
              'Examples are illustrative, not approved engineering content.',
            ]} />
          </Card>

          <Card title={`Your Procedures (${tenant.length})`} icon={ClipboardList}>
            {tenant.length === 0 ? <Empty>None yet. Start from an example below, or write a new one.</Empty> : (
              <ul className="grid gap-3 md:grid-cols-2">
                {tenant.map((r) => {
                  const target = (r.open ?? r.published ?? r.versions[0])?.id;
                  return (
                    <li key={r.id} className="flex flex-col rounded-xl border border-line p-4">
                      <div className="flex items-start justify-between gap-2">
                        <Link href={`/procedures/${target}`} className="font-medium text-brand hover:underline">{r.title}</Link>
                        <Chip>{equipment(r.equipmentTypes)}</Chip>
                      </div>
                      <div className="mt-3 space-y-1.5 text-sm">
                        {r.published
                          ? <p className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-ok" /><span>In use: <Link href={`/procedures/${r.published.id}`} className="font-medium hover:underline">version {r.published.version}</Link>{r.published.approvedAt && <span className="text-muted">, approved {fmtDate(r.published.approvedAt)}</span>}</span></p>
                          : <p className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-warn" /><span className="text-warn">Not in use yet: no version approved</span></p>}
                        {r.open && <p className="flex flex-wrap items-center gap-2"><span className="h-2 w-2 rounded-full bg-brand" />Version {r.open.version} being worked on <ProcedureStatus status={r.open.status} /></p>}
                      </div>
                      <div className="mt-auto flex items-center justify-between pt-3 text-xs text-muted">
                        <span>{r.versions.length} version{r.versions.length === 1 ? '' : 's'}</span>
                        <Link href={`/procedures/${target}`} className="inline-flex items-center gap-1 text-brand hover:underline">{r.open ? 'Continue' : 'Open'}<ArrowRight aria-hidden className="h-3.5 w-3.5" /></Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card title={`Examples to Start From (${platform.length})`} icon={Lightbulb}>
            <p className="mb-3 text-sm text-soft">Illustrative procedures from the platform. They are not approved for use: start from one, then your engineers adapt it, cite their sources and approve it.</p>
            {platform.length === 0 ? <Empty>No examples.</Empty> : (
              <ul className="grid gap-3 md:grid-cols-2">
                {platform.map((r) => (
                  <li key={r.id} className="flex flex-col rounded-xl border border-dashed border-line-strong p-4">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium">{r.title}</span>
                      <Chip>{equipment(r.equipmentTypes)}</Chip>
                    </div>
                    <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-3">
                      {r.versions[0] ? <Link href={`/procedures/${r.versions[0].id}`} className="text-xs text-brand hover:underline">Look inside</Link> : <span />}
                      {r.adopted ? <span className="text-xs text-muted">Already in your procedures</span>
                        : engineer ? <ActionForm action={adoptProcedure.bind(null, r.procedureKey)} submitLabel="Use as a starting point" submitClassName={smallButtonCls} /> : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

        </div>
      )}
    </>
  );
}
