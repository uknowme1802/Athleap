import { Global, Module } from "@nestjs/common";
import { CONFIG, loadConfig } from "../config";
import { CatalogModule } from "../catalog/catalog.module";
import { MeiliClient } from "./meili.client";
import { SearchController } from "./search.controller";
import { SearchIndexer } from "./search.indexer";
import { SearchService } from "./search.service";

/** Global so orders, sellers and admin can tell the index about changes without importing it. */
@Global()
@Module({
  imports: [CatalogModule],
  controllers: [SearchController],
  providers: [{ provide: CONFIG, useFactory: () => loadConfig() }, MeiliClient, SearchIndexer, SearchService],
  exports: [SearchIndexer],
})
export class SearchModule {}
