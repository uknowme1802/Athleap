/**
 * `pnpm --filter @looma/api storage:check`
 *
 * Writes a small test file to the configured image bucket, then reads it back the way a browser would
 * (over the public address). Run it after setting the S3_* variables to find out, before any customer
 * does, whether uploads work and whether the images are actually visible.
 */
import { loadConfig } from "../config";
import { S3ImageStorage } from "./image.storage";

async function main() {
  const cfg = loadConfig();
  if (!cfg.S3_BUCKET) {
    console.log("No S3_BUCKET is set, so images are saved to the local folder:", cfg.UPLOAD_DIR);
    console.log("That is fine for development. Set S3_BUCKET (and the other S3_ settings) to test a real bucket.");
    return;
  }

  const storage = S3ImageStorage.fromConfig(cfg);
  console.log(`Bucket:   ${cfg.S3_BUCKET}`);
  console.log(`Region:   ${cfg.S3_REGION}`);
  console.log(`Endpoint: ${cfg.S3_ENDPOINT ?? "(Amazon S3)"}`);

  const key = `healthcheck/${Date.now()}.txt`;
  let url: string;
  try {
    url = await storage.put(key, Buffer.from("Athleap storage check"), "text/plain");
  } catch (e) {
    const err = e as { name?: string; message?: string };
    console.error(`\nFAILED to write to the bucket: ${err.name ?? "Error"}: ${err.message ?? e}`);
    const hint: Record<string, string> = {
      NoSuchBucket: "The bucket name is wrong, or it has not been created in this account and region.",
      InvalidAccessKeyId: "AWS_ACCESS_KEY_ID is wrong.",
      SignatureDoesNotMatch: "AWS_SECRET_ACCESS_KEY is wrong (or the endpoint/region does not match the keys).",
      AccessDenied: "The keys are valid but may not write to this bucket. Give them object write permission.",
      CredentialsProviderError: "No keys found. Set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY.",
    };
    if (err.name && hint[err.name]) console.error("Hint:", hint[err.name]);
    process.exitCode = 1;
    return;
  }
  console.log(`\nWrote ${key}`);

  const res = await fetch(url).catch((e: Error) => e);
  if (res instanceof Error) {
    console.error(`FAILED to read it back from ${url}: ${res.message}`);
    console.error("Hint: check S3_PUBLIC_BASE_URL. It must be the public address the browser can reach.");
    process.exitCode = 1;
    return;
  }
  if (!res.ok) {
    console.error(`FAILED: ${url} answered ${res.status}.`);
    console.error(
      res.status === 403 || res.status === 401
        ? "Hint: uploads work but the bucket is not public. Allow public reads (or put a CDN in front) so the website can show the images."
        : "Hint: check S3_PUBLIC_BASE_URL points at this bucket.",
    );
    process.exitCode = 1;
    return;
  }
  console.log(`Read it back over the public address (${res.status}): ${url}`);
  console.log(`Cache-Control: ${res.headers.get("cache-control") ?? "(none)"}`);
  console.log("\nOK. Uploads will be saved to this bucket and shown on the website.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
