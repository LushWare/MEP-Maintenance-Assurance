# 03. IoT hardware architecture

**Status:** Schema-design completed (data contracts, gateway protocol). Awaiting hardware (selection, procurement, installation). No hardware has been bought or installed.

> **Safety.** Every sensor, transmitter, current transducer and gateway connection described here must be specified and installed by qualified personnel under the site's permit-to-work, with the equipment isolated and locked out where required, and with appropriate electrical protection (fusing, isolation, enclosure rating, segregation of low-voltage signal wiring from mains). Nothing in this document is an instruction to connect anything to live electrical or mechanical systems. Reading data from an existing VFD or BMS over a communication port changes no control behaviour and is preferred to new hardware wherever possible. All integration with the BMS must be read-only.

## 1. Principles

1. **Use what is already there first.** Most AHU and pump values (supply/return temperature, setpoint, valve position, command, status, VFD frequency, current, power, runtime) usually exist in the BMS or the VFD. Read them before adding sensors.
2. **Add sensors only where the measurement drives a maintenance decision or verifies an outcome.** Each sensor slot in the templates states its rationale and is classified MANDATORY / OPTIONAL / FUTURE.
3. **Read-only.** The gateway never writes to BMS points or VFD registers. Write function codes and BACnet WriteProperty are disabled in the gateway configuration.
4. **Store and forward.** The gateway buffers readings locally during network outages and uploads them later, with original timestamps.
5. **One protocol to the cloud.** HTTPS batch upload (ADR-005), so the gateway needs only outbound 443, which most site IT policies already allow.

## 2. Architecture

```mermaid
flowchart LR
  subgraph Site["Facility (site network / OT segment)"]
    subgraph AHU["AHU-001"]
      DPT1["Filter DP transmitters\n(pre + final)"]
      VIB1["Vibration transmitter\n(fan bearing)"]
      VFD1["Supply fan VFD"]
    end
    subgraph PUMP["CHWP-001"]
      VIB2["Vibration + temperature transmitter\n(pump bearing)"]
      PT["Suction / discharge\npressure transmitters"]
      VFD2["Pump VFD"]
    end
    BMS["Existing BMS\n(BACnet/IP)"]
    GW["Edge gateway\n(read-only acquisition,\nstore-and-forward buffer)"]
    DPT1 -- "Modbus RTU (RS-485)" --> GW
    VIB1 -- "Modbus RTU" --> GW
    VIB2 -- "Modbus RTU" --> GW
    PT -- "4-20 mA via I/O module\nor Modbus RTU" --> GW
    VFD1 -- "Modbus TCP (read)" --> GW
    VFD2 -- "Modbus TCP (read)" --> GW
    BMS -- "BACnet/IP ReadProperty / COV" --> GW
  end
  GW -- "HTTPS 443, mTLS or device token\nhvactor.telemetry.batch/v1" --> API["/api/assurance/v1/telemetry/batches\n(Cloud Run)"]
  API --> DB[("Supabase Postgres\nassurance.telemetry (partitioned)")]
```

## 3. Field protocols

| Source | Protocol | Notes |
|---|---|---|
| New transmitters (DP, vibration, pressure) | Modbus RTU over RS-485 | Daisy-chained, terminated, shielded twisted pair; addresses recorded in `assurance.devices.address`. |
| VFDs | Modbus TCP (or the VFD's BACnet/IP card) | Read-only registers: output frequency, motor current, power, run status, fault code, runtime. Register maps come from the VFD manual of the installed model (OEM input required). |
| BMS | BACnet/IP | ReadProperty or SubscribeCOV on agreed objects. Requires a BMS integrator to expose objects and agree the polling load. |
| Analogue-only transmitters | 4–20 mA into a Modbus I/O module | Scaling (`sensor_configurations.scaling`) is versioned and approval-controlled. |

## 4. Sensors per equipment type

From the templates' `sensorSlots`. "Existing" means normally already available from BMS/VFD (to be confirmed per site).

### AHU (`AHU.CHW.DRAW_THROUGH.SINGLE_FAN`)

| Slot | Parameter | Class | Usual source | Rationale (short) |
|---|---|---|---|---|
| sat | supply air temperature | MANDATORY | Existing BMS | Primary conditioning outcome |
| sat_sp | supply air setpoint | MANDATORY | Existing BMS | Judge SAT against the active setpoint |
| rat | return air temperature | MANDATORY | Existing BMS | Load context, air-side ΔT |
| pf_dp / ff_dp | pre-/final filter DP | MANDATORY | **New** DP transmitters (or BMS if present) | Drives filter decisions and verifies them |
| fan_cmd / fan_status | command / run status | MANDATORY | Existing BMS/VFD | Operating mode; command-not-proven anomaly |
| fan_current | motor current | MANDATORY | Existing VFD | Motor condition, load, before/after |
| fan_freq | output frequency | MANDATORY (VFD) | Existing VFD | Operating-point comparability |
| fan_vib | fan-bearing vibration | MANDATORY (belt) | **New** vibration transmitter | Outcome of fan/motor work |
| motor_vib_dd | motor vibration | MANDATORY (direct) | **New** vibration transmitter | Only mechanical point on direct drive |
| chw_valve | CHW valve position | MANDATORY | Existing BMS | Separates control from capacity problems |
| rh, fan_speed, fan_power, motor_vib (belt), fan_brg_temp, oat, runtime | | OPTIONAL | BMS/VFD/handheld | Context or available at no extra cost |
| airflow | supply airflow | FUTURE | Only if built in | Retrofit needs straight runs and field calibration |

### CHW pump (`CHW_PUMP.END_SUCTION.FRAME_MOUNTED`)

| Slot | Parameter | Class | Usual source | Rationale (short) |
|---|---|---|---|---|
| vib_pump | pump-bearing vibration | MANDATORY | **New** vibration transmitter | Bearing, alignment, imbalance, cavitation |
| current | motor current | MANDATORY | Existing VFD (or CT + transducer on fixed speed) | Electrical condition, hydraulic load |
| p_suction / p_discharge | pressures | MANDATORY | **New** pressure transmitters unless existing | Differential pressure and cavitation risk |
| speed_vfd | output frequency | MANDATORY (VFD) | Existing VFD | Affinity-law comparability |
| cmd / status | command / run status | MANDATORY | Existing BMS/VFD | Operating mode, duty/standby |
| vib_motor, speed_rpm, brg_temp, chws/chwr temp, flow, runtime | | OPTIONAL | Handheld / BMS / transmitter | Context; flow retrofit deferred |

On fixed-speed pumps without a VFD, motor current needs a current transformer and transducer installed **inside an electrical enclosure**. That work is for a licensed electrician with the circuit isolated; it is listed as OPTIONAL in the pilot so it can be skipped if a qualified installer is not available.

## 5. Selection criteria (to be applied by the engineer; no product is pre-selected)

| Device | Criteria |
|---|---|
| Filter DP transmitter | Range covering the filter's OEM final pressure drop with margin; stated accuracy appropriate to the approved minimum DP reduction; Modbus RTU or 4–20 mA; zero adjustment; suitable tubing/ports for AHU sections. |
| Vibration transmitter | Velocity RMS output over a frequency band suited to the machine class and evaluation standard chosen by the engineer; mounting method (stud/adhesive pad) agreed with the OEM; optional temperature channel; Modbus RTU; enclosure rating for the plant room. |
| Pressure transmitter | Range and pressure rating above system maximum (including test pressure); media compatibility with treated chilled water; isolation valve and snubber where recommended. |
| Gateway | Industrial temperature range; RS-485 and Ethernet; local non-volatile buffer sized for the agreed outage duration; secure boot / signed updates; NTP; outbound-only HTTPS; supports read-only Modbus and BACnet clients; remote management that does not open inbound ports. |
| Current transducer (fixed-speed only) | Range for motor FLA; split-core for retrofit; installed by a licensed electrician. |

## 6. Bill of materials for the pilot (2 AHUs + 2 pumps, illustrative quantities)

Prices are **not** given: they depend on make, region, distributor and installation scope. Every line is "quote required".

| Item | Qty (indicative) | Cost category | Price |
|---|---|---|---|
| Edge gateway with RS-485, Ethernet, buffer | 1 per plant area (1–2) | Hardware | Quote required |
| Modbus I/O module (only if 4–20 mA transmitters used) | 0–2 | Hardware | Quote required |
| Filter DP transmitter | 2 per AHU (4) | Hardware | Quote required |
| Vibration (+temp) transmitter | 1 per AHU fan, 1 per pump (4) | Hardware | Quote required |
| Pressure transmitter | 2 per pump if not existing (0–4) | Hardware | Quote required |
| Current transducer (fixed-speed pumps only) | 0–2 | Hardware | Quote required |
| Cabling, enclosures, fittings, isolation valves, mounting | Per survey | Installation materials | Quote required |
| Installation, termination, commissioning | Per survey | Installation labour (qualified contractor) | Quote required |
| BMS integrator: expose BACnet objects | Per site | Integration services | Quote required |
| VFD communication cards (if not fitted) | Per survey | Hardware | Quote required |
| Cellular router (only if site IT forbids LAN uplink) | 0–1 | Hardware + connectivity | Quote required |

## 7. Gateway responsibilities and data contract

- Poll each data point at its configured interval (`data_points.sampling_interval_seconds`), timestamp at acquisition (UTC, NTP-synchronised), attach protocol status, assign a per-point monotonic `seq`.
- Mark readings `sourceQuality = BAD` on protocol exceptions or timeouts (value `null`), never substituting the last value.
- Upload batches of up to 5,000 readings as `hvactor.telemetry.batch/v1` ([schema](../../packages/assurance-contracts/schemas/telemetry-batch.schema.json), [example](../../content/examples/telemetry-batch.illustrative.json)), with `batchId` (uuid) for idempotency, clock status and gateway health.
- Retry with exponential back-off; on acceptance, discard the batch from the buffer. Duplicate uploads are acknowledged without double-storing (`telemetry_ingest_batches` unique `(gateway_id, batch_id)` and `telemetry` PK `(data_point_id, measured_at)`).
- Authentication: a per-gateway credential issued at provisioning, stored only as a SHA-256 hash (`gateways.credential_hash`), the same pattern as partner API keys. mTLS is the preferred option once the device certificate process is set up (ADR-005).

## 8. Open hardware dependencies

1. Pilot site survey: which values already exist in the BMS/VFD, network topology, IT policy.
2. Selection of transmitter and gateway models by the engineering lead, and quotes.
3. A qualified installation contractor and the site's permit-to-work process.
4. VFD register maps and BMS object lists for the pilot units.
5. Gateway agent software: specified by the batch contract here; the agent itself is Not started.
