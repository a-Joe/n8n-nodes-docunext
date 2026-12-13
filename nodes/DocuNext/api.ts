import { jsonParse, NodeOperationError } from "n8n-workflow";
import type { IDataObject, IExecuteFunctions, IHookFunctions, ILoadOptionsFunctions, INodeExecutionData } from "n8n-workflow";

type Context = IExecuteFunctions | ILoadOptionsFunctions | IHookFunctions;
type Request = { body?: IDataObject; idempotencyKey?: string; file?: boolean };
type Response = { statusCode: number; headers: Record<string, string>; body: unknown };

export function isObject(value: unknown): value is IDataObject {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !Buffer.isBuffer(value);
}

export function validateId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error("Enter a valid DocuNext UUID.");
  }
  return value.toLowerCase();
}

async function request(
  context: Context,
  path: string,
  { body, idempotencyKey, file }: Request,
  method: "GET" | "POST" | "DELETE" = body ? "POST" : "GET",
) {
  let response: Response;
  try {
    response = await context.helpers.httpRequestWithAuthentication.call(context, "docuNextApi", {
      url: `https://www.docunext.app/api/v1/${path}`,
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body,
      encoding: file ? "arraybuffer" : "json",
      returnFullResponse: true,
      ignoreHttpStatusErrors: true,
      disableFollowRedirect: true,
      timeout: 65_000,
    });
  } catch {
    // Transport errors can include request headers and the document payload.
    throw new NodeOperationError(context.getNode(), "Could not reach DocuNext. Check your connection and credentials.");
  }

  const { statusCode, body: content } = response;
  if (method === "DELETE" && statusCode === 404) return response;
  if (statusCode < 200 || statusCode >= 300) {
    const result = Buffer.isBuffer(content) ? jsonParse<unknown>(content.toString(), { fallbackValue: null }) : content;
    const error = isObject(result) && isObject(result.error) ? result.error : null;
    const message = typeof error?.message === "string" ? error.message : `DocuNext returned HTTP ${statusCode}.`;
    throw new NodeOperationError(context.getNode(), message, {
      description: statusCode === 401 ? "Reconnect DocuNext with a valid API key." : String(error?.code ?? statusCode),
    });
  }
  return response;
}

export async function removeWebhook(context: IHookFunctions, id: string): Promise<void> {
  await request(context, `webhooks/${validateId(id)}`, {}, "DELETE");
}

export async function getJson(context: Context, path: string, options: Request = {}): Promise<IDataObject> {
  const { body } = await request(context, path, options);
  if (!isObject(body)) throw new Error("DocuNext returned an invalid JSON response.");
  return body;
}

export async function getFile(
  context: IExecuteFunctions,
  path: string,
  options: Request,
  documentId?: string,
): Promise<INodeExecutionData> {
  const { body, headers } = await request(context, path, { ...options, file: true });
  const name = headers["x-document-filename"];
  const mimeType = headers["content-type"];
  if (!Buffer.isBuffer(body) || !body.length || !name || !mimeType || mimeType.includes("json")) {
    throw new Error("DocuNext did not return a document file.");
  }

  const filename = decodeURIComponent(name).replace(/[/\\]/g, "_");
  const data = await context.helpers.prepareBinaryData(body, filename, mimeType);
  return {
    json: {
      id: documentId ?? headers["x-document-id"] ?? null,
      filename,
      test: headers["x-test-mode"] === "true",
      replayed: headers["idempotent-replayed"] === "true",
      quota_warning: headers["x-quota-warning"] ?? null,
    },
    binary: { data },
  };
}
