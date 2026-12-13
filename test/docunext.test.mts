import { describe, expect, it, vi } from "vitest";
import { Expression, NodeHelpers } from "n8n-workflow";
import type { IExecuteFunctions, ILoadOptionsFunctions } from "n8n-workflow";
import example from "../examples/generate-pdf.json";
import { DocuNext } from "../nodes/DocuNext/DocuNext.node";
import { DocuNextApi } from "../credentials/DocuNextApi.credentials";

const node = new DocuNext();
const id = "16ac561a-fe5a-4282-9b66-831e4b77bbdf";
const url = "https://www.docunext.app/api/v1";
const template = {
  id, name: "Invoice", status: "ready", required_fields: ["customer"],
  data_schema: { properties: { customer: { type: "string" }, lines: { type: "array" }, address: { type: "object" } } },
};
const file = {
  statusCode: 200,
  headers: { "x-document-filename": "Invoice%202.pdf", "x-test-mode": "true", "content-type": "application/pdf" },
  body: Buffer.from("%PDF-test"),
};
const inputs = { templateId: id, outputFormat: "pdf", background: false, dataMode: "json", data: "{}" };

function run(operation: string, rows: Record<string, unknown>[], continueOnFail = false) {
  const request = vi.fn();
  const prepareBinaryData = vi.fn().mockResolvedValue({ data: "encoded", fileName: "Invoice 2.pdf" });
  const context = {
    helpers: { httpRequestWithAuthentication: request, prepareBinaryData },
    getNode: () => ({ name: "DocuNext", type: "@docunext/n8n-nodes-docunext.docuNext" }),
    getNodeParameter: (key: string, index: number, fallback: unknown) =>
      key === "operation" ? operation : rows[index][key] ?? fallback,
    getInputData: () => rows.map((json) => ({ json })),
    continueOnFail: () => continueOnFail,
  } as unknown as IExecuteFunctions;
  return { request, prepareBinaryData, execute: () => node.execute.call(context) };
}

describe("DocuNext", () => {
  it("uses n8n's parameter resolver to show the mapper or JSON for the selected template", () => {
    const description = node.description;
    for (const mode of ["fields", "json"]) {
      const parameters = NodeHelpers.getNodeParameters(
        description.properties, { resource: "document", operation: "generate", templateId: id, dataMode: mode },
        true, false, { typeVersion: 1 }, description,
      );
      expect(parameters).toMatchObject({ templateId: id, outputFormat: "pdf", background: false });
      expect(parameters).toHaveProperty(mode === "fields" ? "fields" : "data");
      expect(parameters).not.toHaveProperty(mode === "fields" ? "data" : "fields");
    }
  });

  it("resolves the starter workflow body using the selected template's sample data", async () => {
    const sample = { lines: [{ quantity: 1 }], customer: "Example" };
    const expression = example.nodes[2].parameters.jsonBody!;
    expect(example.active).toBe(false);
    expect(expression.startsWith("=")).toBe(true);
    const body = await Expression.withStandaloneResolver((resolve) =>
      resolve(expression.slice(1), { $json: { template: { id, sample_data: sample } } }),
    );
    expect(body).toEqual({ template_id: id, data: sample, output_format: "pdf" });
  });

  it("tests the credential with a read and maps only ready templates for generation", async () => {
    const credentials = new DocuNextApi();
    expect(credentials.test.request).toEqual({ baseURL: url, url: "/templates" });
    expect(credentials.authenticate.properties.headers).toEqual({ Authorization: "=Bearer {{$credentials.apiKey.trim()}}" });
    const request = vi.fn()
      .mockResolvedValueOnce({ statusCode: 200, body: { templates: [template, { ...template, status: "failed" }] } })
      .mockResolvedValueOnce({ statusCode: 200, body: { template } });
    const context = {
      helpers: { httpRequestWithAuthentication: request },
      getNodeParameter: (key: string) => key === "templateId" ? id : "generate",
    } as unknown as ILoadOptionsFunctions;
    expect(await node.methods.loadOptions.getTemplates.call(context)).toEqual([{ name: "Invoice", value: id, description: id }]);
    const { fields } = await node.methods.resourceMapper.getTemplateFields.call(context);
    expect(fields).toMatchObject([
      { id: "customer", required: true, type: "string" },
      { id: "lines", required: false, type: "array" },
      { id: "address", required: false, type: "object" },
    ]);
  });

  it("generates a binary file with mapped fields, PDF/A and retry protection", async () => {
    const data = { customer: "Example", lines: [{ quantity: 0, taxable: false }] };
    const { execute, request, prepareBinaryData } = run("generate", [{
      ...inputs, dataMode: "fields", "fields.value": data,
      options: { filename: "Invoice 2", idempotencyKey: "order-2", pdfStandard: "PDF/A-2b" },
    }]);
    request.mockResolvedValue(file);
    const [[result]] = await execute();
    expect(request).toHaveBeenCalledWith("docuNextApi", expect.objectContaining({
      url: url + "/documents/generate", method: "POST", disableFollowRedirect: true, encoding: "arraybuffer",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "order-2" },
      body: { template_id: id, data, output_format: "pdf", async: false, output_filename: "Invoice 2", pdf_standard: "PDF/A-2b" },
    }));
    expect(prepareBinaryData).toHaveBeenCalledWith(file.body, "Invoice 2.pdf", "application/pdf");
    expect(result).toMatchObject({ json: { id: null, test: true }, binary: { data: { fileName: "Invoice 2.pdf" } } });
  });

  it("queues JSON and expression data per item without PDF settings for DOCX", async () => {
    const rows = ['{"amount":0}', { active: false }].map((data) => ({
      ...inputs, data, background: true, outputFormat: "docx", options: { pdfStandard: "PDF/A-2b" },
    }));
    const { execute, request } = run("generate", rows);
    request.mockResolvedValue({ statusCode: 202, body: { id, status: "queued" } });
    const [results] = await execute();
    expect(results.map((result) => result.pairedItem)).toEqual([{ item: 0 }, { item: 1 }]);
    expect(request.mock.calls.map(([, options]) => options.body)).toEqual(
      [{ amount: 0 }, { active: false }].map((data) => ({ template_id: id, output_format: "docx", async: true, data })),
    );
  });

  it.each(["null", "[]", "invalid", 10])("rejects invalid data %j before submitting", async (data) => {
    const { execute, request } = run("generate", [{ ...inputs, data }]);
    await expect(execute()).rejects.toThrow("JSON object");
    expect(request).not.toHaveBeenCalled();
  });

  it.each(["", null, undefined, false, 0])("rejects a configured invalid idempotency key %j", async (idempotencyKey) => {
    const { execute, request } = run("generate", [{ ...inputs, options: { idempotencyKey } }]);
    await expect(execute()).rejects.toThrow("idempotency");
    expect(request).not.toHaveBeenCalled();
  });

  it("allows generation when the idempotency option was omitted", async () => {
    const { execute, request } = run("generate", [inputs]);
    request.mockResolvedValue(file);
    await execute();
    expect(request.mock.calls[0][1].headers).not.toHaveProperty("Idempotency-Key");
  });

  it("rejects unsafe IDs and idempotency keys before requesting", async () => {
    const { execute, request } = run("generate", [
      { ...inputs, templateId: "../other" },
      { ...inputs, options: { idempotencyKey: "one\r\ntwo" } },
    ], true);
    const [results] = await execute();
    expect(results).toMatchObject([{ json: { error: expect.stringContaining("UUID") } }, { json: { error: expect.stringContaining("idempotency") } }]);
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    ["getDocument", "documentId", "documents", { id, status: "completed" }],
    ["getTemplate", "templateId", "templates", { template }],
  ] as const)("normalizes uppercase UUIDs for %s", async (operation, parameter, path, body) => {
    const { request, execute } = run(operation, [{ [parameter]: id.toUpperCase() }]);
    request.mockResolvedValue({ statusCode: 200, body });
    expect((await execute())[0][0].json).toEqual("template" in body ? body.template : body);
    expect(request).toHaveBeenCalledWith("docuNextApi", expect.objectContaining({ url: url + "/" + path + "/" + id }));
  });

  it("reads metadata, downloads only from the API and preserves the document ID", async () => {
    const document = { id, status: "completed", download_url: "https://storage.invalid/file" };
    const get = run("getDocument", [{ documentId: id }]);
    get.request.mockResolvedValue({ statusCode: 200, body: document });
    expect((await get.execute())[0][0].json).toEqual(document);
    const download = run("download", [{ documentId: id }]);
    download.request.mockResolvedValue(file);
    expect((await download.execute())[0][0].json.id).toBe(id);
    expect(download.request).toHaveBeenCalledWith("docuNextApi", expect.objectContaining({
      url: url + "/documents/" + id + "/file", method: "GET", disableFollowRedirect: true,
    }));
  });

  it("surfaces binary API errors, hides transport details and continues with the next item", async () => {
    const { execute, request } = run("generate", [inputs, inputs, inputs], true);
    request.mockResolvedValueOnce({
      statusCode: 422, body: Buffer.from(JSON.stringify({ error: { code: "missing_field", message: "Missing customer" } })),
    }).mockRejectedValueOnce(new Error("private request data")).mockResolvedValueOnce(file);
    const [results] = await execute();
    expect(results).toMatchObject([
      { json: { error: "Missing customer" }, pairedItem: { item: 0 } },
      { json: { error: expect.stringContaining("Could not reach") }, pairedItem: { item: 1 } },
      { binary: { data: { fileName: "Invoice 2.pdf" } }, pairedItem: { item: 2 } },
    ]);
    expect(JSON.stringify(results)).not.toContain("private request data");
  });

  it("reports a revoked API key without passing through an invalid file", async () => {
    const { request, execute, prepareBinaryData } = run("download", [{ documentId: id }]);
    request.mockResolvedValue({ statusCode: 401, body: Buffer.from('{"error":{"message":"Key revoked"}}') });
    await expect(execute()).rejects.toMatchObject({ message: "Key revoked", description: expect.stringContaining("Reconnect") });
    expect(prepareBinaryData).not.toHaveBeenCalled();
  });
});
