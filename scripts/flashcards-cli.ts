import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import dotenv from 'dotenv';
import { createPostgresPool, PostgresRepository } from '../src/server/storage/postgresRepository.ts';
import {
  JOY_FLASHCARD_OWNER_ID,
  SHARED_FLASHCARD_OWNER_ID,
  validateFlashcardManifest,
} from '../src/shared/flashcards.ts';

function printHelp() {
  console.log(`Usage:
  npm run flashcards:push -- <manifest.json> [--dry-run] [--prune-deck <deckId>] [--owner <ownerId>]
  npm run flashcards:pull -- [--deck <nameOrId>] [--out <file.json>] [--owner <ownerId>]
  npm run flashcards:delete -- --card <cardId> | --deck <deckId> [--owner <ownerId>]
  npm run flashcards:stats [-- --owner <learnerId>]`);
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      'dry-run': { type: 'boolean' },
      'prune-deck': { type: 'string' },
      deck: { type: 'string' },
      card: { type: 'string' },
      out: { type: 'string' },
      owner: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: true,
  });

  const command = positionals[0];
  if (values.help || !command) {
    printHelp();
    return;
  }

  if (!process.env.DATABASE_URL?.trim()) {
    dotenv.config({ quiet: true });
  }
  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error('Set DATABASE_URL to Neon Postgres (or add it to .env) before running flashcards CLI.');
  }

  const pool = createPostgresPool();
  const repo = new PostgresRepository(pool);
  const poolOwnerId = values.owner?.trim() || SHARED_FLASHCARD_OWNER_ID;
  const statsOwnerId = values.owner?.trim() || JOY_FLASHCARD_OWNER_ID;

  try {
    if (command === 'push') {
      const file = positionals[1];
      if (!file) throw new Error('Specify a JSON manifest path: npm run flashcards:push -- <file.json>');
      const raw: unknown = JSON.parse(await readFile(file, 'utf8'));
      const validated = validateFlashcardManifest(raw);
      if (!validated.valid || !validated.manifest) {
        console.error(JSON.stringify({ ok: false, errors: validated.errors, warnings: validated.warnings }, null, 2));
        process.exitCode = 1;
        return;
      }
      const dryRun = values['dry-run'] ?? false;
      const pruneDeckIds = values['prune-deck'] ? [values['prune-deck']] : undefined;
      const result = await repo.importFlashcardsManifest(poolOwnerId, validated.manifest, { dryRun, pruneDeckIds });
      console.log(JSON.stringify({ ok: true, ownerId: poolOwnerId, result }, null, 2));
      return;
    }

    if (command === 'pull') {
      const manifest = await repo.exportFlashcardsForCli(poolOwnerId, values.deck);
      const json = `${JSON.stringify(manifest, null, 2)}\n`;
      if (values.out) {
        await writeFile(values.out, json, 'utf8');
        console.log(`Wrote ${manifest.cards.length} cards across ${manifest.decks?.length ?? 0} decks to ${values.out}`);
      } else {
        process.stdout.write(json);
      }
      return;
    }

    if (command === 'delete') {
      if (values.card) {
        const deleted = await repo.deleteFlashcard(poolOwnerId, values.card);
        console.log(JSON.stringify({ ok: deleted, deletedCardId: values.card }, null, 2));
        if (!deleted) process.exitCode = 1;
        return;
      }
      if (values.deck) {
        const result = await repo.deleteFlashcardDeck(poolOwnerId, values.deck);
        console.log(JSON.stringify({ ok: result.deletedDeck, ...result }, null, 2));
        if (!result.deletedDeck) process.exitCode = 1;
        return;
      }
      throw new Error('Specify --card <cardId> or --deck <deckId> to delete.');
    }

    if (command === 'stats') {
      const [decks, stats] = await Promise.all([
        repo.listFlashcardDecks(statsOwnerId),
        repo.getFlashcardStats(statsOwnerId),
      ]);
      console.log(
        JSON.stringify(
          {
            ownerId: statsOwnerId,
            todayReviewed: stats.todayReviewed,
            streakDays: stats.streakDays,
            retentionRate30d: stats.retentionRate30d,
            totals: {
              total: stats.totalCards,
              mastered: stats.masteredCards,
              learning: stats.learningCards,
              new: stats.newCards,
              suspended: stats.suspendedCards,
              leeches: stats.leechCards,
            },
            decks: decks.map((d) => ({
              deckId: d.deckId,
              name: d.name,
              section: d.section,
              total: d.totalCards,
              new: d.newCount,
              learning: d.learningCount,
              due: d.dueCount,
              leeches: d.leechCount,
            })),
          },
          null,
          2
        )
      );
      return;
    }

    throw new Error(`Unknown command "${command}". Expected push | pull | delete | stats.`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error('Flashcards CLI failed:', error instanceof Error ? error.message : 'Unknown error.');
  process.exitCode = 1;
});
