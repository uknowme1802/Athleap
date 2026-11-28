import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { Throttle } from "@nestjs/throttler";
import { z } from "zod";
import { AuthGuard, AuthUser, CurrentUser, Roles, RolesGuard } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import { PrismaService } from "../prisma/prisma.service";
import { SearchIndexer } from "../search/search.indexer";
import { SellersService } from "../sellers/sellers.service";
import { ImageStorage, LocalImageStorage } from "./image.storage";
import { ImagesService, MAX_IMAGE_BYTES } from "./images.service";

/** The two Express response methods used here, so the code does not depend on Express types. */
interface ImageResponse {
  setHeader(name: string, value: string): void;
  send(body: Buffer): void;
}

@Controller("uploads")
export class UploadsController {
  constructor(
    private readonly images: ImagesService,
    private readonly storage: ImageStorage,
    private readonly sellers: SellersService,
  ) {}

  /**
   * Upload a picture (multipart field `file`). Returns resized WebP copies; use the URLs in
   * product or brand updates. Open to Athleap staff and approved sellers.
   */
  @Post("images")
  @UseGuards(AuthGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } }))
  async upload(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File | undefined) {
    if (user.role !== "ADMIN") {
      const { seller } = await this.sellers.staffSeller(user.id);
      if (seller.status !== "APPROVED") throw new ForbiddenException("Your seller account is not active");
    }
    if (!file) throw new BadRequestException("Attach the picture as the form field named file");
    return this.images.store(file.buffer);
  }

  /** Serves images written by the local development storage. Production images come straight from S3. */
  @Get("*path")
  async serve(@Param("path") path: string | string[], @Res() res: ImageResponse) {
    const key = Array.isArray(path) ? path.join("/") : path;
    if (!(this.storage instanceof LocalImageStorage) || !/^images\/\d{4}\/\d{2}\/[0-9a-f-]{36}\/\d{3,4}\.webp$/.test(key)) {
      throw new NotFoundException();
    }
    const data = await this.storage.read(key);
    if (!data) throw new NotFoundException();
    res.setHeader("Content-Type", "image/webp");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.send(data);
  }
}

const productImagesBody = z.object({ urls: z.array(z.string().url().max(500)).max(10) });
const brandLogoBody = z.object({ url: z.string().url().max(500).nullable() });

/** Athleap staff attach uploaded pictures to the master product and brand records. */
@Controller("admin")
@UseGuards(AuthGuard, RolesGuard)
@Roles("ADMIN")
export class AdminMediaController {
  constructor(
    private readonly db: PrismaService,
    private readonly storage: ImageStorage,
    private readonly search: SearchIndexer,
  ) {}

  private assertOurs(urls: string[]) {
    const foreign = urls.filter((u) => !this.storage.owns(u));
    if (foreign.length) throw new BadRequestException("Only pictures uploaded to Athleap can be used");
  }

  /** Replaces the picture list of a product. The first picture is the main one. */
  @Put("products/:slug/images")
  @HttpCode(200)
  async setProductImages(@CurrentUser() user: AuthUser, @Param("slug") slug: string, @Body() body: unknown) {
    const { urls } = parseOrThrow(productImagesBody, body);
    this.assertOurs(urls);
    const product = await this.db.product.findUnique({ where: { slug }, select: { id: true, images: true } });
    if (!product) throw new NotFoundException("Product not found");
    await this.db.product.update({ where: { id: product.id }, data: { images: urls } });
    await this.db.auditLog.create({
      data: { actorId: user.id, action: "product.images_changed", entityType: "Product", entityId: product.id, before: { images: product.images }, after: { images: urls } },
    });
    this.search.queueProducts([product.id]);
    return { slug, images: urls };
  }

  @Put("brands/:slug/logo")
  @HttpCode(200)
  async setBrandLogo(@CurrentUser() user: AuthUser, @Param("slug") slug: string, @Body() body: unknown) {
    const { url } = parseOrThrow(brandLogoBody, body);
    if (url) this.assertOurs([url]);
    const brand = await this.db.brand.findUnique({ where: { slug }, select: { id: true, logoUrl: true } });
    if (!brand) throw new NotFoundException("Brand not found");
    await this.db.brand.update({ where: { id: brand.id }, data: { logoUrl: url } });
    await this.db.auditLog.create({
      data: { actorId: user.id, action: "brand.logo_changed", entityType: "Brand", entityId: brand.id, before: { logoUrl: brand.logoUrl }, after: { logoUrl: url } },
    });
    return { slug, logoUrl: url };
  }
}
