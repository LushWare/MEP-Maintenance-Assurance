import type { ReactNode } from 'react';
import { ModalForm } from './modal';
import { Badge, Chip, Empty, inputCls, smallGhostCls } from './ui';
import { addScheduleException, createSchedule, createScheduleFor } from '@/app/(app)/facilities/context-actions';

export interface ScheduleRow {
  id: string; name: string; scheduleKind: string; facilityId?: string | null; buildingId?: string | null; timezone: string; status: string; effectiveFrom: string | null; effectiveTo: string | null;
  rules: { daysOfWeek: number[]; startTime: string; endTime: string; occupancyState: string }[];
  exceptions: { date: string; endDate: string | null; kind: string | null; occupancyState: string }[];
}

const DAYS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const nice = (s: string) => s.replaceAll('_', ' ').toLowerCase();
const OCC: Record<string, string> = { OCCUPIED: 'in use', UNOCCUPIED: 'empty', SETBACK: 'reduced use', HOLIDAY: 'holiday' };
const occ = (s: string) => OCC[s] ?? nice(s);
/** [1,2,3,4,5] → "Mon–Fri"; anything else is listed. */
const days = (d: number[]) => { const s = [...d].sort(); const run = s.every((x, i) => i === 0 || x === s[i - 1]! + 1); return run && s.length > 2 ? `${DAYS[s[0]!]}–${DAYS[s[s.length - 1]!]}` : s.map((x) => DAYS[x]).join(', '); };

/** `ownerLabel` names what each schedule belongs to (e.g. "Facility" or a building code) when the list mixes owners. */
export function ScheduleList({ schedules, back, canEdit, ownerLabel }: { schedules: ScheduleRow[]; back: string; canEdit: boolean; ownerLabel?: (s: ScheduleRow) => string | null }) {
  if (!schedules.length) return <Empty>No working hours set yet.</Empty>;
  return (
    <ul className="divide-y divide-line text-sm">
      {schedules.map((s) => (
        <li key={s.id} className="py-2">
          <div className="flex flex-wrap items-center gap-2">{ownerLabel?.(s) && <Chip tone="brand">{ownerLabel(s)}</Chip>}<span className="font-medium">{s.name}</span><Chip>{nice(s.scheduleKind)}</Chip>{s.status !== 'ACTIVE' && <Badge status="NOT_EVALUABLE" label="inactive" />}<span className="text-xs text-muted">{s.timezone}{s.effectiveFrom ? ` · ${s.effectiveFrom.slice(0, 10)} – ${s.effectiveTo?.slice(0, 10) ?? '…'}` : ''}</span></div>
          <ul className="text-xs text-soft">{s.rules.map((r, i) => <li key={i}>{days(r.daysOfWeek)} {r.startTime}–{r.endTime}: {occ(r.occupancyState)}</li>)}</ul>
          {s.exceptions.length > 0 && <ul className="text-xs text-muted">{s.exceptions.map((e, i) => <li key={i}>{e.date.slice(0, 10)}{e.endDate ? ` – ${e.endDate.slice(0, 10)}` : ''}: {occ(e.occupancyState)}{e.kind ? ` (${nice(e.kind)})` : ''}</li>)}</ul>}
          {canEdit && (
            <div className="mt-1.5">
              <ModalForm triggerLabel="Add holiday / shutdown" triggerClassName={smallGhostCls} title={`Add Holiday or Shutdown to ${s.name}`} description="A one-off change to this schedule, such as a public holiday or a planned shutdown." action={addScheduleException.bind(null, s.id, back)} submitLabel="Add">
                <div className="grid grid-cols-2 gap-3">
                  <label className="block text-sm"><span className="font-medium">From</span><input type="date" name="date" required className={`${inputCls} mt-1.5`} /></label>
                  <label className="block text-sm"><span className="font-medium">Until (optional)</span><input type="date" name="endDate" className={`${inputCls} mt-1.5`} /></label>
                  <label className="block text-sm"><span className="font-medium">What it is</span><select name="kind" className={`${inputCls} mt-1.5`}><option value="HOLIDAY">Holiday</option><option value="SHUTDOWN">Shutdown</option><option value="SPECIAL_EVENT">Special event</option><option value="EXTENDED_HOURS">Extended hours</option></select></label>
                  <label className="block text-sm"><span className="font-medium">The area is</span><select name="occupancyState" className={`${inputCls} mt-1.5`}><option value="UNOCCUPIED">Empty</option><option value="HOLIDAY">On holiday</option><option value="OCCUPIED">In use</option><option value="SETBACK">In reduced use</option></select></label>
                </div>
              </ModalForm>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * "Add New Schedule" popup for a fixed owner, or, with `owners`, for the owner picked in an
 * "Applies to" list (values `facilityId:<id>` / `buildingId:<id>`).
 */
export function ScheduleModal({ owner, owners, back, note, triggerClassName }: { owner?: { kind: 'facilityId' | 'buildingId' | 'areaId' | 'assetId'; id: string }; owners?: { value: string; label: string }[]; back: string; note?: string; triggerClassName?: string }) {
  const action = owners ? createScheduleFor.bind(null, back) : createSchedule.bind(null, owner!, back);
  const L = ({ label, children }: { label: string; children: ReactNode }) => <label className="block text-sm"><span className="font-medium">{label}</span><div className="mt-1.5">{children}</div></label>;
  return (
    <ModalForm triggerLabel="Add New Schedule" title="Add New Schedule" description={note} action={action} submitLabel="Create schedule" triggerClassName={triggerClassName}>
      {owners && <L label="Applies to"><select name="owner" className={inputCls}>{owners.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></L>}
      <L label="Name"><input name="name" required placeholder="For example: Office hours" className={inputCls} /></L>
      <div className="grid grid-cols-2 gap-3">
        <L label="Kind"><select name="scheduleKind" className={inputCls}><option value="OPERATING">Operating</option><option value="SHIFT">Shift</option><option value="SEASONAL">Seasonal</option><option value="MAINTENANCE_WINDOW">Maintenance window</option></select></L>
        <L label="During these hours the area is"><select name="occupancyState" className={inputCls}><option value="OCCUPIED">Occupied</option><option value="SETBACK">On setback</option></select></L>
      </div>
      <fieldset>
        <legend className="text-sm font-medium">Days</legend>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {DAYS.slice(1).map((d, i) => (
            <label key={d} className="cursor-pointer">
              <input type="checkbox" name="day" value={i + 1} defaultChecked={i < 5} className="peer sr-only" />
              <span className="inline-flex h-8 w-11 items-center justify-center rounded-lg border border-line text-xs peer-checked:border-brand peer-checked:bg-brand peer-checked:text-on-brand peer-focus-visible:ring-2 peer-focus-visible:ring-brand/30">{d}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <L label="From"><input type="time" name="startTime" required defaultValue="08:00" className={inputCls} /></L>
        <L label="Until"><input type="time" name="endTime" required defaultValue="18:00" className={inputCls} /></L>
      </div>
      <details>
        <summary className="cursor-pointer text-xs text-brand">Seasonal dates (optional)</summary>
        <div className="mt-2 grid grid-cols-2 gap-3">
          <L label="Valid from"><input type="date" name="effectiveFrom" className={inputCls} /></L>
          <L label="Valid until"><input type="date" name="effectiveTo" className={inputCls} /></L>
        </div>
      </details>
    </ModalForm>
  );
}
