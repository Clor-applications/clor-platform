# Books standalone release

This builds the Books frontend from source snapshot a93186ef against the platform API. The release includes a transport adapter for platform sign-in and second-factor challenges.

Run `npm ci` and `npm run build` in this directory. The production API is set in `.env.production`.

Use a separate Worker with no production route for previews. Deploy production to the existing `clor-books-standalone` Worker, which serves only `books.clor.in/*`. Verify the source commit at `/books-version.json`. Keep the previous Worker version available for rollback.
