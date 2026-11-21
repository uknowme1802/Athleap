import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix("v1");
  app.enableCors({ origin: true });
  const port = Number(process.env.API_PORT ?? 4000);
  await app.listen(port);
  console.log(`Looma API listening on http://localhost:${port}/v1`);
}
bootstrap();
