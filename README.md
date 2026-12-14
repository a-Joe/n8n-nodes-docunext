# DocuNext for n8n

Generate PDF, DOCX, ODT, XLSX and PNG files from [DocuNext templates](https://www.docunext.app/dashboard/templates). Map fields from an earlier step, then send the file to another app or queue a background job.

## Install the community node

The [DocuNext package](https://www.npmjs.com/package/@docunext/n8n-nodes-docunext) is published on npm. On self-hosted n8n with community packages enabled, an owner or admin can open **Instance settings → Community nodes → Install**, enter `@docunext/n8n-nodes-docunext` and follow the [installation steps](https://docs.n8n.io/integrations/community-nodes/installation/gui-install/).

On n8n Cloud, the community node requires n8n verification. The following example uses built-in nodes and works independently of catalog availability.

## Try a PDF with built-in n8n nodes

1. Create a [DocuNext test key](https://www.docunext.app/dashboard/api-keys?new=test) and copy the ID of a ready template.
2. Download [generate-pdf.json](https://github.com/a-Joe/n8n-nodes-docunext/blob/main/examples/generate-pdf.json) using GitHub's **Download raw file** button. In n8n, select **Import from File** and open the saved JSON file. The workflow runs manually.
3. In **Get template**, replace `TEMPLATE_ID` at the end of the URL. Create a **Bearer Auth** credential with the test key as the token, without the word Bearer. Select the same credential in **Generate PDF**.
4. Execute the workflow and open **Generate PDF → Binary → data**. The API fills the template with its own sample data. Test PDFs are watermarked and free. A live key can consume document credits.

To use real data, replace `$json.template.sample_data` in the request body with an object containing the fields your template expects. Keep credentials in n8n's credential store. Execution history may contain document contents or temporary links.

## Use the DocuNext node

Add **DocuNext** to a workflow, create a **DocuNext API** credential and paste the key. The connection check lists templates without generating a document.

| Resource | Operation | Result |
| --- | --- | --- |
| Template | Get Many | One item per template in your workspace |
| Template | Get | Fields, required fields, schema and sample data |
| Document | Generate | A file in binary field `data`, or a queued document ID when background generation is enabled |
| Document | Get | Status, error details and a temporary download link when completed |
| Document | Download | The completed file in binary field `data` |

For example, connect **Manual Trigger → DocuNext (Generate) → Google Drive (Upload)**. Pick a ready template, map its fields and select PDF. Set the upload's input binary field to `data`. For lists, nested objects or typed values, choose JSON and use an expression such as `{{ $json }}` when the incoming item already matches the template.

Generation runs once per input item. Set **Options → Idempotency Key** to a unique, stable value per document for retries within 24 hours. Synchronous test files are returned directly without a stored document ID. DOCX, ODT and XLSX output require a compatible source template. PDF/A is available under Options for PDF output.

For slower jobs, enable **Generate in Background**. Use the trigger below or check progress with **Get** using `{{ $json.id }}`. Download only when the status is `completed`. Retry the status check with a bounded wait for `queued` or `processing`, and handle `failed` or `expired` separately.

## Start a workflow with DocuNext Trigger (0.2.2)

Use a publicly reachable HTTPS webhook URL. Add **DocuNext Trigger**, connect a **DocuNext API** credential and pick one event. The node registers an endpoint when it starts listening and removes it when it stops. Each listener uses one of the workspace’s 25 webhook slots.

| Event | When it runs | Useful fields |
| --- | --- | --- |
| Document Completed | A background document is ready | `data.id`, `data.filename` |
| Document Failed | A background document could not be generated | `data.id`, `data.error.message` |
| Batch Completed | An API batch finishes, including partial failures | `data.failed`, `data.documents` |

Use a **live API key** on the trigger to register and remove webhooks. For a free test, turn on **Test Events Only** before listening for **Document Completed**. In another workflow, enable **Generate in Background** and generate a watermarked document with a **test key** from the same workspace. Connect the trigger to **Document → Download** with `{{ $json.data.id }}` as the document ID. The downloaded file is in binary field `data`.

With **Test Events Only** off (the default), only live events start workflows. The trigger verifies the signature and timestamp before processing an event. Dashboard **Send test** probes are acknowledged without starting a workflow. Synchronous generation does not send an event. Batch results arrive together.

If you used a test key on an older trigger, deactivate the workflow with that credential still selected. Switch the trigger to a live credential, enable **Test Events Only** for development, then activate the workflow again.

DocuNext can retry deliveries. Use the top-level event ID `{{ $json.id }}` to deduplicate before sending an email or making another irreversible change. Filter by `data.id` if only one document matters. Avoid generating new background documents in the same workflow without a filter.

Deactivate the listener before rotating its API key. The signing secret is encrypted with a key derived from that credential. If the original key is unavailable, remove the old endpoint in DocuNext and recreate the trigger.

## Development and checks

From a clean checkout of the [connector repository](https://github.com/a-Joe/n8n-nodes-docunext), use Node.js 24 and pnpm 10.34.10. Run `pnpm install --frozen-lockfile --ignore-scripts` and then `npm run dev` to launch n8n with the local node.

The pnpm workspace limits dependency overrides to connector development. It omits the CLI's unused AI scaffolding SDK and updates file matching and CSS parsing tools. Recheck these overrides with `pnpm audit` when upgrading the CLI. n8n supplies the workflow runtime. Installation and publishing still use npm.

Run `npm run typecheck`, `npm run lint` and `npm test` here. Tests use mocked HTTP responses.

## Publishing

Pushes to main and pull requests only run checks and package the node. To release, select **Actions → Check and publish → Run workflow** on main and enter the exact version in package.json. The release job publishes the checked archive as `@docunext/n8n-nodes-docunext` with npm provenance.

Before releasing, configure an [npm trusted publisher](https://docs.npmjs.com/trusted-publishers/) with owner `a-Joe`, repository `n8n-nodes-docunext`, workflow `publish.yml`, no environment and direct publish permission. The publish job authenticates through GitHub Actions OIDC and needs no stored npm token.

See the [DocuNext API reference](https://www.docunext.app/docs) and [n8n verification guidelines](https://docs.n8n.io/connect/create-nodes/build-your-node/reference/verification-guidelines) before releasing.
