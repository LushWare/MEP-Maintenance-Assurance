# Maintenance Assurance Dashboard

`/assurance` (data: `GET /api/assurance/v1/outcome-assurance/dashboard?facilityId=&equipmentType=&from=&to=&minSample=`).

| Section | Content |
|---|---|
| Overview tiles | open records (awaiting work, awaiting verification), pending measurements, inconclusive, pending engineering review, ready to finalize, finalized by outcome, open/blocking exceptions, reopened |
| Needs attention | open records with blocking exceptions, INCONCLUSIVE or UNSUCCESSFUL results, or engineering review outstanding; links to the outcome page |
| Exceptions by category | open counts |
| Effectiveness | by equipment type, procedure and asset: rate bars with count/sample for successful, partial, unsuccessful, overridden, reopened and repeat work; small groups flagged |
| Measured improvement | median change per parameter with sample counts |
| Outcomes by month | final outcomes per month (table) |

Other views:

- **Record outcome** `/records/:id/outcome`: before/after visual (one row per criterion, before in orange, after in blue, the approved limit as a dashed tick, values written beside the marks, a table underneath), review and decisions.
- **Equipment** `/assets/:id/context`: affected areas, contextual priority per severity, assurance history.
- **Facility** `/facilities/:id` and **area** `/areas/:id`: profile, occupancy now, requirements, readings, schedules, serving equipment.
- **Lifecycle**: the existing lifecycle view; record events now include the outcome decisions.
- **Configuration**: `/acceptance-criteria`, `/assurance/review-policy`, `/context-policy`.

Accessibility: status always has text and an icon. Charts have value labels and a table view, the colours were checked with the colour-vision validator in both themes, and nothing is coded by colour alone.
