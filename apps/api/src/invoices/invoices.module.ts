import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { CONFIG, loadConfig } from "../config";
import { AdminInvoicesController, InvoicesController } from "./invoices.controller";
import { InvoicesService } from "./invoices.service";

@Module({
  imports: [AuthModule],
  controllers: [InvoicesController, AdminInvoicesController],
  providers: [{ provide: CONFIG, useFactory: () => loadConfig() }, InvoicesService],
  // Orders issue an invoice when a parcel ships; returns issue a credit note when a refund is recorded.
  exports: [InvoicesService],
})
export class InvoicesModule {}
