# Examples: ILLUSTRATIVE ONLY

Every file in this folder is a made-up document that shows the *shape* of a contract.
Identifiers, readings, limits, settings, names and hashes are invented. **No number in
these files is an engineering limit, OEM value or recommendation.** Telemetry batches and
events have strict schemas with no room for an `illustrative` flag, so the
`.illustrative.json` suffix marks them instead. The assurance record carries `"illustrative": true`.

| File | Schema |
|---|---|
| `telemetry-batch.illustrative.json` | `hvactor.telemetry.batch/v1` |
| `domain-events.illustrative.json` | CloudEvents envelope + `hvactor.assurance.*.v1` data |
| `assurance-record.illustrative.json` | `hvactor.assurance.record/v1` |

`packages/assurance-contracts/test/content.test.ts` validates them on every test run.
