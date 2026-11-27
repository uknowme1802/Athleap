import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../app.module";
import { SearchIndexer } from "./search.indexer";

/** Rebuilds the Meilisearch product index from the database: `pnpm --filter @looma/api search:reindex`. */
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error", "warn"] });
  const indexer = app.get(SearchIndexer);
  if (!indexer.enabled) throw new Error("MEILI_URL is not set, so there is no search server to fill");
  const r = await indexer.reindexAll();
  console.log(`Indexed ${r.indexed} products, removed ${r.removed} stale entries`);
  await app.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
