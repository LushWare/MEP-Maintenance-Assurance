# 20. IoT foundation: MQTT uplink (Phase 2, Milestone 1)

**Status:** Implemented and verified locally (2026-12-28): broker, secure connectivity, topic scheme, message contracts, ingestion, gateway accounts, database tables, gateway simulator, technical status screen and logs. Not deployed to any shared environment. No real gateway hardware has been connected. The decisions are ADR-025, ADR-026 and ADR-027 in [17-technical-decisions.md](17-technical-decisions.md).

This milestone adds an MQTT uplink next to the existing HTTPS uplink (ADR-005). Both paths authenticate a gateway with the same credential, validate the same `hvactor.telemetry.batch/v1` contract and store through the same ingestion code, so quality assessment, idempotency, mapping and the `TelemetryReceived` event behave the same whichever transport a gateway uses.

```
gateway-simulator ──TLS 1.2+, :8883──> Mosquitto 2.1.4 ──> telemetry-service (MqttIngestionService)
  (one broker account per gateway)     dynamic-security       │ validate → authenticate → ingestBatch()
        ▲                              ACLs per gateway        ▼
        └──────── application ack (…/ack) ◄─────────── Postgres: telemetry_ingest_batches (transport MQTT),
                                                           telemetry, telemetry_message_rejections, outbox
```

## 1. Broker

| Item | Setting |
|---|---|
| Image | `eclipse-mosquitto:2.1.4-alpine` (service `mqtt` in `docker-compose.yml`) |
| Listener | 8883 only, TLS (`tls_version tlsv1.2` = 1.2 or newer; 1.3 negotiated in tests). No plaintext listener. Bound to 127.0.0.1 locally. |
| Authentication | `allow_anonymous false`; dynamic-security plugin (accounts and roles in `/mosquitto/data/dynamic-security.json`, passwords PBKDF2-SHA512) |
| Persistence | on, autosave every 60 s (sessions and queued QoS 1 messages survive a broker restart) |
| Limits | `max_packet_size` 5 MiB, `max_queued_messages` 10 000 per session, `max_inflight_messages` 20, `max_keepalive` 300 s |
| Config | `infra/mqtt/mosquitto.conf`; certificates and data under `.data/mqtt/` (git-ignored) |

`pnpm mqtt:setup` prepares a local broker and is safe to run again:

1. Generates a local EC P-256 CA and a server certificate (SAN `localhost`, `mqtt`, `127.0.0.1`) into `.data/mqtt/certs` if missing.
2. Appends missing MQTT keys to `.env` with generated passwords. Existing keys are never overwritten.
3. Starts (or recreates, if the certificates changed) the `mqtt` container.
4. Signs in as the bootstrap `admin` account and removes the plugin's default `client` role, which grants `#`.
5. Creates the roles `hvactor-ingest` and `hvactor-provisioner`, and the service accounts `svc-telemetry-ingest` and `svc-telemetry-provisioner`.

In production the CA, server certificate and passwords come from the deployment's secret store; the local CA is for development only.

## 2. Security

| Control | How |
|---|---|
| Transport | TLS only; clients verify the broker against the deployment CA (`MQTT_CA_FILE`). telemetry-service refuses an `mqtt://` URL unless `MQTT_ALLOW_INSECURE=true`, and refuses that in production. |
| Gateway identity | One broker account per gateway. Username = client id = gateway serial, so a credential cannot be used under another client id. The password is the gateway's existing credential (only its SHA-256 is in the database; the broker holds its own PBKDF2 hash). |
| Gateway ACL | Role `hvactor-gw-<serial>`: publish `…/<serial>/telemetry` and `…/<serial>/status`; subscribe `…/<serial>/ack` and `…/<serial>/config`. Everything else is denied by default, including the gateway's own ack topic, other gateways' and tenants' topics, wildcards and `$CONTROL`. |
| Service accounts | `svc-telemetry-ingest`: subscribe to all telemetry and status topics, publish acks. `svc-telemetry-provisioner`: only the dynamic-security control topic. |
| Defence in depth | Ingestion checks again what the broker already enforces: the topic names a known gateway of that company, the payload's `gatewayId` matches the topic, the gateway is not retired and its MQTT account is ACTIVE. |
| Lifecycle | Enable MQTT: issues a new credential (shown once), creates the broker account and role. Rotate credential: broker updated first; if that fails the rotation is refused (503). Disable MQTT: account disabled in the database first, then on the broker, which disconnects the gateway at once. |

Known risk: the dynamic-security plugin cannot limit which roles the provisioning account assigns, so whoever holds its password can administer every broker account. It is held only by telemetry-service (ADR-026).

## 3. Topics

```
hvactor/v1/{companyId}/{gatewaySerial}/{channel}
```

| Channel | Direction | QoS | Retained | Contract |
|---|---|---|---|---|
| `telemetry` | gateway → platform | 1 | no | `hvactor.telemetry.batch/v1` (unchanged from Phase 1) |
| `status` | gateway → platform | 1 | yes; also the gateway's will | `hvactor.gateway.status/v1` |
| `ack` | platform → gateway | 1 | no | `hvactor.telemetry.ack/v1` |
| `config` | platform → gateway | — | — | reserved; nothing is published yet |

Topic segments must match `^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$`, so a company id or serial can never contain `/`, `+` or `#`. Helpers are in `packages/assurance-contracts/src/mqtt-topics.ts` (`gatewayTopic`, `parseGatewayTopic`, `INGEST_TOPIC_FILTERS`).

## 4. Message contracts

All three are JSON Schemas in `packages/assurance-contracts/schemas` with `additionalProperties: false`, validated with the same validator as Phase 1.

- **`hvactor.telemetry.batch/v1`**: unchanged. `batchId` is the idempotency key per gateway.
- **`hvactor.gateway.status/v1`**: `gatewayId`, `state` (ONLINE/OFFLINE), `reason` (CONNECTED/SHUTDOWN/CONNECTION_LOST), `at`, optional agent and firmware versions. A gateway publishes ONLINE (retained) on connect and OFFLINE/SHUTDOWN before an orderly stop, and registers OFFLINE/CONNECTION_LOST as its will.
- **`hvactor.telemetry.ack/v1`**: `batchId` (null if the payload could not be parsed), `status` ACCEPTED, PARTIALLY_ACCEPTED or REJECTED, `replay`, counts, up to 50 reading-level rejections, and for a refused message `error.code`: INVALID_TOPIC, PAYLOAD_TOO_LARGE, INVALID_JSON, SCHEMA_INVALID, GATEWAY_MISMATCH, UNKNOWN_GATEWAY, TENANT_MISMATCH, GATEWAY_RETIRED, MQTT_NOT_ENABLED or PROCESSING_FAILED.

## 5. Ingestion

`apps/telemetry-service/src/mqtt/`:

| File | Role |
|---|---|
| `mqtt.config.ts` | Reads `MQTT_*`. Without `MQTT_URL` the service runs HTTPS-only, as before. |
| `mqtt-ingestion.service.ts` | MQTT 5 client, persistent session (`clean=false`, 24 h expiry, stable client id), plain subscription to `hvactor/v1/+/+/telemetry` and `…/status`. Processes one message at a time; the PUBACK is sent only after processing (after the database commit). |
| `telemetry-message.handler.ts` | Topic → size → JSON → schema → gateway checks → `IngestService.ingestBatch(…, 'MQTT')` → ack on the gateway's ack topic. Status messages update `gateways.status` / `last_seen_at` and write a `device_status_events` row only when the state changes. |
| `broker-admin.service.ts` | Manages gateway accounts through the dynamic-security control topic. |
| `mqtt.controller.ts` | Technical status and refused-message endpoints (§8). |

Failure handling (ADR-027):

- **Database unavailable** (connection and pool errors): the message is retried with back-off up to 30 s, indefinitely, without PUBACK, so the broker keeps it.
- **Any other failure**: retried 5 times, then recorded as `PROCESSING_FAILED`, acknowledged and skipped, so one bad message cannot block the queue.
- **Message refused as a whole**: a `telemetry_message_rejections` row with the reason, the payload's SHA-256 and size (not the payload), and, on the telemetry channel, a REJECTED ack.
- **Duplicate `batchId`**: not stored again; the ack carries `replay: true`.

**Shared subscriptions are off by default.** MQTT 5 shared subscriptions (`MQTT_SHARE_GROUP`) would spread load over several ingestion replicas, but Mosquitto 2.1.4 does not queue messages for a share group while no member is connected. In a broker-restart test only 14 of 21 messages the broker had acknowledged reached the shared subscriber; a plain persistent subscriber received all 21. With the default plain subscription, no message is lost while ingestion restarts (§9).

## 6. Database (migration `20261228000000_mqtt_uplink`)

| Change | Purpose |
|---|---|
| `gateway_mqtt_accounts` | One row per gateway with a broker account: username, client id, topic root, broker role, status ACTIVE/DISABLED/FAILED, last error, last broker sync, who enabled it. CHECKs: username = client id and topic root = `hvactor/v1/<company>/<username>`; FAILED requires an error. |
| `telemetry_message_rejections` | Append-only (trigger `assurance_reject_mutation`) record of refused messages: company and gateway when known, transport, topic, reason code, message, details, batch id, payload SHA-256 (CHECK 64 hex) and size. |
| `telemetry_ingest_batches.transport` | HTTPS or MQTT; existing rows default to HTTPS. |
| Enums | `IngestTransport`, `MqttAccountStatus`, `TelemetryRejectionCode` |

Both tables are owned by telemetry-service (`packages/service-kit/src/ownership.ts`). `db/scripts/verify-migrations.mjs` now compares the migrated catalogue with one built from the Prisma schema (instead of comparing the first migration's text) and tests the new constraints.

## 7. Gateway simulator

`apps/gateway-simulator` (`@tscrm/gateway-simulator`) behaves as the real gateway agent must:

- Generates synthetic signals per point (sine, ramp, constant, toggle). These are test data, not engineering values.
- Connects over TLS with its own credential and a persistent session, publishes retained ONLINE, registers the OFFLINE will and subscribes to its ack topic.
- Buffers batches while disconnected and sends them, marked `buffered`, after reconnecting.
- Keeps every batch until the application ack arrives and resends it under the same `batchId` after a timeout (default 20 s). A broker PUBACK alone is not treated as delivery (ADR-027).

```bash
pnpm gateway:sim --profile .data/simulator/<serial>.json [--interval 5] [--samples-per-batch 1] [--duration 0] [--kill-after s]
```

`pnpm mqtt:e2e` provisions gateways and writes a profile for gateway A to `.data/simulator/<serial>.json`. `--kill-after` drops the connection without DISCONNECT, so the broker publishes the will.

## 8. Technical test interface and logs

- **Web, IoT devices** (`/devices`): per gateway, the MQTT account status, broker URL and topics, recent batches with their transport and buffered flag, and refused messages. SYSTEM_ADMIN can enable, reset or disable MQTT, and sees an "MQTT ingestion (technical)" card with the connection state and counters. The provisioning form has an "Enable MQTT" checkbox.
- **API** (through the gateway, `/api/telemetry/…`): `GET v1/telemetry/mqtt/status` (SYSTEM_ADMIN: state, subscription, last error, counters); `GET v1/telemetry/rejections?gatewayId=&limit=` (tenant-scoped); `POST v1/gateways/:id/mqtt/enable` and `…/disable`; `POST v1/gateways` accepts `mqtt: true`; gateway detail includes the account, the connection info and recent rejections.
- **Logs**: telemetry-service logs `[MqttIngest]` connection changes, refused messages with their reason, and retries. The broker logs connects, refusals and disconnects (`docker compose logs mqtt`). The simulator prints every publish, PUBACK, ack and reconnect.

## 9. Verification (2026-12-28, local)

| What | Result |
|---|---|
| Live end-to-end test `pnpm mqtt:e2e` (simulator → Mosquitto → telemetry-service → Postgres, through the API gateway with real sign-in) | **27 passed, 0 failed** |
| Contracts tests (topics, status and ack schemas) | 51 passed |
| telemetry-service tests (handler, ACLs, account commands, config, failure handling) | 31 passed |
| gateway-simulator tests | 4 passed |
| Other workspace tests (core, service-kit, assurance-service, …) | all passed; `pnpm test` exit 0 |
| Migration verifier (PGlite) | 58 passed, 0 failed; a schema field added without a migration is detected |
| `pnpm type-check`, `pnpm db:validate`, `pnpm check:ownership`, `pnpm validate:content` | pass |
| Migration applied to local Supabase (`pnpm db:migrate`) | applied |

What the end-to-end test covers:

- **Successful transmission**: gateways A and B are provisioned with MQTT and C with HTTPS only; A's points are mapped to an asset; A goes ONLINE. Valid batches are ACCEPTED, stored GOOD and mapped, with transport MQTT. A duplicate `batchId` is acknowledged as a replay and not stored twice.
- **Invalid messages**:
  - malformed JSON is refused as INVALID_JSON;
  - a contract violation is refused as SCHEMA_INVALID;
  - a payload naming gateway B on A's topic is refused as GATEWAY_MISMATCH;
  - an unknown data point gives PARTIALLY_ACCEPTED.

  Each refusal is acknowledged and recorded.
- **Unauthorised devices**:
  - refused at CONNECT: a wrong credential, an unknown username, an HTTPS-only gateway, an anonymous client, and A's credential under another client id;
  - connection fails: plaintext to the TLS port, and TLS without the deployment CA;
  - PUBACK 135 (not authorised): A publishing to B's topic, to another company's topic, to its own ack topic, and to `$CONTROL`;
  - SUBACK refused: subscribing to B's acks, to all telemetry, and to `#`.

  B received nothing. After MQTT is disabled for B, the broker disconnects B and refuses it.
- **Disconnection and reconnection**:
  - when A drops its connection, the broker publishes the will and A is recorded OFFLINE;
  - **broker outage**: the broker is stopped while A keeps sampling, then started again. All 10 batches (6 created during the outage) were ACCEPTED and none was stored twice, with 0 resends needed;
  - **ingestion restart** (separate probe): telemetry-service was restarted while A published one batch a second. All 43 batches the broker acknowledged were stored and acknowledged, with 0 resends; the longest wait for an ack was 0.1 s.
- **Existing HTTPS uplink**: a batch posted with a gateway credential is ACCEPTED (transport HTTPS), the same batch again returns `replay: true`, and a wrong credential gets 401.

## 10. Limits and open items

- Local only: no deployed broker, no production CA or secret store, and no hosting decision for the broker (it needs a long-lived TCP service, which Cloud Run does not suit).
- Gateways authenticate with a password over TLS. Per-device client certificates (mTLS) remain the target once an issuing process exists (ADR-005).
- The provisioning account can administer every broker account (§2).
- If the broker's dynamic-security file is lost, every gateway needs MQTT enabled again, which issues a new credential.
- One ingestion replica processes messages serially. Scaling out needs a share group (which then relies on gateway resends, §5) or a partitioned subscription; nothing has been load-tested.
- No per-gateway rate limit on MQTT yet; the broker's packet and queue limits apply.
- Rejection records are at-least-once: a refused message delivered twice is recorded twice.
- The `config` channel is reserved; remote configuration is not implemented.
- The simulator stands in for the gateway agent; the real agent must keep the same custody rule (hold each batch until the application ack).
