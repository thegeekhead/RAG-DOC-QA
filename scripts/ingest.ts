/**
 * CLI: ingest PDFs from data/pdfs/ into the vector index.
 *
 * Run: npm run ingest
 *
 * This is a thin wrapper around the ingest-service so the CLI and the
 * /api/documents/reindex route share the exact same pipeline.
 */
import 'dotenv/config';
import { ingest } from '../src/lib/services/ingest-service';

async function main() {
  await ingest((progress) => {
    // Stream progress to the terminal
    process.stdout.write(`\r  ${progress.message}${' '.repeat(20)}`);
    if (progress.stage === 'done') process.stdout.write('\n');
  });
  console.log('\nDone. Run `npm run dev` or `npm run ask -- "your question"`.');
}

main().catch((err) => {
  console.error('\nIngest failed:', err.message);
  process.exit(1);
});
