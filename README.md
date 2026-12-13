# DocuNext for n8n

Generate files from [DocuNext templates](https://www.docunext.app/dashboard/templates). This directory contains a community node in development and a standalone workflow for n8n Cloud or self-hosted n8n.

## Try a PDF with built-in n8n nodes

1. Create a [DocuNext test key](https://www.docunext.app/dashboard/api-keys?new=test) and copy the ID of a ready template.
2. In n8n, use **Import from File** and open [generate-pdf.json](examples/generate-pdf.json). It runs manually and needs no community package.
3. In **Get template**, replace `TEMPLATE_ID` at the end of the URL. Create a **Bearer Auth** credential with the test key as the token, without the word Bearer. Select the same credential in **Generate PDF**.
4. Execute the workflow and open **Generate PDF → Binary → data**. The API fills the template with its own sample data. Test PDFs are watermarked and free. A live key can consume document credits.

To use real data, replace `$json.template.sample_data` in the request body with an object containing the fields your template expects. Keep credentials in n8n's credential store. Execution history may contain document contents or temporary links.

## Use the community node locally

From this directory, install development dependencies with `npm ci`. Run `npm run dev` to launch n8n with the local node. The package has not been published or verified for installation from the n8n catalog.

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

For slower jobs, enable **Generate in Background**. Wait, then use **Get** with `{{ $json.id }}`. Download only when the status is `completed`. Retry the status check with a bounded wait for `queued` or `processing`, and handle `failed` or `expired` separately.

## Checks

Run `npm run typecheck`, `npm run lint` and `npm test` here. Tests use mocked HTTP responses.

## Publishing

Pushes to main and pull requests only run checks and package the node. To release, select **Actions → Check and publish → Run workflow** on main and enter the exact version in package.json. The release job publishes the checked archive as `@docunext/n8n-nodes-docunext` with npm provenance.

Configure an [npm trusted publisher](https://docs.npmjs.com/trusted-publishers/) with owner `a-Joe`, repository `n8n-nodes-docunext`, workflow `publish.yml`, no environment and direct publish permission. If the initial release requires a token, set a temporary npm publishing token as the Actions secret `NPM_TOKEN`. Remove it after configuring trusted publishing. Never commit credentials.

See the [DocuNext API reference](https://www.docunext.app/docs) and [n8n verification guidelines](https://docs.n8n.io/connect/create-nodes/build-your-node/reference/verification-guidelines) before releasing.
