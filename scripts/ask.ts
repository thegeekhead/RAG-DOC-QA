/**
 * CLI: ask a question from the terminal. Creates an ephemeral session.
 *
 * Examples:
 *   npm run ask -- "What does the doc say about chunking?"
 *   npm run ask -- "..." --k 6 --mmr
 */
import 'dotenv/config';
import { chat } from '../src/lib/services/chat-service';
import { createSession } from '../src/lib/db/client';

function parseArgs(argv: string[]) {
  const args = argv.slice(2);
  let k: number | undefined;
  let useMmr = false;
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--mmr') useMmr = true;
    else if (a === '--k') k = Number(args[++i]);
    else positional.push(a);
  }
  return { question: positional.join(' ').trim(), k, useMmr };
}

async function main() {
  const { question, k, useMmr } = parseArgs(process.argv);
  if (!question) {
    console.error('Usage: npm run ask -- "your question" [--k 4] [--mmr]');
    process.exit(1);
  }
  const session = createSession(question.slice(0, 60));
  const result = await chat(session.id, question, { k, useMmr });

  console.log('\n=== Answer ===\n');
  console.log(result.answer);
  console.log('\n=== Sources ===\n');
  for (const s of result.sources) {
    const snippet = s.content.slice(0, 140).replace(/\n/g, ' ');
    console.log(`  - ${s.source} (page ${s.page}): ${snippet}...`);
  }
  console.log(`\nSession persisted: ${session.id}`);
}

main().catch((err) => {
  console.error('\nError:', err.message);
  process.exit(1);
});
