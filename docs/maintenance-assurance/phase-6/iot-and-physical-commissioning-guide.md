# IoT and physical commissioning guide

For the pilot engineering team. It describes how a sensor is brought into service in the platform. **No physical commissioning has been done**: no pilot site, sensor or gateway was available on 2026-12-30. Everything below has been exercised in software only, with test values (scenario 20), and is ready to be used on site.

## 1. Safety first

- Sensors, transmitters and gateways are installed by qualified personnel under the site's permit-to-work, with the equipment isolated as the site procedure requires.
- The platform only reads. It sends nothing to equipment, and the MVP has no control or shutdown function.
- Do not create unsafe operating conditions to prove that detection works. A condition is demonstrated with simulated readings (scenarios 6–10) or observed when it occurs naturally.
- Electrical work on VFDs, current transducers and BMS controllers follows the site's electrical rules. The platform does not replace them.

## 2. What the platform needs for each point

| Fact | Where it comes from | Entered in |
|---|---|---|
| Gateway and its credential | Provisioning, by a system administrator | IoT devices page |
| Data point: channel id, source, value type, unit, sampling, stale-after | Gateway configuration and the sensor datasheet | IoT devices page |
| Measurement range | Sensor datasheet | data point |
| Installation location, measurement type | Installation record | `POST /data-points/:id/details` |
| Device: kind, protocol, address, manufacturer, model, serial | Nameplate and installation record | `POST /devices` |
| Stated accuracy (value, basis, source) | Sensor datasheet. Never estimated | device |
| Calibration: date, due, method, result, certificate | Calibration certificate | `POST /calibrations` |
| Mapping to the asset parameter (and component) | Engineering design | IoT devices page |

If the datasheet does not state an accuracy, leave it empty. The reference check will then be MISSING, not PASS.

## 3. Commissioning a point

1. Make sure the point is reporting: the IoT devices page shows a recent reading.
2. Take a reference reading with a calibrated instrument, at the same location, while the point is reporting. Note the instrument's serial number, its calibration validity and its stated uncertainty from the certificate.
3. On the Sensor commissioning page, commission the point with the reading window (default: the point's stale-after time), the reference reading and the evidence (photo of the installation and the instrument display, or the signed sheet).
4. The platform checks:

| Check | PASS when |
|---|---|
| DEVICE_IDENTIFIED | A device with manufacturer, model and serial is attached |
| MEASUREMENT_TYPE, INSTALLATION_LOCATION | Recorded |
| MEASUREMENT_RANGE | Stated, and min < max |
| UNIT_MATCHES_PARAMETER | The point's unit is the mapped parameter's unit |
| ACCURACY_STATED | Accuracy, basis and source are recorded |
| MAPPED_TO_EQUIPMENT, GATEWAY_ASSOCIATED | Mapped; gateway known and not offline |
| COMMUNICATION_CONFIGURED | Protocol and address recorded |
| CALIBRATION_VALID | A PASS calibration that is not overdue (not applicable to BMS, VFD and derived points, whose calibration belongs to the source system) |
| COMMUNICATING, READINGS_USABLE | Readings in the window; none BAD |
| REFERENCE_CHECK | The mean of the GOOD readings in the window differs from the reference by no more than the stated sensor accuracy plus the stated instrument uncertainty. Not applicable to boolean and text points |
| VERIFICATION_EVIDENCE | At least one evidence reference |

A failed or missing check makes the record FAILED. Fix the cause and commission again; the failed record stays in the history.

5. A second person (supervisor or HVAC engineer, not the one who commissioned) reviews the checks and evidence and accepts or rejects. A FAILED record cannot be accepted. A rejection needs a comment.
6. The point is COMMISSIONED. If the device, data point, mapping or calibration changes later, the point becomes RECOMMISSIONING_REQUIRED.

The reference reading's time may be up to 5 minutes after the end of the window (device clock tolerance, DEF-006), but not before its start.

## 4. Status of a point

| Status | Meaning |
|---|---|
| NOT_COMMISSIONED | No commissioning record |
| FAILED | Newest record failed |
| AWAITING_VERIFICATION | Passed, not yet verified by a second person |
| COMMISSIONED | Passed and accepted, configuration unchanged since |
| RECOMMISSIONING_REQUIRED | Something it checked has changed |

Commissioning status does **not** change reading quality and does not stop rules (ADR-094). The pilot checklist blocks activation until every mapped point is COMMISSIONED.

## 5. Gateway communication on site

| Check | How |
|---|---|
| Gateway reaches the platform | Batches appear on the IoT devices page; integration health shows the gateway OK |
| Loss of connection | MQTT last will marks it offline, or the point goes stale after its stale-after time; an instrumentation anomaly is raised (scenario 9) |
| Buffering | The gateway re-sends buffered batches with their original times; duplicates are absorbed (scenario 18) |
| Clock | Readings more than the tolerance in the future are BAD (FUTURE_TIMESTAMP); late ones are kept and flagged LATE_ARRIVAL |

## 6. Records to keep from site

For each point: installation photo, nameplate photo, datasheet reference, calibration certificate, reference instrument certificate, commissioning record id, and the name of the person who verified it. They are evidence for the pilot report; the platform stores references to them.
