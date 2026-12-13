import { jsonParse } from "n8n-workflow";
import type { IExecuteFunctions, INodeExecutionData } from "n8n-workflow";
import { getFile, getJson, isObject, validateId } from "./api";

export async function generate(context: IExecuteFunctions, index: number): Promise<INodeExecutionData> {
  const templateId = validateId(context.getNodeParameter("templateId", index));
  const format = context.getNodeParameter("outputFormat", index);
  const background = context.getNodeParameter("background", index);
  const options = context.getNodeParameter("options", index, {});
  if (typeof format !== "string" || !["pdf", "docx", "odt", "xlsx", "png"].includes(format)) {
    throw new Error("Choose a supported output format.");
  }

  let data: unknown;
  if (context.getNodeParameter("dataMode", index) === "json") {
    const input = context.getNodeParameter("data", index);
    data = typeof input === "string" ? jsonParse<unknown>(input, { fallbackValue: null }) : input;
  } else {
    data = context.getNodeParameter("fields.value", index, {}) ?? {};
  }
  if (!isObject(data)) throw new Error("Template data must be a JSON object with placeholder names as keys.");

  const { filename, idempotencyKey, pdfStandard } = options;
  if (typeof background !== "boolean") throw new Error("Choose whether to generate in the background.");
  if (Object.hasOwn(options, "idempotencyKey") && (typeof idempotencyKey !== "string" || !/^[\x21-\x7e]{1,255}$/.test(idempotencyKey))) {
    throw new Error("Use 1 to 255 printable ASCII characters without spaces for the idempotency key.");
  }
  const request = {
    body: {
      template_id: templateId,
      data,
      output_format: format,
      async: background,
      ...(filename ? { output_filename: filename } : {}),
      ...(format === "pdf" && pdfStandard ? { pdf_standard: pdfStandard } : {}),
    },
    idempotencyKey: typeof idempotencyKey === "string" ? idempotencyKey : undefined,
  };
  if (!background) return getFile(context, "documents/generate", request);

  const queued = await getJson(context, "documents/generate", request);
  if (queued.status !== "queued" || typeof queued.id !== "string") throw new Error("DocuNext did not return a queued document.");
  return { json: queued };
}
