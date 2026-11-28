import { Controller, Get, Param, Query, StreamableFile, UseGuards } from "@nestjs/common";
import { AuthGuard, AuthUser, CurrentUser, Roles, RolesGuard } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import { adminInvoicesQuery, InvoicesService } from "./invoices.service";

/** A customer's own tax invoices and credit notes. Staff can open any. */
@Controller()
@UseGuards(AuthGuard)
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get("orders/:number/invoices")
  forOrder(@CurrentUser() user: AuthUser, @Param("number") number: string) {
    return this.invoices.listForOrder(user, number);
  }

  @Get("invoices/:id")
  get(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.invoices.get(user, id);
  }

  @Get("invoices/:id/pdf")
  async pdf(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    const file = await this.invoices.pdf(user, id);
    return new StreamableFile(file.data, { type: "application/pdf", disposition: `inline; filename="${file.filename}"` });
  }
}

/** What Athleap staff use to find invoices. */
@Controller("admin/invoices")
@UseGuards(AuthGuard, RolesGuard)
@Roles("ADMIN")
export class AdminInvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get()
  list(@Query() query: unknown) {
    return this.invoices.list(parseOrThrow(adminInvoicesQuery, query));
  }
}
