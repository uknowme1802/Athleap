import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { AuthGuard, AuthUser, CurrentUser } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import { addItemBody, mergeBody, setQuantityBody } from "./cart.dto";
import { CartService } from "./cart.service";

@Controller("cart")
@UseGuards(AuthGuard)
export class CartController {
  constructor(private readonly cart: CartService) {}

  @Get()
  get(@CurrentUser() user: AuthUser) {
    return this.cart.get(user.id);
  }

  @Post("items")
  @HttpCode(200)
  add(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const { offerId, quantity } = parseOrThrow(addItemBody, body);
    return this.cart.addItem(user.id, offerId, quantity);
  }

  @Patch("items/:offerId")
  setQuantity(@CurrentUser() user: AuthUser, @Param("offerId") offerId: string, @Body() body: unknown) {
    return this.cart.setQuantity(user.id, offerId, parseOrThrow(setQuantityBody, body).quantity);
  }

  @Delete("items/:offerId")
  remove(@CurrentUser() user: AuthUser, @Param("offerId") offerId: string) {
    return this.cart.removeItem(user.id, offerId);
  }

  @Delete()
  @HttpCode(204)
  async clear(@CurrentUser() user: AuthUser) {
    await this.cart.clear(user.id);
  }

  /** Call once after sign-in with the guest cart held in the browser. */
  @Post("merge")
  @HttpCode(200)
  merge(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.cart.merge(user.id, parseOrThrow(mergeBody, body).items);
  }
}

/** Open to everyone: prices a guest's browser-held cart without storing anything. */
@Controller("cart")
export class CartPreviewController {
  constructor(private readonly cart: CartService) {}

  @Post("preview")
  @HttpCode(200)
  preview(@Body() body: unknown) {
    return this.cart.preview(parseOrThrow(mergeBody, body).items);
  }
}
