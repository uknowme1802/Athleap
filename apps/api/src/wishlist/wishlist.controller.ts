import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, UseGuards } from "@nestjs/common";
import { AuthGuard, AuthUser, CurrentUser } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import { mergeBody } from "./wishlist.dto";
import { WishlistService } from "./wishlist.service";

@Controller("wishlist")
@UseGuards(AuthGuard)
export class WishlistController {
  constructor(private readonly wishlist: WishlistService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.wishlist.list(user.id);
  }

  /** Saves a product by its slug. Safe to repeat. */
  @Put(":slug")
  add(@CurrentUser() user: AuthUser, @Param("slug") slug: string) {
    return this.wishlist.add(user.id, slug);
  }

  @Delete(":slug")
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param("slug") slug: string) {
    await this.wishlist.remove(user.id, slug);
  }

  /** Call once after sign-in with the guest wishlist held in the browser. */
  @Post("merge")
  @HttpCode(200)
  merge(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.wishlist.merge(user.id, parseOrThrow(mergeBody, body).slugs);
  }
}
