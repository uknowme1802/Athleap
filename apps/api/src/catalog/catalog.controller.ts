import { Controller, Get, Param, Query } from "@nestjs/common";
import { CatalogService } from "./catalog.service";
import { listProductsQuery, parseOrThrow } from "./catalog.dto";

@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get("brands")
  brands() {
    return this.catalog.listBrands();
  }

  @Get("categories")
  categories() {
    return this.catalog.listCategories();
  }

  @Get("products")
  products(@Query() query: Record<string, unknown>) {
    return this.catalog.listProducts(parseOrThrow(listProductsQuery, query));
  }

  @Get("products/:slug")
  product(@Param("slug") slug: string) {
    return this.catalog.getProduct(slug);
  }

  @Get("sellers/:slug")
  seller(@Param("slug") slug: string) {
    return this.catalog.getSeller(slug);
  }
}
