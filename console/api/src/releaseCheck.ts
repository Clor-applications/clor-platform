import { readFileSync } from 'node:fs';
import pg from 'pg';

export async function checkReleaseDatabase(connectionString: string) {
  // Skip only psql's two client directives. Leave unknown directives in place
  // so an incompatible change to the shared check stops the release.
  const sql = readFileSync(new URL('../scripts/check-database.sql', import.meta.url), 'utf8')
    .replace(/^\\set ON_ERROR_STOP on$|^\\echo .*$/gm, '');
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000, query_timeout: 15_000 });
  try {
    await client.connect();
    await client.query(sql);
  } finally {
    await client.end();
  }
}
