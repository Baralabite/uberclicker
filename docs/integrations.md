# Clikka API and MCP

Choose a target in **Clikka Companion → Integrations**. Each target has its own key, HTTP API, Streamable HTTP MCP endpoint and activity log.

| Target | API base | MCP URL | Access |
| --- | --- | --- | --- |
| Local Companion | `http://127.0.0.1:49725/v1` | `http://127.0.0.1:49725/mcp` | Control this copy of Companion, including outputs, USB devices and signed-in account actions. |
| [Cloud](#cloud) | `https://api.clikka.org/v1` | `https://api.clikka.org/mcp` | Check one channel and send cues to its armed listeners. |

Use different server names in your client if you connect both. Both targets offer a tool named `send_cue`. Check the target before approving a live cue. Keep keys out of URLs, prompts, source control and shared configuration.

## Local Companion

1. Open **Integrations → Local Companion → Enable server** on the computer running your client. Copy the local key before leaving the tab. Store it privately as `CLIKKA_LOCAL_KEY` for the shell examples.
2. Review **Output settings**. The standalone output uses Page Up and Page Down by default. It works offline without signing in. Grant OS accessibility permission if prompted for keyboard control.
3. Keep Companion running. It can stay hidden in the tray. Connect an MCP client or run the read-only HTTP requests below.
4. Check **Local API / MCP log**. Use **All**, **API** or **MCP** to filter by source. The latest 100 requests stay in memory until Companion quits. The view refreshes every five seconds and shows time, operation, HTTP status and outcome. Request bodies and keys are excluded.

**Only give local access to trusted clients.** A local key permits changes to settings, devices and the signed-in account, including channel revocation. Require approval in your client for changes and live cues. Sign-in, billing, key management and firmware installation confirmation stay in Companion.

The server is off by default. Enabling it saves a digest of the key so the listener can resume on launch. Standalone output starts paused each time. **Disable → Disable and revoke** stops the server, removes that key and pauses standalone output. Enable again to replace the key. Use the tray’s **Pause output** action or `pause_all` to stop other Companion outputs too. Signing out of Cloud leaves the local listener available.

### Local MCP setup

Use a Streamable HTTP client running on this computer. Replace the placeholder in private settings. Start with `companion_status` and no arguments.

```json
{
  "mcpServers": {
    "clikka-companion": {
      "url": "http://127.0.0.1:49725/mcp",
      "headers": { "Authorization": "Bearer YOUR_LOCAL_KEY" }
    }
  }
}
```

### Local HTTP API

Use `GET /v1/tools` for descriptions and input schemas. Each MCP tool is also available as `POST /v1/{tool_name}` with the same JSON arguments. Send `{}` for operations without arguments.

```sh
curl http://127.0.0.1:49725/v1/tools \
  -H "Authorization: Bearer $CLIKKA_LOCAL_KEY"

curl http://127.0.0.1:49725/v1/get_channel \
  -H "Authorization: Bearer $CLIKKA_LOCAL_KEY" \
  -H "Content-Type: application/json" \
  -d '{"room":"local"}'
```

Connect directly to the numeric loopback address. Browser requests with an Origin header and requests with a different Host are refused. If the listener cannot start, check whether another process is using port 49725. Check the local key for 401, arguments for 400, output or device state for 409 and body size for 413 (128 KiB maximum). MCP clients should check JSON-RPC errors and `isError` even on HTTP 200.

### Control an output

Use `"room":"local"` for standalone output. To control the listener for a Cloud Channel on this computer, substitute an ID from `list_cloud`. Enabling that listener connects to Cloud. Wait for `status.armed` before sending. Local `send_cue` runs the selected mapping on this computer only, even when given a Cloud Channel ID.

| Step | Operation | JSON arguments |
| --- | --- | --- |
| Pause before editing | `set_output` | `{"room":"local","enabled":false}` |
| Inspect mappings | `get_channel` | `{"room":"local"}` |
| Example edit | `update_channel` | `{"room":"local","settings":{"next":{"keyboard":{"enabled":true}}}}` |
| Enable the reviewed mappings | `set_output` | `{"room":"local","enabled":true}` |
| **Send one live cue** | `send_cue` | `{"room":"local","button":"next"}` |
| Inspect the outcome | `cue_log` | `{"room":"local"}` |
| Pause every output | `pause_all` | `{}` |

Settings edits merge nested fields and replace arrays in full. Read the current settings before changing them. Proclaim passwords are write-only. USB receiver assignments belong to Cloud Channels. For per-clicker ProPresenter mappings the local API and MCP share transmitter ID `636c696b6b612d6c6f63616c00000001`.

Local `send_cue` has a 750 ms dispatch deadline. A submitted cue means Companion dispatched the mapping. A rejected cue may indicate a paused output, expired request or failed mapping. An unknown result means dispatch could not be confirmed. **Never retry automatically.** Check slide movement first.

### Local operations

Open **All local operations** in Integrations for arguments or inspect the [shared tool definitions](../contracts/companion-tools.json).

| Area | Tools |
| --- | --- |
| Window and preferences | `companion_status`, `window`, `navigate`, `get_startup`, `set_startup` |
| Outputs | `get_channel`, `update_channel`, `set_output`, `send_cue`, `pause_all`, `list_applications`, `list_presentations` |
| History | `cue_log`, `export_cue_log`, `integration_log` |
| Cue remote | `get_remote`, `configure_remote`, `rename_remote`, `send_remote_cue`, `roll_pairing_code` |
| USB devices | `list_devices`, `read_device`, `apply_device`, `request_device_update`, `open_installer` |
| Signed-in Cloud account | `list_cloud`, `create_channel`, `rename_channel`, `revoke_channel`, `pair_clicker`, `route_clicker`, `pause_clicker`, `unlink_clicker`, `set_profile_name`, `sign_out` |

For **Cue**, `send_remote_cue` uses the remote's configured OSC destinations or Cloud routing. For Cloud, open the Cue tab with `navigate` and `{"page":"send"}`, then verify the connection with `get_remote`.

For **USB**, finish any device edits or installation, choose a port from `list_devices` and call `read_device`. Supply the same port, device ID and full edited configuration with its original revision to `apply_device`. Use `"secrets":{}` to preserve existing credentials. Applying changes temporarily pauses device cues. Finish firmware updates on the device or in the installer.

## Cloud

Use a script or an MCP client to check one Cloud Channel and send Previous or Next to its armed listeners. Both interfaces use the same key. Each request targets the channel bound to that key. A key cannot change account settings, arm listeners or read the activity log.

### Connect a channel

1. Sign in to **Cloud** in Clikka Companion and create or choose an active channel. Configure its output mappings.
2. Open **Integrations → Cloud**, select that channel and choose **Create key**. Copy the secret before leaving the tab. Store it in your client's secret manager or a private environment variable such as `CLIKKA_KEY`.
3. Enable output when ready to receive cues. Check the listener count before sending. Zero means no listener is armed.
4. Review the result in **Integrations → Cloud → Cloud API / MCP log**.

One key can be active per channel. Anyone with the key can trigger live cues. Keep it out of URLs, chat prompts, source control and shared settings. Clikka stores a digest and shows the secret once. To replace a lost or exposed key, revoke it, create a new one and update each client. Signing out of Companion leaves the key active. A suspended channel stops accepting requests until its allowance returns. Revoking the channel invalidates access.

### REST API

Send the key in the HTTP `Authorization` header. The status request is read-only.

```sh
curl https://api.clikka.org/v1/channel \
  -H "Authorization: Bearer $CLIKKA_KEY"
```

The JSON response contains the channel's `id`, `name` and `receivers` (number of armed listeners).

The next example **sends one live cue**. Use `previous` in place of `next` for the other button. The body accepts just this field.

```sh
curl https://api.clikka.org/v1/cues \
  -H "Authorization: Bearer $CLIKKA_KEY" \
  -H "Content-Type: application/json" \
  -d '{"button":"next"}'
```

A successful response looks like `{"button":"next","status":"submitted"}`.

### Model Context Protocol

Use a client that supports [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#streamable-http) with a custom bearer header. Set the server URL to `https://api.clikka.org/mcp`. For clients with an `mcpServers` configuration, replace `YOUR_KEY` in private settings.

```json
{
  "mcpServers": {
    "clikka": {
      "url": "https://api.clikka.org/mcp",
      "headers": { "Authorization": "Bearer YOUR_KEY" }
    }
  }
}
```

| Tool | Arguments | Effect |
| --- | --- | --- |
| `channel_status` | `{}` | Returns channel ID, name and armed listener count. |
| `send_cue` | `{"button":"previous"}` or `{"button":"next"}` | Sends a single cue to all armed listeners. |

Require confirmation for `send_cue`. Tools return JSON as text. Check `isError` and the cue status even when HTTP succeeds. The endpoint is stateless and accepts one JSON-RPC message per POST. Clients can use initialization, ping and tool discovery. The optional GET event stream returns 405, which can appear as a stream probe in the log.

### Delivery and troubleshooting

The relay sends each request once, with a 750 ms lifetime starting at the Worker. It never queues a cue for later. The first listener acknowledgement supplies the result. Other listeners may have different outcomes.

| Cue result | REST HTTP | Meaning |
| --- | --- | --- |
| `submitted` | 200 | One listener accepted the cue. Verify actual slide movement separately. |
| `rejected` | 409 | No listener accepted dispatch, the cue expired before dispatch or a listener declined it. |
| `unknown` | 202 | The relay could not confirm delivery. |

**Do not automatically retry a cue.** Every new request can move the presentation again. Check the presentation after a timeout, disconnection or error.

The two Cloud interfaces share a rate limit of 120 requests per minute per key. Check the JSON and arguments for 400, key for 401, channel allowance for 402, origin for 403, body size for 413 (16 KiB maximum), content type for 415 and request rate for 429. Use server-side clients or a local script. Cross-origin browser access is restricted.

The log retains the last 100 authenticated requests per account across all channels. Filter by API or MCP and choose **Refresh** for an immediate update. It updates every 15 seconds while visible. Entries include local time, source, channel, operation, HTTP status and outcome. Secrets, payloads and raw client errors are excluded.

## Release and local checks

Apply D1 migrations through `0010_integrations.sql` before deploying the Worker with the `INTEGRATION_LIMIT` binding. Build Companion with the matching account request allowlist and UI. The public browser build shows setup guidance and directs key management to Companion. Native phone remotes keep their Cue-only layout.

From `cloud/`, run `npm ci`, `npm run check` and `npm test`. The relay suite starts a local Worker with a temporary database, connects the MCP SDK client and checks dispatch through WebSocket listeners without driving a presentation.

From `companion/src-tauri/`, run `cargo test --locked --lib`. The local integration test starts an ephemeral loopback listener, checks discovery and authorization, dispatches OSC to a test socket, then checks pause and revocation. From `app/`, run `npm test` and `npm run build`.
