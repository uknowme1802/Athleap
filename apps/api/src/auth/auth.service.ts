import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Prisma, User } from "@prisma/client";
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { AppConfig, CONFIG } from "../config";
import { PrismaService } from "../prisma/prisma.service";
import { hashPassword, verifyPassword } from "./password";
import { SmsSender } from "./sms.sender";

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number; // seconds until the access token expires
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const BAD_CODE = "Invalid or expired code";

@Injectable()
export class AuthService {
  constructor(
    private readonly db: PrismaService,
    private readonly jwt: JwtService,
    private readonly sms: SmsSender,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  // ───────────── SMS code (OTP) ─────────────

  private hashCode(phone: string, code: string) {
    return createHmac("sha256", this.cfg.OTP_SECRET).update(`${phone}:${code}`).digest("hex");
  }

  async requestOtp(phone: string) {
    const since = new Date(Date.now() - 10 * 60_000);
    const recent = await this.db.otpCode.count({ where: { phone, createdAt: { gt: since } } });
    if (recent >= this.cfg.OTP_MAX_REQUESTS_PER_10_MIN) {
      throw new HttpException("Too many codes requested. Try again in a few minutes.", HttpStatus.TOO_MANY_REQUESTS);
    }
    const code = String(randomInt(100000, 1000000));
    await this.db.otpCode.create({
      data: { phone, codeHash: this.hashCode(phone, code), expiresAt: new Date(Date.now() + this.cfg.OTP_TTL_SECONDS * 1000) },
    });
    await this.sms.send(phone, `Your Athleap code is ${code}. It expires in ${Math.round(this.cfg.OTP_TTL_SECONDS / 60)} minutes. Never share it.`);
    // Same response whether or not the phone already has an account.
    return { sent: true, expiresInSeconds: this.cfg.OTP_TTL_SECONDS };
  }

  async verifyOtp(phone: string, code: string): Promise<{ user: User; tokens: TokenPair; isNewUser: boolean }> {
    const otp = await this.db.otpCode.findFirst({
      where: { phone, usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    });
    if (!otp) throw new UnauthorizedException(BAD_CODE);

    // Count this attempt first, atomically, so parallel guesses cannot beat the limit.
    const counted = await this.db.otpCode.updateMany({
      where: { id: otp.id, usedAt: null, attempts: { lt: this.cfg.OTP_MAX_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    if (counted.count === 0) throw new UnauthorizedException(BAD_CODE);

    const expected = Buffer.from(otp.codeHash, "hex");
    const actual = Buffer.from(this.hashCode(phone, code), "hex");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new UnauthorizedException(BAD_CODE);

    // Single use, even under concurrent requests.
    const used = await this.db.otpCode.updateMany({ where: { id: otp.id, usedAt: null }, data: { usedAt: new Date() } });
    if (used.count === 0) throw new UnauthorizedException(BAD_CODE);

    const existing = await this.db.user.findUnique({ where: { phone } });
    const user = existing
      ? await this.db.user.update({ where: { id: existing.id }, data: { phoneVerifiedAt: existing.phoneVerifiedAt ?? new Date() } })
      : await this.db.user.create({ data: { phone, phoneVerifiedAt: new Date() } });
    return { user, tokens: await this.issueTokens(user), isNewUser: !existing };
  }

  // ───────────── email + password (optional) ─────────────

  async loginWithPassword(email: string, password: string) {
    const user = await this.db.user.findUnique({ where: { email } });
    const ok = await verifyPassword(password, user?.passwordHash ?? null);
    if (!user || !ok) throw new UnauthorizedException("Incorrect email or password");
    return { user, tokens: await this.issueTokens(user) };
  }

  async setPassword(userId: string, password: string) {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.email) throw new BadRequestException("Add an email to your account before setting a password");
    await this.db.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(password) } });
    // Sign out everywhere else when the password changes.
    await this.db.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  // ───────────── tokens ─────────────

  async issueTokens(user: Pick<User, "id" | "role">): Promise<TokenPair> {
    const accessToken = await this.jwt.signAsync(
      { role: user.role },
      { subject: user.id, algorithm: "HS256", expiresIn: this.cfg.ACCESS_TOKEN_TTL_SECONDS },
    );
    const refreshToken = randomBytes(32).toString("base64url");
    await this.db.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: sha256(refreshToken),
        expiresAt: new Date(Date.now() + this.cfg.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
      },
    });
    return { accessToken, refreshToken, expiresIn: this.cfg.ACCESS_TOKEN_TTL_SECONDS };
  }

  /** Exchanges a refresh token for a new pair. Each refresh token works exactly once. */
  async refresh(refreshToken: string): Promise<TokenPair> {
    const row = await this.db.refreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) }, include: { user: true } });
    if (!row) throw new UnauthorizedException("Session expired, please sign in again");

    if (row.revokedAt) {
      // A used token came back: someone may have copied it. End every session for this user.
      await this.db.refreshToken.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      throw new UnauthorizedException("Session expired, please sign in again");
    }
    if (row.expiresAt <= new Date()) throw new UnauthorizedException("Session expired, please sign in again");

    const claimed = await this.db.refreshToken.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (claimed.count === 0) throw new UnauthorizedException("Session expired, please sign in again");
    return this.issueTokens(row.user);
  }

  async logout(refreshToken: string) {
    await this.db.refreshToken.updateMany({ where: { tokenHash: sha256(refreshToken), revokedAt: null }, data: { revokedAt: new Date() } });
  }

  // ───────────── profile ─────────────

  async me(userId: string) {
    const u = await this.db.user.findUnique({
      where: { id: userId },
      include: { sellerStaff: { include: { seller: { select: { id: true, slug: true, businessName: true, status: true } } } } },
    });
    if (!u) throw new UnauthorizedException("Session expired, please sign in again");
    return {
      id: u.id,
      phone: u.phone,
      email: u.email,
      name: u.name,
      role: u.role,
      hasPassword: !!u.passwordHash,
      notifications: { sms: u.notifySms, email: u.notifyEmail, whatsapp: u.notifyWhatsapp },
      sellers: u.sellerStaff.map((s) => ({ ...s.seller, role: s.role })),
    };
  }

  async updateMe(userId: string, data: { name?: string; email?: string; notifications?: { sms?: boolean; email?: boolean; whatsapp?: boolean } }) {
    const { notifications: n, ...profile } = data;
    try {
      await this.db.user.update({
        where: { id: userId },
        data: { ...profile, notifySms: n?.sms, notifyEmail: n?.email, notifyWhatsapp: n?.whatsapp },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        throw new ConflictException("That email is already in use");
      }
      throw e;
    }
    return this.me(userId);
  }
}
