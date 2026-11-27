import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { AppConfig, CONFIG, loadConfig } from "../config";
import { SellersModule } from "../sellers/sellers.module";
import { ImageStorage, LocalImageStorage, S3ImageStorage } from "./image.storage";
import { ImagesService } from "./images.service";
import { AdminMediaController, UploadsController } from "./uploads.controller";

@Module({
  imports: [AuthModule, SellersModule],
  controllers: [UploadsController, AdminMediaController],
  providers: [
    { provide: CONFIG, useFactory: () => loadConfig() },
    {
      provide: ImageStorage,
      inject: [CONFIG],
      useFactory: (cfg: AppConfig): ImageStorage => {
        if (cfg.S3_BUCKET) return S3ImageStorage.fromConfig(cfg);
        if (process.env.NODE_ENV === "production") throw new Error("S3_BUCKET must be set in production");
        return new LocalImageStorage(cfg);
      },
    },
    ImagesService,
  ],
  exports: [ImagesService, ImageStorage],
})
export class UploadsModule {}
