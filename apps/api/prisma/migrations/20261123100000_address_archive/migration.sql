-- Addresses that past orders point at cannot be deleted; they are archived instead.
ALTER TABLE "public"."Address" ADD COLUMN "deletedAt" TIMESTAMP(3);
