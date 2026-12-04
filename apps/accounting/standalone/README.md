# Books standalone release

This builds the Books frontend from source snapshot a93186ef against the platform API. The release includes a transport adapter for platform sign-in and second-factor challenges.

Run `npm ci` and `npm run build` in this directory. The production API is set in `.env.production`.

The shared Pages project serves several CLOR hosts. Deploy this build to the Books Worker and verify `/books-version.json` on its preview URL. Attach only the `books.clor.in/*` route to promote it. The shared Pages deployment remains the fallback if that route is removed.
