import { createCipheriv, createHmac, randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { IDataObject, IHookFunctions, IWebhookFunctions } from "n8n-workflow";
import { DocuNextTrigger } from "../nodes/DocuNext/DocuNextTrigger.node";

const node = new DocuNextTrigger();
const hooks = node.webhookMethods.default;
const endpointId = "47ac10ef-58b7-4372-a567-0e02b2c3d479";
const secret = "whsec_" + "x".repeat(43);
const api = "https://www.docunext.app/api/v1/webhooks";
const url = "https://example.org/webhook/trigger/docunext";
const accepted = { statusCode: 201, body: { id: endpointId, secret } };
const now = Math.floor(Date.now() / 1000);
const completed = {
  id: "event-1", type: "document.completed", created_at: new Date().toISOString(), test: true,
  data: { id: "document-1", status: "completed" },
};

function listener(event = completed.type, testOnly = true) {
  const state: IDataObject = {};
  const request = vi.fn().mockResolvedValue(accepted);
  const response = { status: vi.fn().mockReturnThis(), end: vi.fn() };
  const mode = vi.fn().mockReturnValue("webhook");
  const credentials = vi.fn().mockResolvedValue({ apiKey: "dn_live_example" });
  const shared = {
    getNode: () => ({ id: "node", name: "DocuNext Trigger", type: "docuNextTrigger" }),
    getWorkflow: () => ({ id: "workflow" }),
    getMode: mode,
    getNodeParameter: (name: string) => name === "testOnly" ? testOnly : event,
    getWorkflowStaticData: () => state,
    getCredentials: credentials,
    getNodeWebhookUrl: () => url,
    helpers: { httpRequestWithAuthentication: request },
  };
  const context = shared as unknown as IHookFunctions;
  const deliver = (raw: string, timestamp = now, signingKey = secret, override?: string) => {
    const signature = createHmac("sha256", signingKey).update(timestamp + "." + raw).digest("hex");
    const receiver = {
      ...shared,
      getRequestObject: () => ({ rawBody: Buffer.from(raw) }),
      getHeaderData: () => ({ "docunext-signature": override ?? "t=" + timestamp + ",v1=" + signature }),
      getResponseObject: () => response,
    } as unknown as IWebhookFunctions;
    return node.webhook.call(receiver);
  };
  return { context, request, state, deliver, response, credentials, mode };
}

describe("DocuNext Trigger", () => {
  it.each([
    ["document.completed", completed.data],
    ["document.failed", { id: "document-2", status: "failed", error: { code: "missing_field" } }],
    ["batch.completed", { id: "batch-1", status: "completed_with_errors", documents: [completed.data] }],
  ] as const)("subscribes to %s and emits the signed envelope with its event ID", async (type, data) => {
    const { context, state, request, deliver } = listener(type);
    expect(await hooks.checkExists.call(context)).toBe(false);
    await hooks.create.call(context);
    expect(request).toHaveBeenCalledWith("docuNextApi", expect.objectContaining({
      url: api, method: "POST", disableFollowRedirect: true, body: { url, events: [type], mode: "test" },
    }));
    expect(JSON.stringify(state)).not.toContain(secret);
    expect(JSON.stringify(state)).not.toContain("dn_live_");
    const payload = { ...completed, type, data };
    // Whitespace in the signed bytes must survive until after verification.
    expect(await deliver(JSON.stringify(payload, null, 2))).toEqual({ workflowData: [[{ json: payload }]] });
  });

  it("keeps an active subscription and replaces only its own stale endpoint", async () => {
    const { context, request, state } = listener();
    await hooks.create.call(context);
    const hook = { id: endpointId, url, enabled: true, mode: "test", events: [completed.type] };
    request.mockResolvedValueOnce({ statusCode: 200, body: { webhooks: [hook] } });
    expect(await hooks.checkExists.call(context)).toBe(true);
    request.mockResolvedValueOnce({ statusCode: 200, body: { webhooks: [
      { ...hook, id: "another-endpoint" }, { ...hook, events: ["document.failed"] },
    ] } }).mockResolvedValueOnce({ statusCode: 204 });
    expect(await hooks.checkExists.call(context)).toBe(false);
    expect(request).toHaveBeenLastCalledWith("docuNextApi", expect.objectContaining({
      method: "DELETE", url: api + "/" + endpointId,
    }));
    expect(state).toEqual({});
  });

  it("lets a same-name replacement register without accessing the previous node's endpoint", async () => {
    const { context, request } = listener();
    await hooks.create.call(context);
    const replacementId = "77ac10ef-58b7-4372-a567-0e02b2c3d479";
    const replacement = {
      ...context,
      getNode: () => ({ ...context.getNode(), id: "replacement" }),
      getCredentials: vi.fn().mockResolvedValue({ apiKey: "dn_live_replacement" }),
    };
    expect(await hooks.checkExists.call(replacement)).toBe(false);
    await hooks.delete.call(replacement);
    request.mockResolvedValueOnce({ statusCode: 201, body: { id: replacementId, secret } });
    await hooks.create.call(replacement);
    request.mockResolvedValueOnce({ statusCode: 204 });
    await hooks.delete.call(context);
    expect(request.mock.calls.map(([, options]) => options.method)).toEqual(["POST", "POST", "DELETE"]);
    expect(request.mock.calls[2][1].url).toBe(api + "/" + endpointId);
    request.mockResolvedValueOnce({ statusCode: 200, body: { webhooks: [
      { id: replacementId, url, enabled: true, mode: "test", events: [completed.type] },
    ] } });
    expect(await hooks.checkExists.call(replacement)).toBe(true);
  });

  it("accepts deliveries and removes subscriptions stored under the legacy mode key", async () => {
    const { context, state, deliver } = listener();
    await hooks.create.call(context);
    state.subscription = state["subscription:node"];
    delete state["subscription:node"];
    expect(await deliver(JSON.stringify(completed))).toEqual({ workflowData: [[{ json: completed }]] });
    await hooks.delete.call(context);
    expect(state).toEqual({});
  });

  it("does not use another credential to delete the stored endpoint", async () => {
    const { context, credentials, request, state } = listener();
    await hooks.create.call(context);
    credentials.mockResolvedValue({ apiKey: "dn_live_another" });
    await expect(hooks.delete.call(context)).rejects.toThrow("Cannot unlock");
    expect(request).toHaveBeenCalledTimes(1);
    expect(state["subscription:node"]).toBeDefined();
  });

  it("recreates a missing endpoint without deleting another workflow's subscription", async () => {
    const { context, request } = listener();
    await hooks.create.call(context);
    request.mockResolvedValueOnce({ statusCode: 200, body: { webhooks: [{ id: "other", url }] } });
    expect(await hooks.checkExists.call(context)).toBe(false);
    await hooks.create.call(context);
    expect(request.mock.calls.map(([, options]) => options.method)).toEqual(["POST", "GET", "POST"]);
  });

  it("keeps state on unsubscribe failure and tolerates an already removed endpoint", async () => {
    const { context, request, state } = listener();
    await hooks.create.call(context);
    request.mockResolvedValueOnce({ statusCode: 503, body: {} }).mockResolvedValueOnce({ statusCode: 404 });
    await expect(hooks.delete.call(context)).rejects.toThrow("503");
    expect(state["subscription:node"]).toBeDefined();
    expect(await hooks.delete.call(context)).toBe(true);
    expect(await hooks.delete.call(context)).toBe(true);
    expect(request).toHaveBeenCalledTimes(3);
    expect(state).toEqual({});
  });

  it("does not send a private HTTP callback or keep an unsigned subscription", async () => {
    const { context, request, state } = listener();
    await expect(hooks.create.call({ ...context, getNodeWebhookUrl: () => "http://localhost" })).rejects.toThrow("HTTPS");
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValueOnce({ statusCode: 201, body: { id: endpointId } }).mockResolvedValueOnce({ statusCode: 204 });
    await expect(hooks.create.call(context)).rejects.toThrow("signing secret");
    expect(request).toHaveBeenLastCalledWith("docuNextApi", expect.objectContaining({ method: "DELETE" }));
    expect(state).toEqual({});
  });

  it("isolates manual listeners from production and rejects requests without a subscription", async () => {
    const { context, mode, state, deliver, response } = listener();
    await hooks.create.call(context);
    mode.mockReturnValue("manual");
    expect(await deliver(JSON.stringify(completed))).toEqual({ noWebhookResponse: true });
    expect(response.status).toHaveBeenCalledWith(401);
    await hooks.create.call(context);
    expect(state["testSubscription:node"]).toBeDefined();
    await hooks.delete.call(context);
    expect(state["testSubscription:node"]).toBeUndefined();
    expect(state["subscription:node"]).toBeDefined();
  });

  it("rejects missing, forged, expired and future signatures without emitting data", async () => {
    const { context, deliver, response } = listener();
    await hooks.create.call(context);
    const body = JSON.stringify(completed);
    for (const result of [
      await deliver(body, now, secret, ""), await deliver(body, now, "other"),
      await deliver(body, now - 301), await deliver(body, now + 600),
    ]) expect(result).toEqual({ noWebhookResponse: true });
    expect(response.status.mock.calls).toEqual([[401], [401], [401], [401]]);
    expect(response.end).toHaveBeenCalledTimes(4);
  });

  it("acknowledges dashboard probes and unrelated events, and rejects malformed signed bodies", async () => {
    const { context, deliver, response } = listener();
    await hooks.create.call(context);
    for (const input of [
      { ...completed, type: "webhook.test" }, { ...completed, type: "document.failed" }, { ...completed, test: false },
      { ...completed, data: null },
    ]) expect(await deliver(JSON.stringify(input))).toEqual({ noWebhookResponse: true });
    expect(await deliver("{")).toEqual({ noWebhookResponse: true });
    expect(response.status.mock.calls).toEqual([[204], [204], [204], [400], [400]]);
  });

  it.each([true, false])("requires a live credential before registration with testOnly=%s", async (testOnly) => {
    const { context, credentials, request } = listener(completed.type, testOnly);
    credentials.mockResolvedValue({ apiKey: " dn_test_example " });
    await expect(hooks.checkExists.call(context)).rejects.toThrow("live API key");
    await expect(hooks.create.call(context)).rejects.toThrow("live API key");
    expect(request).not.toHaveBeenCalled();
  });

  it("deactivates a legacy test-key listener without trying a forbidden API request", async () => {
    const { context, credentials, request, state, deliver, response } = listener();
    credentials.mockResolvedValue({ apiKey: "dn_test_example" });
    const key = createHmac("sha256", "dn_test_example").update("DocuNext webhook:workflow:node:subscription").digest();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(endpointId));
    const encrypted = Buffer.concat([cipher.update(secret), cipher.final()]);
    state.subscription = { nodeId: "node", id: endpointId, sealed: Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64") };
    await deliver(JSON.stringify(completed));
    expect(response.status).toHaveBeenCalledWith(401);
    expect(await hooks.delete.call(context)).toBe(true);
    expect(state).toEqual({});
    expect(request).not.toHaveBeenCalled();
  });

  it("replaces a subscription when its event mode changes", async () => {
    const { context, request, state } = listener();
    await hooks.create.call(context);
    const otherMode = { id: endpointId, url, enabled: true, mode: "live", events: [completed.type] };
    request.mockResolvedValueOnce({ statusCode: 200, body: { webhooks: [otherMode] } }).mockResolvedValueOnce({ statusCode: 204 });
    expect(await hooks.checkExists.call(context)).toBe(false);
    expect(request.mock.calls.map(([, options]) => options.method)).toEqual(["POST", "GET", "DELETE"]);
    expect(state).toEqual({});
  });

  it("does not start a live workflow for a signed test document", async () => {
    const { context, request, deliver, response } = listener(completed.type, false);
    await hooks.create.call(context);
    expect(request.mock.calls[0][1].body.mode).toBe("live");
    expect(await deliver(JSON.stringify(completed))).toEqual({ noWebhookResponse: true });
    expect(response.status).toHaveBeenCalledWith(204);
    expect((await deliver(JSON.stringify({ ...completed, test: false }))).workflowData).toBeDefined();
  });
});
