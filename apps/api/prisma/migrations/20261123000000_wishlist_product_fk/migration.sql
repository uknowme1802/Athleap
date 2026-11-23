-- Wishlist entries must point at a real product; deleting a product removes them.
DELETE FROM "public"."WishlistItem" w WHERE NOT EXISTS (SELECT 1 FROM "public"."Product" p WHERE p."id" = w."productId");

-- CreateIndex
CREATE INDEX "WishlistItem_productId_idx" ON "public"."WishlistItem"("productId");

-- AddForeignKey
ALTER TABLE "public"."WishlistItem" ADD CONSTRAINT "WishlistItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "public"."Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
