import { ActionForm } from './action-form';
import { Badge, Chip, Empty, inputCls, smallGhostCls } from './ui';
import { addScheduleException, createSchedule } from '@/app/(app)/facilities/context-actions';

export interface ScheduleRow {
  id: string; name: string; scheduleKind: string; timezone: string; status: string; effectiveFrom: string | null; effectiveTo: string | null;
  rules: { daysOfWeek: number[]; startTime: string; endTime: string; occupancyState: string }[];
  exceptions: { date: string; endDate: string | null; kind: string | null; occupancyState: string }[];
}

const DAYS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const nice = (s: string) => s.replaceAll('_', ' ').toLowerCase();

export function ScheduleList({ schedules, back, canEdit }: { schedules: ScheduleRow[]; back: string; canEdit: boolean }) {
  if (!schedules.length) return <Empty>No schedule here.</Empty>;
  return (
    <ul className="divide-y divide-line text-sm">
      {schedules.map((s) => (
        <li key={s.id} className="py-2">
          <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{s.name}</span><Chip>{nice(s.scheduleKind)}</Chip>{s.status !== 'ACTIVE' && <Badge status="NOT_EVALUABLE" label="inactive" />}<span className="text-xs text-muted">{s.timezone}{s.effectiveFrom ? ` · ${s.effectiveFrom.slice(0, 10)} – ${s.effectiveTo?.slice(0, 10) ?? '…'}` : ''}</span></div>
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

export function ScheduleForm({ owner, back }: { owner: { kind: 'facilityId' | 'buildingId' | 'areaId' | 'assetId'; id: string }; back: string }) {
  return (
    <ActionForm action={createSchedule.bind(null, owner, back)} submitLabel="Create schedule" className="space-y-2" submitClassName={smallGhostCls}>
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

