import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { HealthController } from "./health.controller";
import { PrismaModule } from "./prisma/prisma.module";
import { CatalogModule } from "./catalog/catalog.module";
import { AuthModule } from "./auth/auth.module";
import { CartModule } from "./cart/cart.module";
import { WishlistModule } from "./wishlist/wishlist.module";
import { AddressesModule } from "./addresses/addresses.module";
import { DisputesModule } from "./disputes/disputes.module";
import { BannersModule } from "./banners/banners.module";
import { CouponsModule } from "./coupons/coupons.module";
import { CourierModule } from "./courier/courier.module";
import { PaymentsModule } from "./payments/payments.module";
import { FraudModule } from "./fraud/fraud.module";
import { InvoicesModule } from "./invoices/invoices.module";
import { NotificationsModule } from "./notifications/notifications.module";
import { OrdersModule } from "./orders/orders.module";
import { PayoutsModule } from "./payouts/payouts.module";
import { ReturnsModule } from "./returns/returns.module";
import { SearchModule } from "./search/search.module";
import { SellersModule } from "./sellers/sellers.module";
import { UploadsModule } from "./uploads/uploads.module";

@Module({
  imports: [
    // Default limit for every route; sign-in routes set a stricter one. Off under tests.
    ThrottlerModule.forRoot({
      throttlers: [{ limit: 120, ttl: 60_000 }],
      skipIf: () => process.env.NODE_ENV === "test",
    }),
    PrismaModule,
    CatalogModule,
    AuthModule,
    CartModule,
    WishlistModule,
    AddressesModule,
    NotificationsModule,
    FraudModule,
    CouponsModule,
    BannersModule,
    DisputesModule,
    OrdersModule,
    CourierModule,
    PaymentsModule,
    InvoicesModule,
    ReturnsModule,
    PayoutsModule,
    SearchModule,
    SellersModule,
    UploadsModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
