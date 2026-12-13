import type { IDataObject, IExecuteFunctions, ILoadOptionsFunctions, INodePropertyOptions, ResourceMapperFields } from "n8n-workflow";
import { getJson, isObject, validateId } from "./api";

type Context = ILoadOptionsFunctions | IExecuteFunctions;
type Template = IDataObject & { id: string; name: string };

function isTemplate(value: unknown): value is Template {
  return isObject(value) && typeof value.id === "string" && typeof value.name === "string";
}

export async function listTemplates(context: Context): Promise<Template[]> {
  const templates: unknown = (await getJson(context, "templates")).templates;
  if (!Array.isArray(templates) || !templates.every(isTemplate)) {
    throw new Error("DocuNext returned an invalid template list.");
  }
  return templates;
}

export async function getTemplate(context: Context, templateId: unknown): Promise<Template> {
  const id = validateId(templateId);
  const { template } = await getJson(context, `templates/${id}`);
  if (!isTemplate(template) || template.id !== id) throw new Error("DocuNext returned an invalid template.");
  return template;
}

export async function getTemplates(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
  const templates = await listTemplates(this);
  return templates
    .filter((template) => template.status === "ready" || this.getNodeParameter("operation") === "getTemplate")
    .map(({ name, id }) => ({ name, value: id, description: id }));
}

export async function getTemplateFields(this: ILoadOptionsFunctions): Promise<ResourceMapperFields> {
  const template = await getTemplate(this, this.getNodeParameter("templateId"));
  const { required_fields: required, data_schema: schema } = template;
  if (!isObject(schema) || !isObject(schema.properties) || !Array.isArray(required)) {
    throw new Error("DocuNext returned an invalid template schema.");
  }

  return {
    fields: Object.entries(schema.properties).map(([id, field]) => {
      const type = isObject(field) ? field.type : undefined;
      return {
        id,
        displayName: id,
        type: type === "object" || type === "array" ? type : "string",
        required: required.some((key) => key === id),
        defaultMatch: false,
        display: true,
      };
    }),
  };
}
