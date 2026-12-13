import { NodeConnectionTypes, NodeOperationError } from "n8n-workflow";
import type { IExecuteFunctions, INodeExecutionData, INodeType, INodeTypeDescription } from "n8n-workflow";
import { getFile, getJson, validateId } from "./api";
import { generate } from "./documents";
import { properties } from "./properties";
import { getTemplate, getTemplateFields, getTemplates, listTemplates } from "./templates";

export class DocuNext implements INodeType {
  description: INodeTypeDescription = {
    displayName: "DocuNext",
    name: "docuNext",
    icon: { light: "file:docunext.svg", dark: "file:docunext.svg" },
    group: ["transform"],
    version: 1,
    usableAsTool: true,
    subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
    description: "Generate and download documents from DocuNext templates",
    defaults: { name: "DocuNext" },
    inputs: [NodeConnectionTypes.Main],
    outputs: [NodeConnectionTypes.Main],
    credentials: [{ name: "docuNextApi", required: true }],
    properties,
  };

  methods = {
    loadOptions: { getTemplates },
    resourceMapper: { getTemplateFields },
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const output: INodeExecutionData[] = [];
    const items = this.getInputData();
    const operation = this.getNodeParameter("operation", 0);
    for (let index = 0; index < items.length; index++) {
      const pairedItem = { item: index };
      try {
        switch (operation) {
          case "generate":
            output.push({ ...await generate(this, index), pairedItem });
            break;
          case "getDocument": {
            const id = validateId(this.getNodeParameter("documentId", index));
            const document = await getJson(this, `documents/${id}`);
            if (document.id !== id || typeof document.status !== "string") {
              throw new NodeOperationError(this.getNode(), "DocuNext returned an invalid document.");
            }
            output.push({ json: document, pairedItem });
            break;
          }
          case "download": {
            const id = validateId(this.getNodeParameter("documentId", index));
            output.push({ ...await getFile(this, `documents/${id}/file`, {}, id), pairedItem });
            break;
          }
          case "getTemplate": {
            const template = await getTemplate(this, this.getNodeParameter("templateId", index));
            output.push({ json: template, pairedItem });
            break;
          }
          case "getAll": {
            const templates = await listTemplates(this);
            for (const template of templates) output.push({ json: template, pairedItem });
            break;
          }
          default:
            throw new NodeOperationError(this.getNode(), "Choose a supported DocuNext operation.");
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "DocuNext request failed.";
        if (this.continueOnFail()) {
          output.push({ json: { error: message }, pairedItem });
          continue;
        }
        throw new NodeOperationError(this.getNode(), message, {
          itemIndex: index,
          description: error instanceof NodeOperationError ? error.description ?? undefined : undefined,
        });
      }
    }
    return [output];
  }
}
