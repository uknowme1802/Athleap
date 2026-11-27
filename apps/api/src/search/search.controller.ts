import { Controller, Get, Query } from "@nestjs/common";
import { parseOrThrow } from "../catalog/catalog.dto";
import { searchQuery, SearchService, suggestQuery } from "./search.service";

@Controller("search")
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get()
  find(@Query() query: Record<string, unknown>) {
    return this.search.search(parseOrThrow(searchQuery, query));
  }

  @Get("suggest")
  suggest(@Query() query: Record<string, unknown>) {
    return this.search.suggest(parseOrThrow(suggestQuery, query).q);
  }
}
