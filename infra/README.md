# Infrastructure

## Local development

`pnpm infra:up` starts Postgres, Redis and Meilisearch with Docker ([docker-compose.yml](docker-compose.yml)).
Then, once:

```
cp .env.example .env
pnpm install
pnpm --filter @looma/shared build
pnpm --filter @looma/api db:generate
pnpm --filter @looma/api db:deploy
pnpm --filter @looma/api db:seed
pnpm --filter @looma/api search:reindex   # optional: fills Meilisearch (searches fall back to the database without it)
pnpm dev                                  # API on :4000, website on :3000
```

Uploaded images go to `apps/api/.uploads` unless `S3_BUCKET` is set. Sign-in codes are printed in the API log.

## Staging on AWS

Status: the files below are written but **have not been applied or validated**. They need an AWS account in the UAE
region (me-central-1) and the `terraform` command, neither of which was available when they were written. Read
`terraform plan` before applying.

| File | What it is |
| --- | --- |
| [terraform/](terraform/) | Network, Postgres (RDS), the API on ECS Fargate behind a load balancer, S3 + CloudFront for images, Secrets Manager, and the role GitHub Actions deploys with |
| [../apps/api/Dockerfile](../apps/api/Dockerfile) | The API image (also runs migrations: `node_modules/.bin/prisma migrate deploy`) |
| [../.github/workflows/deploy-staging.yml](../.github/workflows/deploy-staging.yml) | After CI passes on `main`: build the image, run migrations, roll the API, deploy the website to Vercel |

### One-time setup

1. `cd infra/terraform && cp terraform.tfvars.example terraform.tfvars`, set `github_repo`, then `terraform init && terraform plan && terraform apply`.
   The API service starts without a real image, so it keeps retrying until the first deploy. That is expected.
2. In GitHub, create an environment called **staging** and add these **variables** from `terraform output`:
   `AWS_REGION`, `AWS_DEPLOY_ROLE_ARN`, `ECR_REPOSITORY`, `ECS_CLUSTER`, `ECS_SERVICE`, `ECS_TASK_FAMILY`,
   `ECS_SUBNETS`, `ECS_SECURITY_GROUPS`, `STAGING_API_URL`.
3. Create a Vercel project for `apps/web` (root directory `apps/web`) and add these **secrets** to the staging environment:
   `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`. In Vercel, set `NEXT_PUBLIC_API_URL` to the API address
   (`STAGING_API_URL`). Then set `web_origins` in `terraform.tfvars` to the website address and apply again.
4. Run the **Deploy staging** workflow by hand once. Later it runs by itself after CI passes on `main`.
5. Load the demo catalog once (never in production): run the seed from a laptop through a temporary tunnel, or as a one-off
   task with `node_modules/.bin/tsx prisma/seed.ts` (add `tsx` to the image first).

### Things to know

- **Sign-in codes:** no SMS provider is connected until phase 3. Staging sets `ALLOW_CONSOLE_SMS=true`, which prints each
  code in the API log (CloudWatch group `/ecs/looma-staging-api`). Production refuses to start without a real provider.
- **Search:** set `meili_url` and `meili_master_key` to use Meilisearch (Meilisearch Cloud is the simplest). Without them
  the API searches the database, which is fine at launch-catalog size.
- **HTTPS:** the first bring-up serves HTTP from the load balancer's address. Add a domain, an ACM certificate in
  the same region, then set `certificate_arn` and `public_api_url`.
- **Cost:** one small database, one small Fargate task, a load balancer, and CloudFront. There is no NAT gateway.
- **Production** reuses the same code with `protect_data = true`, `db_multi_az = true`, `db_backup_days = 30`,
  `api_desired_count = 2` and its own state and GitHub environment. A manual approval on the GitHub environment gates it.
