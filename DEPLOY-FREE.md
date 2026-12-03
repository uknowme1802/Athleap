# Deploy Athleap on free servers (demo / staging)

| Part | Service | Free limits |
|---|---|---|
| Database | Neon (Postgres) | 0.5 GB, does not expire |
| API | Render web service (Docker) | sleeps after 15 min idle, first request takes ~50 s |
| Website | Vercel (Hobby) | non-commercial use only |
| Images | Cloudflare R2 | 10 GB, needs a card on file |

Search uses the database (no Meilisearch needed). SMS codes are not sent: with `ALLOW_CONSOLE_SMS=true`
codes show on the admin **Messages** page and in the Render log. Payments use the demo gateway (nobody is charged).
This is fine for showing the site, not for real customers.

## 1. Database (Neon)
1. neon.tech -> new project, region closest to you. Copy the connection string (`postgresql://...?sslmode=require`).
2. From your PC, load the demo data once (migrations run automatically when the API starts):
   ```
   cd apps/api
   # PowerShell (quotes needed because of the & in the string). Use the direct host (no "-pooler")
   # and drop "&channel_binding=require" from the string.
   $env:DATABASE_URL = "<neon string>"
   pnpm exec prisma migrate deploy
   pnpm exec tsx prisma/seed.ts
   ```

## 2. Images (Cloudflare R2)
1. R2 -> create bucket `athleap-images`; Settings -> enable the public `r2.dev` URL.
2. Manage API tokens -> create a token with Object Read & Write. Note the access key id and secret.
3. R2 needs `S3_REGION=auto` (the blueprint sets it; for a local `.env` add it yourself).
4. Values you will need: endpoint `https://<account-id>.r2.cloudflarestorage.com`, public URL `https://pub-xxxx.r2.dev`.

Skipping R2 works, but uploaded pictures vanish whenever Render restarts the API.

## 3. API (Render)
1. render.com -> New -> Blueprint -> pick this GitHub repo (it reads `render.yaml`).
2. Fill the prompted values:
   - `DATABASE_URL`: the Neon string
   - `CORS_ORIGINS` and `PUBLIC_WEB_URL`: your Vercel address (step 4; you can come back and set it after)
   - `S3_BUCKET`, `S3_ENDPOINT`, `S3_PUBLIC_BASE_URL`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`: from R2
3. Deploy. Check `https://athleap-api.onrender.com/v1/health`.

## 4. Website (Vercel)
1. vercel.com -> Add New Project -> import the repo.
2. Root Directory: `apps/web`. Framework: Next.js. Enable "Include source files outside of the Root Directory".
3. Environment variable: `NEXT_PUBLIC_API_URL` = `https://athleap-api.onrender.com/v1`
4. Deploy, then put the Vercel address into Render's `CORS_ORIGINS` and `PUBLIC_WEB_URL` and redeploy the API.

## 5. Make yourself admin
The seed creates an admin with phone `0500000000` (stored as `+971500000000`). Sign in with it and read the code
on the Render log. Anyone who knows that number could do the same while console SMS is on, so for anything public
change the admin phone in Neon's SQL editor first:
```
UPDATE "User" SET phone = '+9715XXXXXXXX' WHERE phone = '+971500000000';
```

## Keeping the API awake
Render sleeps the free API. A free uptime monitor (UptimeRobot, 5 min interval) hitting `/v1/health` keeps it awake.
