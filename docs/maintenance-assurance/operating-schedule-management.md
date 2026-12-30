# Operating schedule management

`operating_schedules` (Phase 1, extended) say when something is in use. Each schedule has exactly one owner: a facility, a building, an area or an asset. The DB checks this for new rows.

| Field | Values |
|---|---|
| `scheduleKind` | OPERATING, SHIFT, SEASONAL (needs from and to dates), MAINTENANCE_WINDOW |
| `timezone` | IANA; defaults to the facility's |
| `effectiveFrom`, `effectiveTo` | local dates, inclusive (seasonal or temporary) |
| `status` | ACTIVE or INACTIVE |
| rules | ISO weekdays 1–7, `HH:MM`–`HH:MM` local, occupancy state; a rule ending at or before its start runs past midnight |
| exceptions | date, optional end date (multi-day shutdown), kind (HOLIDAY, SHUTDOWN, SPECIAL_EVENT, EXTENDED_HOURS, OTHER), optional times, occupancy state |

## Evaluation (`schedule.ts`)

- Each schedule is evaluated in its own time zone.
- An exception on the local date wins over the rules.
- Across several schedules the most demanding state wins: OCCUPIED > SETBACK > HOLIDAY > UNOCCUPIED.
- A schedule outside its effective dates does not count.
- **No schedule in effect means occupancy unknown (null)**, and unknown is treated as in use unless the context policy says otherwise.

## Which schedule applies to an area

The area's own schedules apply; failing those, the nearest parent area's, then the building's, then the facility's. The source is shown (AREA, PARENT_AREA, BUILDING, FACILITY, NONE). Equipment schedules (owner = asset) describe when the equipment runs and are shown on its context profile. The engine never assumes that the area and equipment schedules are the same (principle 19). The equipment's actual operating state comes from condition monitoring.

API: `GET/POST /api/asset/v1/schedules`, `POST schedules/:id/exceptions`, `POST schedules/:id/status` (system admin, facility manager, maintenance supervisor).
