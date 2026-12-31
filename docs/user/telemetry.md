# Privacy and telemetry

Kinako sends no telemetry by default. It has no ingest service of its own, so each computer stays at Off, and Settings shows its level as locked by `T3CODE_TELEMETRY_HOST`, until whoever runs it sets that variable to an ingest service that accepts T3 Code's usage events. After that, choose a level in **Settings → General → Privacy & telemetry** on web or desktop. Usage events exclude prompts, replies, file contents and repository names.

- **Off** (default) stops usage events, automatic error reports, connection diagnostics and agent feedback delivery. Queued events are dropped. In-flight requests can finish. Provider requests, update checks, local logs and your own exports have separate controls.
- **Minimal** sends individual events with device and app details, provider, catalog model, permissions, tool names, outcomes, timings and token counts. Vendor lists can include early-access models. Custom names become labels.
- **Full** adds filtered custom model names, sign-in type, enabled providers, changed setting names, tool counts, performance and automatic error reports. **Assume a custom name can identify your company or deployment.**

## Check other devices

Settings lists computers that differ from this device. Changes apply to connected, writable, unlocked hosts. Check which hosts accepted the change. Applying Full can immediately raise connected hosts on Minimal. Raising a host from Off needs confirmation. Reconnecting can lower a host's level if your choice is newer, never raise it.

Check offline or read-only hosts directly. Hosts that predate the three levels ignore your saved choice. To opt out, set `T3CODE_TELEMETRY_ENABLED=false` on those hosts.

## Environment variables and managed policies

To opt in, set `T3CODE_TELEMETRY_HOST` to your ingest service before starting a server, for example `https://ingest.example.com`. Events go to its `/v2/events`. To keep a host off even then, set `T3CODE_TELEMETRY_ENABLED=false`.

For a service put these variables in [`service.env`](./background-service.md#configure-the-service-environment) and run `kinako service restart`. For desktop set them in your login shell or PowerShell profile and restart. For WSL set them in Windows user environment variables. Then check the level in Settings.

Precedence, highest first:

1. [Managed policy](./managed-policy.md#other-capabilities) disabling telemetry
2. `DO_NOT_TRACK=1`
3. `T3CODE_TELEMETRY_ENABLED=false`
4. `T3CODE_TELEMETRY_HOST` not set (Off)
5. `T3CODE_TELEMETRY_TIER` (`off`, `minimal` or `full`, invalid values mean Off)
6. `T3CODE_TELEMETRY_ENABLED=true` (can override saved Off)
7. CI detection (Off), then saved choice

## Separate diagnostics

Kinako has no T3 Connect relay, so these have no destination by default.

- Mobile crash reports and connection traces are sent only by a build configured with a relay. **Copy crash report** in **Settings → About → Diagnostics** copies a report kept on the phone. It can include messages, stack traces and IDs, so review it before sharing.
- Relay connection traces include timings, request paths, thread and environment IDs, session ID, version and error types. They are sent only at Minimal or Full, and only when the build or the server's environment sets `T3CODE_RELAY_CLIENT_OTLP_TRACES_URL`, `T3CODE_RELAY_CLIENT_OTLP_TRACES_DATASET` and `T3CODE_RELAY_CLIENT_OTLP_TRACES_TOKEN`. `T3CODE_OTEL_SDK_DISABLED` or `OTEL_SDK_DISABLED` also stops them.

## Your data

Usage events and agent feedback go only to `T3CODE_TELEMETRY_HOST`. Whoever runs that service decides what it keeps and for how long, so ask them for a copy of your data or to delete it. Turning telemetry off leaves previous data in place.

Hashed IDs link installations and devices over time. The `anonymous-id` file in each computer's state directory (`~/.kinako/userdata/anonymous-id` by default) identifies its usage events. Agent feedback reports do not carry it.

## Agent feedback

Reports go to the same ingest service as usage events. In **Settings → Maintenance → Agent feedback**, choose **Off**, **When I ask** (default) or **Automatic**. Review redactions before approving. **Include the conversation** adds up to 16 KB of text. Automatic reports omit conversation and free-form text but can include tool names, error codes, provider and model. Reports stay local when telemetry is Off. Inspect them with `kinako feedback list`.

## Export diagnostics to your own OpenTelemetry receiver

This sends traces, metrics, and logs to a receiver that you run. It is separate from Kinako telemetry, and Off does not stop it.

Open **Settings → Maintenance → Diagnostics** (per environment), enter OTLP HTTP endpoints (for example `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to check the connection.

`T3CODE_OTLP_*_URL` and the standard `OTEL_EXPORTER_OTLP_*` variables override saved settings. For auth and protobuf, use `T3CODE_OTLP_HEADERS` / `T3CODE_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents.

Saved endpoints are sent without headers. For a receiver that needs auth headers, set its endpoint with `T3CODE_OTLP_*_URL` plus `T3CODE_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`.
