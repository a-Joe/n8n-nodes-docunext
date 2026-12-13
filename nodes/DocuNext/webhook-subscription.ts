import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { NodeOperationError } from "n8n-workflow";
import type { IHookFunctions, IWebhookFunctions } from "n8n-workflow";
import { getJson, isObject, removeWebhook, validateId } from "./api";

type Context = IHookFunctions | IWebhookFunctions;

export const EVENTS = [
  { name: "Batch Completed", value: "batch.completed", description: "All documents in a batch have finished, including any failures" },
  { name: "Document Completed", value: "document.completed", description: "A background document is ready to download" },
  { name: "Document Failed", value: "document.failed", description: "A background document could not be generated" },
];

export function selectedEvent(context: Context): string {
  const event = context.getNodeParameter("event");
  if (typeof event !== "string" || !EVENTS.some(({ value }) => event === value)) {
    throw new NodeOperationError(context.getNode(), "Select a DocuNext event.");
  }
  return event;
}

// n8n workflow static data is not a credential vault. Bind the encrypted signing
// secret to this credential, workflow and node. Test listeners use a separate slot.
export async function subscription(context: Context) {
  const state = context.getWorkflowStaticData("node");
  const mode = context.getMode() === "manual" ? "testSubscription" : "subscription";
  const nodeId = context.getNode().id;
  const slot = mode + ":" + nodeId;
  const { apiKey } = await context.getCredentials("docuNextApi");
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw new NodeOperationError(context.getNode(), "Connect a DocuNext API key.");
  }
  const key = createHmac("sha256", apiKey.trim())
    .update(`DocuNext webhook:${context.getWorkflow().id}:${nodeId}:${mode}`)
    .digest();
  // Existing installations used the listener mode alone as the storage key.
  const savedSlot = state[slot] === undefined ? mode : slot;
  const saved = state[savedSlot];
  const testKey = apiKey.trim().startsWith("dn_test_");
  const testOnly = context.getNodeParameter("testOnly", false) === true;
  // n8n can reuse name-based static data when a replacement node has the same name.
  if (!isObject(saved) || saved.nodeId !== nodeId ||
    typeof saved.id !== "string" || typeof saved.sealed !== "string") {
    return { key, slot, state, testKey, testOnly, endpoint: null };
  }
  try {
    const bytes = Buffer.from(saved.sealed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(saved.id));
    decipher.setAuthTag(bytes.subarray(12, 28));
    const secret = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString();
    const clear = () => {
      // A replacement may have registered while the remote request was in flight.
      const current = state[savedSlot];
      if (isObject(current) && current.nodeId === saved.nodeId && current.sealed === saved.sealed) {
        delete state[savedSlot];
      }
    };
    return { key, slot, state, testKey, testOnly, endpoint: { id: validateId(saved.id), secret, clear } };
  } catch {
    throw new NodeOperationError(context.getNode(), "Cannot unlock the DocuNext webhook with this credential.", {
      description: "Restore the original credential and deactivate the workflow before switching keys. If the key is gone, remove the endpoint in DocuNext and recreate the trigger.",
    });
  }
}

async function registration(context: IHookFunctions) {
  const details = await subscription(context);
  if (details.testKey) {
    throw new NodeOperationError(context.getNode(), "DocuNext Trigger requires a live API key.", {
      description: "Use a live credential on this trigger. Turn on Test Events Only to listen for documents generated with a test key.",
    });
  }
  return details;
}

export const webhookMethods = {
  default: {
    async checkExists(this: IHookFunctions): Promise<boolean> {
      const { endpoint, testOnly } = await registration(this);
      if (!endpoint) return false;

      const { webhooks } = await getJson(this, "webhooks");
      if (!Array.isArray(webhooks)) throw new NodeOperationError(this.getNode(), "Invalid DocuNext webhook list.");
      const existing = webhooks.find((hook) => isObject(hook) && hook.id === endpoint.id);
      if (isObject(existing)) {
        if (
          existing.url === this.getNodeWebhookUrl("default") &&
          existing.enabled === true &&
          existing.mode === (testOnly ? "test" : "live") &&
          Array.isArray(existing.events) &&
          existing.events.length === 1 &&
          existing.events[0] === selectedEvent(this)
        ) {
          return true;
        }
        await removeWebhook(this, endpoint.id);
      }
      endpoint.clear();
      return false;
    },

    async create(this: IHookFunctions): Promise<boolean> {
      const url = this.getNodeWebhookUrl("default");
      if (!url?.startsWith("https://")) {
        throw new NodeOperationError(this.getNode(), "DocuNext requires a public HTTPS webhook URL. Check your n8n webhook configuration.");
      }
      const event = selectedEvent(this);
      const { state, slot, key, endpoint, testOnly } = await registration(this);
      if (endpoint) return true;
      const { id, secret } = await getJson(this, "webhooks", { body: { url, events: [event], mode: testOnly ? "test" : "live" } });
      const endpointId = validateId(id);
      if (typeof secret !== "string" || !secret.startsWith("whsec_") || secret.length <= 6) {
        await removeWebhook(this, endpointId);
        throw new NodeOperationError(this.getNode(), "DocuNext did not return a webhook signing secret.");
      }

      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(endpointId));
      const encrypted = Buffer.concat([cipher.update(secret), cipher.final()]);
      state[slot] = {
        nodeId: this.getNode().id,
        id: endpointId,
        sealed: Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64"),
      };
      return true;
    },

    async delete(this: IHookFunctions): Promise<boolean> {
      const { endpoint, testKey } = await subscription(this);
      if (!endpoint) return true;
      // Legacy test-key subscriptions were disabled during the authorization migration.
      if (!testKey) await removeWebhook(this, endpoint.id);
      endpoint.clear();
      return true;
    },
  },
};
