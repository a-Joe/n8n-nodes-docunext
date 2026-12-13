import { createHmac, timingSafeEqual } from "node:crypto";
import { jsonParse, NodeConnectionTypes } from "n8n-workflow";
import type { INodeType, INodeTypeDescription, IWebhookFunctions, IWebhookResponseData } from "n8n-workflow";
import { isObject } from "./api";
import { EVENTS, selectedEvent, subscription, webhookMethods } from "./webhook-subscription";

export class DocuNextTrigger implements INodeType {
  description: INodeTypeDescription = {
    displayName: "DocuNext Trigger",
    name: "docuNextTrigger",
    icon: { light: "file:docunext.svg", dark: "file:docunext.svg" },
    group: ["trigger"],
    version: 1,
    subtitle: '={{$parameter["event"]}}',
    description: "Starts a workflow when a DocuNext document or batch finishes",
    defaults: { name: "DocuNext Trigger" },
    inputs: [],
    outputs: [NodeConnectionTypes.Main],
    credentials: [{ name: "docuNextApi", required: true }],
    webhooks: [{ name: "default", httpMethod: "POST", responseMode: "onReceived", path: "docunext" }],
    properties: [
      {
        displayName: "Event",
        name: "event",
        type: "options",
        noDataExpression: true,
        options: EVENTS,
        default: "document.completed",
        description: "Test keys receive test events and live keys receive live events",
      },
    ],
  };

  webhookMethods = webhookMethods;

  async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
    const { rawBody } = this.getRequestObject();
    const header = this.getHeaderData()["docunext-signature"];
    const match = typeof header === "string" && /^t=(\d+),v1=([a-f0-9]{64})$/i.exec(header);
    const respond = (status: number) => {
      this.getResponseObject().status(status).end();
      return { noWebhookResponse: true };
    };
    if (!match || !Buffer.isBuffer(rawBody) || Math.abs(Math.floor(Date.now() / 1000) - Number(match[1])) > 300) {
      return respond(401);
    }

    const { endpoint, test } = await subscription(this);
    if (!endpoint) return respond(401);
    const signature = createHmac("sha256", endpoint.secret).update(match[1] + ".").update(rawBody).digest();
    if (!timingSafeEqual(signature, Buffer.from(match[2], "hex"))) return respond(401);

    const event = jsonParse<unknown>(rawBody.toString("utf8"), { fallbackValue: null });
    if (!isObject(event) || typeof event.type !== "string" || typeof event.test !== "boolean") return respond(400);
    if (event.type !== selectedEvent(this) || event.test !== test) return respond(204);
    if (typeof event.id !== "string" || !event.id || typeof event.created_at !== "string" ||
      !isObject(event.data) || typeof event.data.id !== "string" || !event.data.id) {
      return respond(400);
    }
    return { workflowData: [[{ json: event }]] };
  }
}
