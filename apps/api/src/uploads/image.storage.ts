import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Inject, Injectable } from "@nestjs/common";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { AppConfig, CONFIG } from "../config";

/** Where processed images are kept. `put` returns the public URL the browser loads the image from. */
export abstract class ImageStorage {
  abstract put(key: string, body: Buffer, contentType: string): Promise<string>;
  /** True for URLs this storage produced, so product pages can only point at Athleap's own images. */
  abstract owns(url: string): boolean;
}

/** Amazon S3 (or any S3-compatible store such as MinIO). Images never change once written, so they cache for a year. */
@Injectable()
export class S3ImageStorage extends ImageStorage {
  private readonly base: string;

  constructor(
    private readonly s3: S3Client,
    private readonly bucket: string,
    publicBaseUrl: string,
  ) {
    super();
    this.base = publicBaseUrl.replace(/\/+$/, "");
  }

  static fromConfig(cfg: AppConfig): S3ImageStorage {
    const bucket = cfg.S3_BUCKET!;
    const s3 = new S3Client({
      region: cfg.S3_REGION,
      ...(cfg.S3_ENDPOINT ? { endpoint: cfg.S3_ENDPOINT, forcePathStyle: true } : {}),
    });
    const base =
      cfg.S3_PUBLIC_BASE_URL ??
      (cfg.S3_ENDPOINT ? `${cfg.S3_ENDPOINT.replace(/\/+$/, "")}/${bucket}` : `https://${bucket}.s3.${cfg.S3_REGION}.amazonaws.com`);
    return new S3ImageStorage(s3, bucket, base);
  }

  async put(key: string, body: Buffer, contentType: string): Promise<string> {
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: "public, max-age=31536000, immutable",
      }),
    );
    return `${this.base}/${key}`;
  }

  owns(url: string) {
    return url.startsWith(`${this.base}/`);
  }
}

/** Development only: writes to a local folder and serves through the API (see UploadsController). */
@Injectable()
export class LocalImageStorage extends ImageStorage {
  private readonly root: string;
  private readonly base: string;

  constructor(@Inject(CONFIG) cfg: AppConfig) {
    super();
    this.root = resolve(cfg.UPLOAD_DIR);
    this.base = `${cfg.PUBLIC_API_URL.replace(/\/+$/, "")}/v1/uploads`;
  }

  async put(key: string, body: Buffer): Promise<string> {
    const file = this.pathFor(key);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, body);
    return `${this.base}/${key}`;
  }

  /** The file for a key, or null if the key would escape the upload folder. */
  private pathFor(key: string): string {
    const file = resolve(join(this.root, key));
    if (!file.startsWith(this.root + sep)) throw new Error("Invalid image key");
    return file;
  }

  async read(key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.pathFor(key));
    } catch {
      return null;
    }
  }

  owns(url: string) {
    return url.startsWith(`${this.base}/`);
  }
}
