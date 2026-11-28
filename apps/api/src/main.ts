import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const production = process.env.NODE_ENV === "production";

  app.setGlobalPrefix("v1");
  // Everything lives under /v1; send visitors who open the bare address to the health check.
  app.getHttpAdapter().get("/", (_req: unknown, res: { redirect(url: string): void }) => res.redirect("/v1/health"));
  // Finish in-flight requests and close the database when the container is told to stop.
  app.enableShutdownHooks();

  // Behind the load balancer every request arrives from its address. Trusting its forwarded
  // header lets the per-visitor rate limits (sign-in codes in particular) see the real visitor.
  if (production) (app.getHttpAdapter().getInstance() as { set(k: string, v: unknown): void }).set("trust proxy", 1);

  // Production only accepts browsers from the sites listed in CORS_ORIGINS (comma separated).
  const origins = process.env.CORS_ORIGINS?.split(",").map((s) => s.trim()).filter(Boolean);
  app.enableCors({ origin: origins?.length ? origins : !production });

  const port = Number(process.env.API_PORT ?? 4000);
  await app.listen(port, "0.0.0.0");
  console.log(`Athleap API listening on http://localhost:${port}/v1`);
}
bootstrap();
