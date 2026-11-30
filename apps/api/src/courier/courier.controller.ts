import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, StreamableFile, UseGuards } from "@nestjs/common";
import { AuthGuard, AuthUser, CurrentUser, Roles, RolesGuard } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import { CourierAdapter } from "./courier.adapter";
import { bookBody, CourierService, remitBody, shipmentsQuery, simulateBody } from "./courier.service";
import { z } from "zod";

const pageQuery = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(25) });

/** Booking couriers, following parcels, and checking the cash couriers collect. */
@Controller("admin")
@UseGuards(AuthGuard, RolesGuard)
@Roles("ADMIN")
export class AdminCourierController {
  constructor(private readonly courier: CourierService) {}

  @Get("orders/:number/parcels/:parcelId/courier-quote")
  quote(@Param("number") number: string, @Param("parcelId") parcelId: string) {
    return this.courier.quote(number, parcelId);
  }

  @Post("orders/:number/parcels/:parcelId/book-courier")
  @HttpCode(200)
  book(@CurrentUser() user: AuthUser, @Param("number") number: string, @Param("parcelId") parcelId: string, @Body() body: unknown) {
    return this.courier.book(user.id, number, parcelId, parseOrThrow(bookBody, body).service);
  }

  @Get("shipments")
  list(@Query() query: unknown) {
    return this.courier.list(parseOrThrow(shipmentsQuery, query));
  }

  @Get("shipments/:id")
  get(@Param("id") id: string) {
    return this.courier.get(id);
  }

  @Get("shipments/:id/label")
  async label(@Param("id") id: string) {
    const file = await this.courier.label(id);
    return new StreamableFile(file.data, { type: "application/pdf", disposition: `inline; filename="${file.filename}"` });
  }

  /** Only with the demo courier: moves the parcel along as a real courier's update would. */
  @Post("shipments/:id/simulate")
  @HttpCode(200)
  simulate(@Param("id") id: string, @Body() body: unknown) {
    return this.courier.simulate(id, parseOrThrow(simulateBody, body).status);
  }

  @Get("courier/cod")
  cod() {
    return this.courier.codOverview();
  }

  @Post("courier/remittances")
  remit(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.courier.remit(user.id, parseOrThrow(remitBody, body));
  }

  @Get("courier/remittances")
  remittances(@Query() query: unknown) {
    return this.courier.remittances(parseOrThrow(pageQuery, query));
  }
}

/** Where the courier sends its status updates. The courier's own signature is the credential. */
@Controller("courier")
export class CourierWebhookController {
  constructor(
    private readonly courier: CourierService,
    private readonly adapter: CourierAdapter,
  ) {}

  @Post("webhook")
  @HttpCode(200)
  async webhook(@Headers() headers: Record<string, string | string[] | undefined>, @Body() body: unknown) {
    const out = await this.courier.applyEvent(this.adapter.parseWebhook(headers, body));
    return { ok: true, applied: out.applied };
  }
}

/** A customer following their own parcels. */
@Controller("orders")
@UseGuards(AuthGuard)
export class CustomerTrackingController {
  constructor(private readonly courier: CourierService) {}

  @Get(":number/tracking")
  tracking(@CurrentUser() user: AuthUser, @Param("number") number: string) {
    return this.courier.trackingFor(user.id, number);
  }
}
