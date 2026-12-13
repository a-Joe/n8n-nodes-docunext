import type {
  IAuthenticateGeneric,
  ICredentialTestRequest,
  ICredentialType,
  INodeProperties,
} from "n8n-workflow";

export class DocuNextApi implements ICredentialType {
  name = "docuNextApi";
  displayName = "DocuNext API";
  documentationUrl = "https://www.docunext.app/docs";
  icon = "file:../nodes/DocuNext/docunext.svg" as const;

  properties: INodeProperties[] = [
    {
      displayName: "API Key",
      name: "apiKey",
      type: "string",
      typeOptions: { password: true },
      required: true,
      default: "",
      description: 'Create a key on the <a href="https://www.docunext.app/dashboard/api-keys">API Keys page</a>. Use a test key for free, watermarked documents. DocuNext Trigger requires a live key even when listening for test events.',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: "generic",
    properties: {
      headers: { Authorization: "=Bearer {{$credentials.apiKey.trim()}}" },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL: "https://www.docunext.app/api/v1",
      url: "/templates",
    },
  };
}
