import { hash, json } from "./accounts";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import type { Env } from "./index";
import { senderRegion, reportActivity } from "./activity";

const cue = z.strictObject({ button: z.enum(["previous", "next"]) });
type Channel = { id: string; name: string; user_id: string; pro_until: number; keyId: string };
type Activity = { operation: string; outcome: string };
const maxBody = 16384;

async function readBody(request: Request) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return json({ error: "Use application/json" }, 415);
  }
  const decoder = new TextDecoder();
  let bytes = 0, text = "";
  if (request.body) {
    for await (const chunk of request.body) {
      bytes += chunk.byteLength;
      if (bytes > maxBody) return json({ error: "Request too large" }, 413);
      text += decoder.decode(chunk, { stream: true });
    }
  }
  try { return JSON.parse(text + decoder.decode()) as unknown; }
  catch { return json({ error: "Invalid JSON" }, 400); }
}

export async function integrationRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const started = Date.now();
  const url = new URL(request.url), origin = request.headers.get("Origin");
  if (origin !== null && origin !== env.APP_ORIGIN && origin !== url.origin) return json({ error: "Invalid origin" }, 403);
  const match = /^Bearer (clikka_[a-f0-9]{64})$/i.exec(request.headers.get("Authorization") ?? "");
  const unauthorized = () => {
    const response = json({ error: "A valid channel integration key is required" }, 401);
    response.headers.set("WWW-Authenticate", "Bearer");
    return response;
  };
  if (!match) return unauthorized();
  const channel = await env.DB.prepare(`SELECT a.id, a.name, a.user_id, a.pro_until, k.id AS keyId
    FROM integration_keys k JOIN channel_access a ON a.id = k.room_id WHERE k.digest = ?`)
    .bind(await hash(match[1])).first<Channel>();
  if (!channel) return unauthorized();

  const { id, name, keyId, pro_until } = channel;
  const source = url.pathname === "/mcp" ? "MCP" : "API";
  const activity: Activity = { operation: source === "MCP" ? "Request" : url.pathname, outcome: "" };
  const room = env.ROOMS.get(env.ROOMS.idFromName(channel.id));
  async function status() {
    activity.operation = "Channel status";
    const receivers = await room.listenerCount().catch(() => { throw Error("Channel status is unavailable."); });
    return { id, name, receivers };
  }
  async function send({ button }: z.infer<typeof cue>) {
    activity.operation = button === "next" ? "Next" : "Previous";
    activity.outcome = await room.integrationCue(button, keyId, source, started).catch(() => "unknown");
    return { button, status: activity.outcome };
  }

  async function handle() {
    if (!(await env.INTEGRATION_LIMIT.limit({ key: keyId })).success) return json({ error: "Too many requests" }, 429);
    if (pro_until <= Date.now()) return json({ error: "Channel outside account allowance" }, 402);
    const method = url.pathname === "/v1/channel" ? "GET" : "POST";
    if (request.method !== method) {
      if (source === "MCP" && request.method === "GET") {
        activity.operation = "Stream probe";
        activity.outcome = "unsupported";
      }
      const response = json({ error: "Method not allowed" }, 405);
      response.headers.set("Allow", method);
      return response;
    }
    if (method === "GET") return json(await status());
    const body = await readBody(request);
    if (body instanceof Response) return body;
    if (source === "MCP") return mcp(request, body, activity, status, send);
    const input = cue.safeParse(body);
    if (!input.success) return json({ error: "Pass only button, either previous or next" }, 400);
    const result = await send(input.data);
    return json(result, result.status === "submitted" ? 200 : result.status === "unknown" ? 202 : 409);
  }

  const response = await handle().catch(() => json({ error: "Request failed. Check output before trying again." }, 503));
  if (activity.outcome === "submitted") {
    reportActivity(ctx, env, senderRegion(request), channel.user_id);
  }
  response.headers.set("Cache-Control", "no-store");
  // Never log headers, request bodies, client-supplied method names or error text.
  await env.DB.prepare(`INSERT INTO integration_log(user_id, room_id, at, source, operation, status, outcome)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(channel.user_id, channel.id, started, source, activity.operation,
    response.status, activity.outcome || (response.ok ? "ok" : "error")).run()
    .catch(() => console.error("Could not record integration activity"));
  return response;
}

async function mcp(request: Request, body: unknown, activity: Activity,
  status: () => Promise<object>, send: (input: z.infer<typeof cue>) => Promise<{ status: string }>) {
  // One message per request prevents batching live cues under one rate-limit check.
  if (Array.isArray(body)) return json({ error: "Send one JSON-RPC message per request" }, 400);
  const method = (body as { method?: unknown } | null)?.method;
  if (typeof method === "string" && ["initialize", "notifications/initialized", "ping", "tools/list", "tools/call"].includes(method)) {
    activity.operation = method;
  }
  const server = new McpServer({ name: "clikka", version: "1.0.0" });
  const content = (data: object) => [{ type: "text" as const, text: JSON.stringify(data) }];
  server.registerTool("channel_status", {
    description: "Get the Clikka channel name, ID and number of armed listeners.",
    inputSchema: z.strictObject({}), annotations: { readOnlyHint: true },
  }, async () => ({ content: content(await status()) }));
  server.registerTool("send_cue", {
    description: "Send one live previous or next cue to every armed listener. Confirm before sending. Never retry automatically.",
    inputSchema: cue, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  }, async input => {
    const result = await send(input);
    return { content: content(result), isError: result.status !== "submitted" };
  });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    const response = await transport.handleRequest(request, { parsedBody: body });
    if (response.status === 200) {
      const rpc = await response.clone().json() as { error?: unknown; result?: { isError?: boolean } };
      if (rpc.error || rpc.result?.isError) activity.outcome ||= "error";
    }
    return response;
  } finally { await server.close(); }
}
