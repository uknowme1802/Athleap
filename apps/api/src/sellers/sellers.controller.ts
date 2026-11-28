import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { AuthGuard, AuthUser, CurrentUser, Roles, RolesGuard } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import {
  adminBrandAuthQuery,
  adminOffersQuery,
  adminSellersQuery,
  AdminService,
  reviewBody,
  sellerStatusBody,
} from "./admin.service";
import {
  applyBody,
  brandAuthBody,
  bulkJsonBody,
  catalogQuery,
  createOfferBody,
  listOffersQuery,
  updateOfferBody,
} from "./sellers.dto";
import { SellersService } from "./sellers.service";

/** The seller centre: everything a seller does for their own store. */
@Controller("seller")
@UseGuards(AuthGuard)
export class SellersController {
  constructor(private readonly sellers: SellersService) {}

  /** A signed-in customer applies to become a seller. */
  @Post("apply")
  apply(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.sellers.apply(user.id, parseOrThrow(applyBody, body));
  }

  @Get("me")
  me(@CurrentUser() user: AuthUser) {
    return this.sellers.me(user.id);
  }

  /** Find catalog items to list: by SKU, barcode, product name or brand. */
  @Get("catalog")
  catalog(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    return this.sellers.searchCatalog(user.id, parseOrThrow(catalogQuery, query).q);
  }

  @Get("offers")
  offers(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    return this.sellers.listOffers(user.id, parseOrThrow(listOffersQuery, query));
  }

  @Post("offers")
  createOffer(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.sellers.createOffer(user.id, parseOrThrow(createOfferBody, body));
  }

  /**
   * Bulk price and stock upload. Send a CSV file as multipart field `file`, or JSON `{ "csv": "..." }`.
   * Columns: sku, price_aed, stock, and optionally was_price_aed, express.
   */
  @Post("offers/bulk")
  @HttpCode(200)
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 2 * 1024 * 1024, files: 1 } }))
  bulk(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File | undefined, @Body() body: unknown) {
    const csv = file ? file.buffer.toString("utf8") : parseOrThrow(bulkJsonBody, body).csv;
    if (!csv.trim()) throw new BadRequestException("The file is empty");
    return this.sellers.bulkUpsert(user.id, csv);
  }

  @Patch("offers/:id")
  updateOffer(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.sellers.updateOffer(user.id, id, parseOrThrow(updateOfferBody, body));
  }

  /** Ask to sell a brand. Athleap checks the evidence before the seller can list it. */
  @Post("brand-requests")
  requestBrand(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.sellers.requestBrandAuthorisation(user.id, parseOrThrow(brandAuthBody, body));
  }
}

/** What Athleap staff use to approve sellers and listings. */
@Controller("admin")
@UseGuards(AuthGuard, RolesGuard)
@Roles("ADMIN")
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get("sellers")
  sellers(@Query() query: unknown) {
    return this.admin.listSellers(parseOrThrow(adminSellersQuery, query));
  }

  @Post("sellers/:id/status")
  @HttpCode(200)
  setSellerStatus(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.admin.setSellerStatus(user.id, id, parseOrThrow(sellerStatusBody, body));
  }

  @Get("offers")
  offers(@Query() query: unknown) {
    return this.admin.listOffers(parseOrThrow(adminOffersQuery, query));
  }

  @Post("offers/:id/review")
  @HttpCode(200)
  reviewOffer(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.admin.reviewOffer(user.id, id, parseOrThrow(reviewBody, body));
  }

  @Get("brand-requests")
  brandRequests(@Query() query: unknown) {
    return this.admin.listBrandAuthorisations(parseOrThrow(adminBrandAuthQuery, query));
  }

  @Post("brand-requests/:id/review")
  @HttpCode(200)
  reviewBrandRequest(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.admin.reviewBrandAuthorisation(user.id, id, parseOrThrow(reviewBody, body));
  }
}
