# Books standalone release

This builds the Books frontend from source snapshot a93186ef against the platform API. The release includes a transport adapter for platform sign-in and second-factor challenges.

Run `npm ci` and `npm run build` in this directory. The production API is set in `.env.production`.

Use a separate Worker with no production route for previews. Deploy production to the existing `clor-books-standalone` Worker, which serves only `books.clor.in/*`. Verify the source commit at `/books-version.json`. Keep the previous Worker version available for rollback.

## Check Sales Invoices after publishing

Publish the approved **Books frontend release** artifact. The build records its source revision in `books-version.json`. After the Books frontend is live, open GitHub Actions → **Verify live Books** → **Run workflow**. Use the source revision shown at `https://books.clor.in/books-version.json`, then approve the production environment when prompted. Release Health shows the result for the live version. Shared API releases through the **Release** workflow run the same check automatically after go-live.

In the GitHub `production` environment, set the `BOOKS_QA_ORG_ID` variable to the ID of **CLOR Live QA Primary** and store the password for `clor-qa-viewer@demo.com` in the `BOOKS_QA_PASSWORD` secret. The account must belong only to that test company and be a non-admin member with view-only Books permissions. If the account requires a second factor, leave it enabled. The workflow reports **Couldn’t run**. It never asks for a sign-in code or changes invoices.
