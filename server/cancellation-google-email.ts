import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { Express, Request, Response } from "express";
import { parse } from "cookie";
import { and, eq } from "drizzle-orm";
import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";
import { siteSettings } from "../drizzle/schema";
import { getDb } from "./db";
import { getAdminSessionFromCookie } from "./_core/trpc";
import { sdk } from "./_core/sdk";

export const GOOGLE_MAILBOX = "gustavo@rosecitystays.com";
export const GOOGLE_MAIL_ORIGIN = "https://www.rosecitystays.com";
export const GOOGLE_MAIL_CALLBACK = `${GOOGLE_MAIL_ORIGIN}/api/cancellation-email/google/callback`;
export const GOOGLE_MAIL_SEND_SCOPE =
  "https://www.googleapis.com/auth/gmail.send";
export const GOOGLE_MAIL_PRIVATE_PREFIX = "__private_google_mail_";
const ADMIN_PATH = "/admin/cancellation-requests";
const COOKIE = "__Host-rose_google_mail";
const TTL = 10 * 60_000;
const cookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  path: "/",
};
const safeToken = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length >= 1 &&
  value.length <= 8192 &&
  !/[\s\u0000-\u001f\u007f]/.test(value);
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const same = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const failure = (
  message = "Google email authorization is unavailable. Check setup or reconnect the approved mailbox."
) =>
  Object.assign(new Error(message), {
    code: "CANCELLATION_EMAIL_SETUP_FAILED",
  });

export function isPrivateGoogleMailSetting(key: string): boolean {
  // MySQL key collation can be case-insensitive. Reserve the namespace in every casing.
  return key.toLowerCase().startsWith(GOOGLE_MAIL_PRIVATE_PREFIX);
}

export function isGoogleCancellationEmailSelected(): boolean {
  return Boolean(
    process.env.CANCELLATION_GOOGLE_CLIENT_ID ||
      process.env.CANCELLATION_GOOGLE_CLIENT_SECRET
  );
}

function config() {
  const id = process.env.CANCELLATION_GOOGLE_CLIENT_ID;
  const secret = process.env.CANCELLATION_GOOGLE_CLIENT_SECRET;
  if (
    !id ||
    !/^[A-Za-z0-9_-]{8,240}\.apps\.googleusercontent\.com$/.test(id) ||
    !safeToken(secret) ||
    secret.length < 16
  )
    return null;
  return { id, secret };
}

function client() {
  const settings = config();
  if (!settings)
    throw failure(
      "Protected Google Client ID and Client Secret have not been configured."
    );
  return new OAuth2Client({
    clientId: settings.id,
    clientSecret: settings.secret,
    redirectUri: GOOGLE_MAIL_CALLBACK,
    transporterOptions: {
      timeout: 10_000,
      retry: false,
      retryConfig: { retry: 0 },
    },
  });
}

function storageKey(kind: "connection" | "pending") {
  return `${GOOGLE_MAIL_PRIVATE_PREFIX}${process.env.NODE_ENV === "production" ? "live" : "dev"}_${kind}`;
}

// The client secret is protected runtime configuration, never a database value. Its
// rotation intentionally makes old encrypted credentials unreadable until reconnect.
function encryptionKey() {
  const settings = config();
  if (!settings) throw failure();
  return createHash("sha256")
    .update(
      `rose-google-mail-v1\0${GOOGLE_MAIL_ORIGIN}\0${settings.id}\0${settings.secret}`
    )
    .digest();
}

export function sealGoogleMailValue(key: string, value: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(key));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  return [
    "g1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

export function openGoogleMailValue<T>(key: string, value: string): T {
  try {
    const [version, iv, tag, ciphertext, extra] = value.split(".");
    if (
      version !== "g1" ||
      extra !== undefined ||
      !iv ||
      !tag ||
      !ciphertext ||
      value.length > 50_000
    )
      throw failure();
    const decipher = createDecipheriv(
      "aes-256-gcm",
      encryptionKey(),
      Buffer.from(iv, "base64url")
    );
    decipher.setAAD(Buffer.from(key));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return JSON.parse(
      Buffer.concat([
        decipher.update(Buffer.from(ciphertext, "base64url")),
        decipher.final(),
      ]).toString("utf8")
    ) as T;
  } catch {
    throw failure(
      "Saved Google authorization cannot be opened. Reconnect the approved mailbox."
    );
  }
}

async function database() {
  const db = await getDb();
  if (!db) throw failure("Email connection storage is unavailable.");
  return db;
}
async function read(key: string) {
  const db = await database();
  const [row] = await db
    .select({ value: siteSettings.value })
    .from(siteSettings)
    .where(eq(siteSettings.key, key))
    .limit(1);
  return row?.value ?? null;
}
async function write(key: string, value: string) {
  const db = await database();
  await db
    .insert(siteSettings)
    .values({ key, value })
    .onDuplicateKeyUpdate({ set: { value } });
}

interface Pending {
  phase: "pending" | "consumed";
  state: string;
  browserHash: string;
  actor: string;
  nonce: string;
  verifier: string;
  clientId: string;
  expiresAt: number;
}
interface Connection {
  clientId: string;
  email: string;
  subject: string;
  refreshToken: string;
  verifiedAt: number;
  generation: string;
  refreshExpiresAt: number | null;
}
interface StoredConnection {
  value: string;
  connection: Connection;
}

// Credential identity excludes the mutable verification timestamp. Updating that
// timestamp re-encrypts the same credentials and must not look like a reconnect.
function credentialFingerprint(saved: Connection): string {
  return digest(
    JSON.stringify([
      storageKey("connection"),
      saved.clientId,
      saved.email,
      saved.subject,
      saved.refreshToken,
      saved.generation,
      saved.refreshExpiresAt,
    ])
  );
}

async function connection(): Promise<StoredConnection | null> {
  const value = await read(storageKey("connection"));
  if (!value) return null;
  const connection = openGoogleMailValue<Connection>(
    storageKey("connection"),
    value
  );
  if (
    connection.clientId !== config()?.id ||
    connection.email !== GOOGLE_MAILBOX ||
    !safeToken(connection.subject) ||
    !safeToken(connection.refreshToken) ||
    !safeToken(connection.generation) ||
    !Number.isSafeInteger(connection.verifiedAt) ||
    (connection.refreshExpiresAt !== null &&
      (!Number.isSafeInteger(connection.refreshExpiresAt) ||
        connection.refreshExpiresAt <= Date.now()))
  )
    throw failure();
  return { value, connection };
}

async function actor(req: Request): Promise<string> {
  let identity = "";
  try {
    const user = await sdk.authenticateRequest(req);
    if (user.role === "admin") identity = `oauth:${user.openId}`;
  } catch {
    /* The existing standalone admin session is also supported. */
  }
  if (!identity) {
    const standalone = await getAdminSessionFromCookie(req);
    if (standalone) identity = `admin:${standalone.username}`;
  }
  if (!identity)
    throw failure(
      "Sign in to the website as its administrator before connecting email."
    );
  const cookies = parse(req.headers.cookie || "");
  return digest(
    JSON.stringify([
      identity,
      cookies.admin_session,
      cookies.app_session_id,
      cookies.webdev_app_session,
      req.headers.authorization,
    ])
  );
}

function assertScopes(scopes: string[]) {
  const allowed = new Set([
    GOOGLE_MAIL_SEND_SCOPE,
    "openid",
    "email",
    "https://www.googleapis.com/auth/userinfo.email",
  ]);
  if (
    !scopes.includes(GOOGLE_MAIL_SEND_SCOPE) ||
    scopes.some(scope => !allowed.has(scope))
  )
    throw failure(
      "Google sending permission is missing or broader than this send-only connection permits. Use a dedicated OAuth client and reconnect."
    );
}

async function verifyAccess(
  oauth: OAuth2Client,
  token: string,
  subject: string
) {
  if (!safeToken(token)) throw failure();
  const info = await oauth.getTokenInfo(token);
  const emailVerified: unknown = info.email_verified;
  if (
    info.aud !== config()?.id ||
    (info.sub ?? info.user_id) !== subject ||
    info.email?.toLowerCase() !== GOOGLE_MAILBOX ||
    (emailVerified !== true && emailVerified !== "true") ||
    !Number.isFinite(info.expiry_date) ||
    info.expiry_date <= Date.now()
  )
    throw failure(
      "The Google authorization does not match the approved mailbox."
    );
  assertScopes(info.scopes);
}

// Access tokens are short-lived, in-memory only, pinned to the exact credential
// generation. No cached credential survives a reconnection or secret rotation.
let cached: { fingerprint: string; token: string; until: number } | undefined;
export async function getGoogleCancellationAccessToken(
  force = false
): Promise<string> {
  try {
    const stored = await connection();
    if (!stored)
      throw failure(
        "Google email is not connected. Complete owner authorization first."
      );
    const fingerprint = credentialFingerprint(stored.connection);
    if (
      !force &&
      cached?.fingerprint === fingerprint &&
      cached.until > Date.now()
    )
      return cached.token;
    const oauth = client();
    oauth.setCredentials({ refresh_token: stored.connection.refreshToken });
    const result = await oauth.getAccessToken();
    if (!result.token) throw failure();
    await verifyAccess(oauth, result.token, stored.connection.subject);
    // A concurrent reconnect must not restore stale credentials or readiness.
    const current = await connection();
    if (!current || credentialFingerprint(current.connection) !== fingerprint)
      throw failure(
        "Google connection changed. Refresh the page and verify the new connection."
      );
    cached = {
      fingerprint,
      token: result.token,
      until: Math.min(
        Date.now() + 60_000,
        (oauth.credentials.expiry_date ?? Date.now()) - 30_000
      ),
    };
    return result.token;
  } catch {
    cached = undefined;
    throw failure(
      "Google email could not be verified. Check Google authorization and reconnect if needed; no email was sent by this verification."
    );
  }
}

export interface GoogleEmailStatus {
  clientConfigured: boolean;
  connected: boolean;
  ready: boolean;
  mailbox: string;
  ownerEmail: string;
  redirectUri: string;
  reason: string;
  verifiedAt: number | null;
}
export async function getGoogleCancellationEmailStatus(
  verify = false
): Promise<GoogleEmailStatus> {
  const status: GoogleEmailStatus = {
    clientConfigured: !!config(),
    connected: false,
    ready: false,
    mailbox: GOOGLE_MAILBOX,
    ownerEmail: GOOGLE_MAILBOX,
    redirectUri: GOOGLE_MAIL_CALLBACK,
    reason:
      "Google Client ID and Client Secret are not configured. Protected setup and owner consent are still required.",
    verifiedAt: null,
  };
  if (!status.clientConfigured) return status;
  try {
    const stored = await connection();
    if (!stored)
      return {
        ...status,
        reason:
          "Google client configured. Connect the approved mailbox to authorize sending.",
      };
    status.connected = true;
    status.verifiedAt = stored.connection.verifiedAt;
    if (verify) {
      await getGoogleCancellationAccessToken(true);
      // Persist only the successful check time without overriding a newer connection.
      const db = await database();
      const verifiedAt = Date.now();
      const updated = sealGoogleMailValue(storageKey("connection"), {
        ...stored.connection,
        verifiedAt,
      });
      const [result] = await db
        .update(siteSettings)
        .set({ value: updated })
        .where(
          and(
            eq(siteSettings.key, storageKey("connection")),
            eq(siteSettings.value, stored.value)
          )
        );
      if (result.affectedRows === 1) {
        status.verifiedAt = verifiedAt;
      } else {
        // Another successful check may have updated only verifiedAt. Accept its
        // timestamp, but never treat a new credential generation as verified.
        const current = await connection();
        if (
          !current ||
          credentialFingerprint(current.connection) !==
            credentialFingerprint(stored.connection)
        )
          throw failure();
        status.verifiedAt = current.connection.verifiedAt;
      }
    }
    status.ready = true;
    status.reason = verify
      ? "Google credential and sending permission verified. No email sent; inbox delivery is not verified."
      : "Saved Google connection available. Live approval rechecks authorization; this is not proof of inbox delivery.";
  } catch {
    status.ready = false;
    status.reason =
      "Google authorization is unavailable or changed. Reconnect the approved mailbox. No email was sent by this status check.";
  }
  return status;
}

async function start(req: Request, res: Response) {
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  try {
    if (req.get("origin") !== GOOGLE_MAIL_ORIGIN)
      return res
        .status(403)
        .send("Open the live website admin page to connect email.");
    const owner = await actor(req);
    const oauth = client();
    const { codeVerifier, codeChallenge } =
      await oauth.generateCodeVerifierAsync();
    if (!codeChallenge) throw failure();
    const state = randomBytes(32).toString("base64url");
    const browser = randomBytes(32).toString("base64url");
    const nonce = randomBytes(32).toString("base64url");
    const pending: Pending = {
      phase: "pending",
      state,
      browserHash: digest(browser),
      actor: owner,
      nonce,
      verifier: codeVerifier,
      clientId: config()!.id,
      expiresAt: Date.now() + TTL,
    };
    await write(
      storageKey("pending"),
      sealGoogleMailValue(storageKey("pending"), pending)
    );
    res.cookie(COOKIE, browser, { ...cookieOptions, maxAge: TTL });
    return res.redirect(
      303,
      oauth.generateAuthUrl({
        access_type: "offline",
        scope: ["openid", "email", GOOGLE_MAIL_SEND_SCOPE],
        include_granted_scopes: false,
        prompt: "consent select_account",
        login_hint: GOOGLE_MAILBOX,
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: CodeChallengeMethod.S256,
      })
    );
  } catch {
    return res.redirect(303, `${ADMIN_PATH}?google_mail=failed`);
  }
}

async function callback(req: Request, res: Response) {
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  const finish = (outcome: string) =>
    res.redirect(303, `${ADMIN_PATH}?google_mail=${outcome}`);
  try {
    const owner = await actor(req);
    const browser = parse(req.headers.cookie || "")[COOKIE];
    const state = req.query.state;
    if (
      !browser ||
      !safeToken(browser) ||
      typeof state !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/.test(state)
    )
      return finish("invalid");
    const key = storageKey("pending");
    // Claim exactly once before any exchange. Keep the consumed marker until
    // commit so a newer start/callback can fence an older in-flight exchange.
    const db = await database();
    const claimed = await db.transaction(async tx => {
      const [row] = await tx
        .select({ value: siteSettings.value })
        .from(siteSettings)
        .where(eq(siteSettings.key, key))
        .limit(1)
        .for("update");
      if (!row) throw failure();
      const saved = openGoogleMailValue<Pending>(key, row.value);
      if (
        saved.phase !== "pending" ||
        !same(saved.state, state) ||
        !same(saved.browserHash, digest(browser)) ||
        !same(saved.actor, owner) ||
        saved.clientId !== config()?.id ||
        !Number.isSafeInteger(saved.expiresAt) ||
        saved.expiresAt <= Date.now()
      )
        throw failure();
      const marker = sealGoogleMailValue(key, { ...saved, phase: "consumed" });
      const [result] = await tx
        .update(siteSettings)
        .set({ value: marker })
        .where(
          and(eq(siteSettings.key, key), eq(siteSettings.value, row.value))
        );
      if (result.affectedRows !== 1) throw failure();
      return { pending: saved, marker };
    });
    const { pending } = claimed;
    res.clearCookie(COOKIE, cookieOptions);
    if (req.query.error !== undefined) return finish("denied");
    const code = req.query.code;
    if (!safeToken(code) || code.length > 2048) return finish("invalid");
    const oauth = client();
    const { tokens } = await oauth.getToken({
      code,
      codeVerifier: pending.verifier,
      redirect_uri: GOOGLE_MAIL_CALLBACK,
    });
    if (
      !safeToken(tokens.refresh_token) ||
      !safeToken(tokens.access_token) ||
      !safeToken(tokens.id_token)
    )
      throw failure();
    const ticket = await oauth.verifyIdToken({
      idToken: tokens.id_token,
      audience: config()!.id,
    });
    const identity = ticket.getPayload();
    if (
      !identity ||
      identity.email?.toLowerCase() !== GOOGLE_MAILBOX ||
      identity.email_verified !== true ||
      !safeToken(identity.sub) ||
      identity.nonce !== pending.nonce
    )
      throw failure();
    assertScopes((tokens.scope ?? "").split(/\s+/).filter(Boolean));
    await verifyAccess(oauth, tokens.access_token, identity.sub);
    const refreshSeconds = (
      tokens as typeof tokens & { refresh_token_expires_in?: unknown }
    ).refresh_token_expires_in;
    // Short-lived/External Testing grants are unsuitable for unattended production mail.
    if (
      refreshSeconds !== undefined &&
      (typeof refreshSeconds !== "number" || refreshSeconds < 30 * 86400)
    )
      throw failure();
    const saved: Connection = {
      clientId: config()!.id,
      email: GOOGLE_MAILBOX,
      subject: identity.sub,
      refreshToken: tokens.refresh_token,
      verifiedAt: Date.now(),
      generation: randomBytes(16).toString("hex"),
      refreshExpiresAt:
        typeof refreshSeconds === "number"
          ? Date.now() + refreshSeconds * 1000
          : null,
    };
    // Do not let an old callback overwrite a newer, separately started authorization.
    await db.transaction(async tx => {
      const [current] = await tx
        .select({ value: siteSettings.value })
        .from(siteSettings)
        .where(eq(siteSettings.key, key))
        .limit(1)
        .for("update");
      if (!current || current.value !== claimed.marker) throw failure();
      const value = sealGoogleMailValue(storageKey("connection"), saved);
      await tx
        .insert(siteSettings)
        .values({ key: storageKey("connection"), value })
        .onDuplicateKeyUpdate({ set: { value } });
      const [result] = await tx
        .delete(siteSettings)
        .where(
          and(eq(siteSettings.key, key), eq(siteSettings.value, claimed.marker))
        );
      if (result.affectedRows !== 1) throw failure();
    });
    cached = undefined;
    return finish("connected");
  } catch {
    // Never return Google's error payload, authorization code, tokens or client secret.
    res.clearCookie(COOKIE, cookieOptions);
    return finish("failed");
  }
}

export function registerGoogleCancellationEmailRoutes(app: Express) {
  app.post("/api/cancellation-email/google/start", start);
  app.get("/api/cancellation-email/google/callback", callback);
}
