import { ActionForm } from './action-form';
import { Badge, Chip, Empty, inputCls, smallGhostCls } from './ui';
import { addScheduleException, createSchedule, createScheduleFor } from '@/app/(app)/facilities/context-actions';

export interface ScheduleRow {
  id: string; name: string; scheduleKind: string; facilityId?: string | null; buildingId?: string | null; timezone: string; status: string; effectiveFrom: string | null; effectiveTo: string | null;
  rules: { daysOfWeek: number[]; startTime: string; endTime: string; occupancyState: string }[];
  exceptions: { date: string; endDate: string | null; kind: string | null; occupancyState: string }[];
}

const DAYS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const nice = (s: string) => s.replaceAll('_', ' ').toLowerCase();

/** `ownerLabel` names what each schedule belongs to (e.g. "Facility" or a building code) when the list mixes owners. */
export function ScheduleList({ schedules, back, canEdit, ownerLabel }: { schedules: ScheduleRow[]; back: string; canEdit: boolean; ownerLabel?: (s: ScheduleRow) => string | null }) {
  if (!schedules.length) return <Empty>No schedule here.</Empty>;
  return (
    <ul className="divide-y divide-line text-sm">
      {schedules.map((s) => (
        <li key={s.id} className="py-2">
          <div className="flex flex-wrap items-center gap-2">{ownerLabel?.(s) && <Chip tone="brand">{ownerLabel(s)}</Chip>}<span className="font-medium">{s.name}</span><Chip>{nice(s.scheduleKind)}</Chip>{s.status !== 'ACTIVE' && <Badge status="NOT_EVALUABLE" label="inactive" />}<span className="text-xs text-muted">{s.timezone}{s.effectiveFrom ? ` · ${s.effectiveFrom.slice(0, 10)} – ${s.effectiveTo?.slice(0, 10) ?? '…'}` : ''}</span></div>
          <ul className="text-xs text-soft">{s.rules.map((r, i) => <li key={i}>{r.daysOfWeek.map((d) => DAYS[d]).join(' ')} {r.startTime}–{r.endTime}: {nice(r.occupancyState)}</li>)}</ul>
          {s.exceptions.length > 0 && <ul className="text-xs text-muted">{s.exceptions.map((e, i) => <li key={i}>{e.date.slice(0, 10)}{e.endDate ? ` – ${e.endDate.slice(0, 10)}` : ''}: {nice(e.occupancyState)}{e.kind ? ` (${nice(e.kind)})` : ''}</li>)}</ul>}
          {canEdit && (
            <details className="mt-1"><summary className="cursor-pointer text-xs text-brand">Add holiday / shutdown</summary>
              <ActionForm action={addScheduleException.bind(null, s.id, back)} submitLabel="Add" submitClassName={smallGhostCls} className="mt-2 flex flex-wrap items-end gap-2">
                <input type="date" name="date" required className={inputCls} /><input type="date" name="endDate" className={inputCls} />
                <select name="kind" className={inputCls}><option value="HOLIDAY">Holiday</option><option value="SHUTDOWN">Shutdown</option><option value="SPECIAL_EVENT">Special event</option><option value="EXTENDED_HOURS">Extended hours</option></select>
                <select name="occupancyState" className={inputCls}><option value="UNOCCUPIED">Unoccupied</option><option value="HOLIDAY">Holiday</option><option value="OCCUPIED">Occupied</option><option value="SETBACK">Setback</option></select>
              </ActionForm>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * New schedule for a fixed owner, or, with `owners`, for the owner picked in an "Applies to" list
 * (values `facilityId:<id>` / `buildingId:<id>`).
 */
export function ScheduleForm({ owner, owners, back }: { owner?: { kind: 'facilityId' | 'buildingId' | 'areaId' | 'assetId'; id: string }; owners?: { value: string; label: string }[]; back: string }) {
  const action = owners ? createScheduleFor.bind(null, back) : createSchedule.bind(null, owner!, back);
  return (
    <ActionForm action={action} submitLabel="Create schedule" className="space-y-2" submitClassName={smallGhostCls}>
      {owners && (
        <label className="block text-sm">
          <span className="mb-1.5 block font-medium text-soft">Applies to</span>
          <select name="owner" className={inputCls}>{owners.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        </label>
      )}
      <input name="name" required placeholder="Name, e.g. Office hours" className={`${inputCls} w-full`} />
      <div className="grid grid-cols-2 gap-2">
        <select name="scheduleKind" className={inputCls}><option value="OPERATING">Operating</option><option value="SHIFT">Shift</option><option value="SEASONAL">Seasonal</option><option value="MAINTENANCE_WINDOW">Maintenance window</option></select>
        <input name="days" required placeholder="Days 1-7, e.g. 1,2,3,4,5" className={inputCls} />
        <input name="startTime" required placeholder="08:00" className={inputCls} /><input name="endTime" required placeholder="18:00" className={inputCls} />
        <select name="occupancyState" className={inputCls}><option value="OCCUPIED">Occupied</option><option value="SETBACK">Setback</option></select>
        <span />
        <input type="date" name="effectiveFrom" className={inputCls} title="Seasonal: from" /><input type="date" name="effectiveTo" className={inputCls} title="Seasonal: to" />
      </div>
    </ActionForm>
  );
}

