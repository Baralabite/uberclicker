# Clikka API and MCP

Use a script or an MCP client to check one Cloud Channel and send Previous or Next to its armed listeners. Both interfaces use the same key. Each request targets the channel bound to that key. A key cannot change account settings, arm listeners or read the activity log.

## Connect a channel

1. Sign in to **Cloud** in Clikka Companion and create or choose an active channel. Configure its output mappings.
2. Open **Integrations**, select that channel and choose **Create key**. Copy the secret before leaving the tab. Store it in your client's secret manager or a private environment variable such as `CLIKKA_KEY`.
3. Enable output when ready to receive cues. Check the listener count before sending. Zero means no listener is armed.
4. Review the result in **Integrations → API / MCP log**.

One key can be active per channel. Anyone with the key can trigger live cues. Keep it out of URLs, chat prompts, source control and shared settings. Clikka stores a digest and shows the secret once. To replace a lost or exposed key, revoke it, create a new one and update each client. Signing out of Companion leaves the key active. A suspended channel stops accepting requests until its allowance returns. Revoking the channel invalidates access.

## REST API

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

## Model Context Protocol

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

## Delivery and troubleshooting

The relay sends each request once, with a 750 ms lifetime starting at the Worker. It never queues a cue for later. The first listener acknowledgement supplies the result. Other listeners may have different outcomes.

| Cue result | REST HTTP | Meaning |
| --- | --- | --- |
| `submitted` | 200 | One listener accepted the cue. Verify actual slide movement separately. |
| `rejected` | 409 | No listener accepted dispatch, the cue expired before dispatch or a listener declined it. |
| `unknown` | 202 | The relay could not confirm delivery. |

**Do not automatically retry a cue.** Every new request can move the presentation again. Check the presentation after a timeout, disconnection or error.

Both services share a rate limit of 120 requests per minute per key. Check the JSON and arguments for 400, key for 401, channel allowance for 402, origin for 403, body size for 413 (16 KiB maximum), content type for 415 and request rate for 429. Use server-side clients or a local script. Cross-origin browser access is restricted.

The log retains the last 100 authenticated requests per account across all channels. Filter by API or MCP and choose **Refresh** for an immediate update. It updates every 15 seconds while visible. Entries include local time, source, channel, operation, HTTP status and outcome. Secrets, payloads and raw client errors are excluded.

## Release and local checks

Apply D1 migrations through `0010_integrations.sql` before deploying the Worker with the `INTEGRATION_LIMIT` binding. Build Companion with the matching account request allowlist and UI. The public browser build shows setup guidance and directs key management to Companion. Native phone remotes keep their Cue-only layout.

From `cloud/`, run `npm ci`, `npm run check` and `npm test`. The relay suite starts a local Worker with a temporary database, connects the MCP SDK client and checks dispatch through WebSocket listeners without driving a presentation.
