import { BadRequestException, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { ImageStorage } from "./image.storage";

/** Widths every uploaded image is resized to. Smaller than the original only: nothing is enlarged. */
export const IMAGE_WIDTHS = [320, 640, 1200] as const;
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MIN_SIDE = 200;
const MAX_SIDE = 8000;
const FORMATS = new Set(["jpeg", "png", "webp"]);
const WEBP_QUALITY = 82;

export interface StoredImage {
  id: string;
  /** The largest size, for places that need one URL. */
  url: string;
  sizes: { width: number; height: number; url: string }[];
}

@Injectable()
export class ImagesService {
  constructor(private readonly storage: ImageStorage) {}

  /**
   * Checks an uploaded picture, turns it into WebP at several widths and stores each.
   * The file type is read from the bytes, not from the name or the browser's claim, and the
   * original is never stored, so metadata (such as GPS position) and any hidden payload are dropped.
   */
  async store(file: Buffer): Promise<StoredImage> {
    let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
    try {
      meta = await sharp(file, { limitInputPixels: 50_000_000 }).metadata();
    } catch {
      throw new BadRequestException("That file is not a picture we can read. Use a JPG, PNG or WebP image.");
    }
    if (!meta.format || !FORMATS.has(meta.format)) {
      throw new BadRequestException("Use a JPG, PNG or WebP image.");
    }
    // EXIF orientation 5-8 means the stored width and height are swapped relative to what people see.
    const swap = (meta.orientation ?? 1) >= 5;
    const srcW = (swap ? meta.height : meta.width) ?? 0;
    const srcH = (swap ? meta.width : meta.height) ?? 0;
    if (Math.min(srcW, srcH) < MIN_SIDE) {
      throw new BadRequestException(`The picture is too small. Each side must be at least ${MIN_SIDE} pixels.`);
    }
    if (Math.max(srcW, srcH) > MAX_SIDE) {
      throw new BadRequestException(`The picture is too large. Each side must be at most ${MAX_SIDE} pixels.`);
    }

    const widths: number[] = IMAGE_WIDTHS.filter((w) => w <= srcW);
    if (widths.length === 0) widths.push(srcW);

    const id = randomUUID();
    const now = new Date();
    const folder = `images/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${id}`;
    const sizes: StoredImage["sizes"] = [];
    try {
      for (const width of widths) {
        const { data, info } = await sharp(file, { limitInputPixels: 50_000_000 })
          .rotate() // apply EXIF orientation; sharp strips the metadata itself
          .resize({ width, withoutEnlargement: true })
          .webp({ quality: WEBP_QUALITY })
          .toBuffer({ resolveWithObject: true });
        const url = await this.storage.put(`${folder}/${width}.webp`, data, "image/webp");
        sizes.push({ width: info.width, height: info.height, url });
      }
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      // Corrupt files can pass the header check and fail while decoding.
      if (String(e).toLowerCase().includes("sharp") || String(e).toLowerCase().includes("vips") || String(e).includes("corrupt")) {
        throw new BadRequestException("That picture is damaged. Please try another file.");
      }
      throw e;
    }
    return { id, url: sizes[sizes.length - 1].url, sizes };
  }
}
