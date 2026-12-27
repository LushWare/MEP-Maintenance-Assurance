# 02. MVP equipment scope

**Status:** Schema-design completed (templates). Awaiting engineering input (all values).

## 1. Equipment in scope

| Equipment | Template | Why it is first |
|---|---|---|
| Air handling unit, chilled-water coil, draw-through, single supply fan | `AHU.CHW.DRAW_THROUGH.SINGLE_FAN` v0.1.0 ([file](../../content/equipment-templates/ahu-chw-draw-through.template.json)) | Most common commercial HVAC asset; filter and fan maintenance have clear measurable outcomes (pressure drop, current, vibration); most of the data is already available from BMS and VFD. |
| Chilled-water pump, end-suction, frame-mounted | `CHW_PUMP.END_SUCTION.FRAME_MOUNTED` v0.1.0 ([file](../../content/equipment-templates/chw-pump-end-suction.template.json)) | Critical to cooling availability; bearing and performance condition are measurable with vibration, pressure, current and speed. |

Out of scope for the MVP: chillers, cooling towers, FCUs, VAV boxes, split/VRF systems, boilers, multi-fan arrays. The template model supports them (configuration options, conditional components), but each needs its own engineering-reviewed template.

## 2. Configuration variants supported

| Template | Option | Values | Effect |
|---|---|---|---|
| AHU | `fan_drive` | BELT / DIRECT | Belt: fan bearings and belt drive components, fan-bearing vibration mandatory. Direct: motor vibration mandatory. |
| AHU | `fan_speed_control` | VFD / EC / FIXED | VFD: output frequency mandatory, filter-DP rules apply. FIXED/EC: filter rules not applicable until an operating-point reference is configured. |
| AHU | `heating` | NONE / HOT_WATER / ELECTRIC | Adds a heating coil component. |
| AHU | `airflow_measurement` | NONE / FAN_INLET_RING / AIRFLOW_STATION / EC_FAN_REPORTED | Airflow slot is FUTURE unless already provided by the unit. |
| Pump | `speed_control` | VFD / FIXED | VFD: output frequency mandatory; DP window rule applies. |
| Pump | `bearing_lubrication` | GREASE / OIL / SEALED_FOR_LIFE | Selects relubrication steps. |
| Pump | `suction_fitting` | STRAINER / SUCTION_DIFFUSER / NONE | Adds strainer component and inspection step. |
| Pump | `flow_measurement` | NONE / BMS_FLOW_METER / CLAMP_ON_ULTRASONIC | Flow is OPTIONAL; a portable reading supports the performance inspection. |

## 3. Components

- **AHU (16):** casing, mixing section, OA/RA dampers, pre-filter, final filter, CHW cooling coil, CHW valve, condensate drain pan, heating coil (conditional), supply fan, fan bearings (belt), belt drive (belt), supply fan motor, VFD (conditional), controller.
- **Pump (17):** casing, impeller, mechanical seal, bearing frame, inboard/outboard pump bearings, coupling, coupling guard, motor, motor DE/NDE bearings, VFD (conditional), baseplate, suction valve, strainer (conditional), discharge check valve, discharge valve.

## 4. Maintenance and inspection activities in scope

| Requirement | Procedure | Triggers |
|---|---|---|
| `AHU.REQ.FILTER_INSPECT_REPLACE` | `AHU.PROC.FILTER_INSPECT_REPLACE` | Condition (final/pre-filter DP rules), time (approved interval), manual |
| `AHU.REQ.FAN_MOTOR_INSPECT` | `AHU.PROC.FAN_MOTOR_INSPECT` | Runtime, time, condition (current out of range, commanded-not-proven), manual |
| `CHWP.REQ.PUMP_BEARING_INSPECT` | `CHWP.PROC.PUMP_BEARING_INSPECT` | Condition (vibration high, rising trend), runtime, manual |
| `CHWP.REQ.PERFORMANCE_INSPECT` | `CHWP.PROC.PERFORMANCE_INSPECT` | Condition (DP outside approved window, suction pressure low), time, manual |

## 5. What is explicitly NOT decided by this scope

Every operating limit, interval, tolerance, OEM value and acceptance threshold is **unconfigured** in the templates. The templates name the *field* (for example `final_filter_recommended_final_dp`) and require it to be filled from the OEM document for the specific unit and approved by an HVAC engineer before any rule or procedure depending on it can run (see 05 and 08). The content files are marked `"illustrative": true` and `"status": "DRAFT"`, and the content tests fail if any of them is marked APPROVED.

## 6. Engineering input required to leave DRAFT

1. Review of both templates by an HVAC engineer (component lists, parameter set, sensor slot classification).
2. Pilot site units: make, model, configuration options, OEM manuals and filter/pump datasheets.
3. Site maintenance standard (or contract) to set intervals.
4. Vibration evaluation basis for the pilot (for example ISO 10816-7 / ISO 20816 parts as applicable, current editions to be confirmed by the engineer) and the machine classes of the pilot pumps and fans.
