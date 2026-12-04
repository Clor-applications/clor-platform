# Books standalone build

This is the Books application from local snapshot a93186ef. It builds independently of the platform shell for the Books site and uses the platform accounting API. The platform API and Console follow the normal platform release process.

Install dependencies with `npm ci` and run `npm run build` from this directory. The production build uses the platform API configured in `.env.production`. Publish `dist` only to the Cloudflare Pages project dedicated to Books. Check that the serving deployment returns the source commit in `/books-version.json`.
