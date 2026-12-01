import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { AuthGuard, AuthUser, CurrentUser, Roles, RolesGuard } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import { BannersService, createBannerBody, updateBannerBody } from "./banners.service";

/** Open to everyone: the banners the home page shows right now. */
@Controller("banners")
export class BannersController {
  constructor(private readonly banners: BannersService) {}

  @Get()
  live() {
    return this.banners.live();
  }
}

@Controller("admin/banners")
@UseGuards(AuthGuard, RolesGuard)
@Roles("ADMIN")
export class AdminBannersController {
  constructor(private readonly banners: BannersService) {}

  @Get()
  list() {
    return this.banners.list();
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.banners.create(user.id, parseOrThrow(createBannerBody, body));
  }

  @Patch(":id")
  update(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.banners.update(user.id, id, parseOrThrow(updateBannerBody, body));
  }

  @Delete(":id")
  @HttpCode(200)
  remove(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.banners.remove(user.id, id);
  }
}
