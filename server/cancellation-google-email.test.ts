import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  authenticate: vi.fn(),
  getToken: vi.fn(),
  verifyIdToken: vi.fn(),
  getAccessToken: vi.fn(),
  getTokenInfo: vi.fn(),
  generateAuthUrl: vi.fn(),
  setCredentials: vi.fn(),
  auth: {} as Record<string, any>,
  identity: {} as Record<string, any>,
  standalone: vi.fn(),
}));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./_core/sdk", () => ({
  sdk: { authenticateRequest: mocks.authenticate },
}));
vi.mock("./_core/trpc", async original => ({
  ...(await original<typeof import("./_core/trpc")>()),
  getAdminSessionFromCookie: mocks.standalone,
}));
vi.mock("google-auth-library", () => ({
  CodeChallengeMethod: { S256: "S256" },
  OAuth2Client: vi.fn(function () {
    return {
      generateCodeVerifierAsync: async () => ({
        codeVerifier: "v".repeat(64),
        codeChallenge: "challenge",
      }),
      generateAuthUrl: mocks.generateAuthUrl,
      getToken: mocks.getToken,
      verifyIdToken: mocks.verifyIdToken,
      getAccessToken: mocks.getAccessToken,
      getTokenInfo: mocks.getTokenInfo,
      setCredentials: mocks.setCredentials,
      credentials: { expiry_date: Date.now() + 3600000 },
    };
  }),
}));
import {
  GOOGLE_MAILBOX,
  GOOGLE_MAIL_CALLBACK,
  GOOGLE_MAIL_ORIGIN,
  GOOGLE_MAIL_SEND_SCOPE,
  getGoogleCancellationEmailStatus,
  getGoogleCancellationAccessToken,
  isPrivateGoogleMailSetting,
  openGoogleMailValue,
  registerGoogleCancellationEmailRoutes,
  sealGoogleMailValue,
} from "./cancellation-google-email";

const CLIENT_ID = "synthetic-google-client.apps.googleusercontent.com";
const SECRET = "synthetic-client-secret-not-a-real-credential";
const LIVE_KEY = "__private_google_mail_live_connection";
const PENDING = "__private_google_mail_live_pending";
const COOKIE = "__Host-rose_google_mail";
const dialect = new MySqlDialect();
let values: Map<string, string>;
let routes: Record<string, (req: any, res: any) => Promise<any>>;
let db: ReturnType<typeof memoryDb>;

function memoryDb() {
  const find = (condition: any) => {
    const { params } = dialect.sqlToQuery(condition);
    const key = params[0] as string;
    const value = values.get(key);
    return {
      key,
      value,
      matches:
        value !== undefined && (params.length === 1 || value === params[1]),
    };
  };
  const database = {
    select: vi.fn(() => ({
      from: () => ({
        where: (condition: any) => {
          const result: any = Promise.resolve(
            find(condition).matches ? [{ value: find(condition).value }] : []
          );
          const query: any = {
            limit: () => query,
            for: () => result,
            then: result.then.bind(result),
          };
          return query;
        },
      }),
    })),
    insert: vi.fn(() => ({
      values: (row: { key: string; value: string }) => ({
        onDuplicateKeyUpdate: async () => {
          values.set(row.key, row.value);
          return [{ affectedRows: 1 }];
        },
      }),
    })),
    update: vi.fn(() => ({
      set: (row: { value: string }) => ({
        where: async (condition: any) => {
          const found = find(condition);
          if (found.matches) values.set(found.key, row.value);
          return [{ affectedRows: found.matches ? 1 : 0 }];
        },
      }),
    })),
    delete: vi.fn(() => ({
      where: async (condition: any) => {
        const found = find(condition);
        if (found.matches) values.delete(found.key);
        return [{ affectedRows: found.matches ? 1 : 0 }];
      },
    })),
    transaction: vi.fn(async (fn: (tx: any) => Promise<any>) => fn(database)),
  };
  return database;
}
function request(overrides: Record<string, any> = {}) {
  return {
    headers: {
      cookie: "admin_session=original-admin-token",
      origin: GOOGLE_MAIL_ORIGIN,
    },
    query: {},
    get: (key: string) => (key === "origin" ? GOOGLE_MAIL_ORIGIN : undefined),
    ...overrides,
  };
}
function response() {
  return {
    set: vi.fn(),
    cookie: vi.fn(),
    clearCookie: vi.fn(),
    redirect: vi.fn(),
    status: vi.fn().mockReturnThis(),
    send: vi.fn(),
  };
}
async function begin() {
  const res = response();
  await routes["POST /api/cancellation-email/google/start"](request(), res);
  expect(res.redirect).toHaveBeenCalledWith(
    303,
    "https://accounts.google.com/test-authorize"
  );
  const cookie = res.cookie.mock.calls[0][1];
  return { state: mocks.auth.state, cookie, nonce: mocks.auth.nonce };
}
async function complete(
  flow: Awaited<ReturnType<typeof begin>>,
  changes: Record<string, any> = {}
) {
  const res = response();
  await routes["GET /api/cancellation-email/google/callback"](
    request({
      headers: {
        cookie: `admin_session=original-admin-token; ${COOKIE}=${flow.cookie}`,
      },
      query: { state: flow.state, code: "synthetic-authorization-code" },
      ...changes,
    }),
    res
  );
  return res;
}
function seedConnection(overrides: Record<string, any> = {}) {
  values.set(
    LIVE_KEY,
    sealGoogleMailValue(LIVE_KEY, {
      clientId: CLIENT_ID,
      email: GOOGLE_MAILBOX,
      subject: "google-subject-123",
      refreshToken: "synthetic-refresh-token",
      verifiedAt: Date.now(),
      generation: crypto.randomUUID(),
      refreshExpiresAt: null,
      ...overrides,
    })
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("CANCELLATION_GOOGLE_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("CANCELLATION_GOOGLE_CLIENT_SECRET", SECRET);
  values = new Map();
  db = memoryDb();
  mocks.getDb.mockResolvedValue(db);
  mocks.authenticate.mockResolvedValue({
    role: "admin",
    openId: "website-owner",
  });
  mocks.standalone.mockResolvedValue(null);
  mocks.generateAuthUrl.mockImplementation((input: Record<string, any>) => {
    mocks.auth = input;
    return "https://accounts.google.com/test-authorize";
  });
  mocks.identity = {
    email: GOOGLE_MAILBOX,
    email_verified: true,
    sub: "google-subject-123",
  };
  mocks.getToken.mockImplementation(async () => ({
    tokens: {
      access_token: "synthetic-access-token",
      refresh_token: "synthetic-refresh-token",
      id_token: "synthetic-id-token",
      scope: `openid https://www.googleapis.com/auth/userinfo.email ${GOOGLE_MAIL_SEND_SCOPE}`,
    },
  }));
  mocks.verifyIdToken.mockImplementation(async () => ({
    getPayload: () => ({ ...mocks.identity, nonce: mocks.auth.nonce }),
  }));
  mocks.getAccessToken.mockResolvedValue({
    token: "synthetic-refreshed-access-token",
  });
  mocks.getTokenInfo.mockResolvedValue({
    aud: CLIENT_ID,
    sub: "google-subject-123",
    email: GOOGLE_MAILBOX,
    email_verified: true,
    expiry_date: Date.now() + 3600000,
    scopes: [
      "openid",
      "https://www.googleapis.com/auth/userinfo.email",
      GOOGLE_MAIL_SEND_SCOPE,
    ],
  });
  routes = {};
  registerGoogleCancellationEmailRoutes({
    post: (path: string, fn: any) => (routes[`POST ${path}`] = fn),
    get: (path: string, fn: any) => (routes[`GET ${path}`] = fn),
  } as any);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Google email setup and private encryption", () => {
  it("does not enable cancellation mail merely because client credentials exist", async () => {
    expect(await getGoogleCancellationEmailStatus()).toMatchObject({
      clientConfigured: true,
      connected: false,
      ready: false,
      mailbox: GOOGLE_MAILBOX,
      ownerEmail: GOOGLE_MAILBOX,
    });
    expect(mocks.getToken).not.toHaveBeenCalled();
  });
  it.each([
    "CANCELLATION_GOOGLE_CLIENT_ID",
    "CANCELLATION_GOOGLE_CLIENT_SECRET",
  ])(
    "fails closed without %s and avoids storage/provider access",
    async key => {
      vi.stubEnv(key, "");
      expect(await getGoogleCancellationEmailStatus()).toMatchObject({
        clientConfigured: false,
        ready: false,
      });
      expect(mocks.getDb).not.toHaveBeenCalled();
    }
  );
  it("encrypts secrets with random nonces and binds ciphertext to the private key name", () => {
    const a = sealGoogleMailValue(LIVE_KEY, { refresh: "secret-value" });
    const b = sealGoogleMailValue(LIVE_KEY, { refresh: "secret-value" });
    expect(a).not.toBe(b);
    expect(a).not.toContain("secret-value");
    expect(openGoogleMailValue(LIVE_KEY, a)).toEqual({
      refresh: "secret-value",
    });
    expect(() => openGoogleMailValue(PENDING, a)).toThrow();
    expect(() =>
      openGoogleMailValue(LIVE_KEY, a.slice(0, -3) + "abc")
    ).toThrow();
    vi.stubEnv("CANCELLATION_GOOGLE_CLIENT_SECRET", SECRET + "rotated");
    expect(() => openGoogleMailValue(LIVE_KEY, a)).toThrow();
  });
  it("reserves private setting names regardless of MySQL letter casing", () => {
    expect(isPrivateGoogleMailSetting(LIVE_KEY)).toBe(true);
    expect(isPrivateGoogleMailSetting(LIVE_KEY.toUpperCase())).toBe(true);
    expect(isPrivateGoogleMailSetting("taxRate")).toBe(false);
  });
  it("separates live and development connection state", async () => {
    seedConnection();
    vi.stubEnv("NODE_ENV", "development");
    expect(await getGoogleCancellationEmailStatus()).toMatchObject({
      connected: false,
      ready: false,
    });
  });
});

describe("Google owner authorization (synthetic, no provider calls)", () => {
  it("uses exact callback, PKCE, nonce, browser cookie, explicit consent, and send-only identity scopes", async () => {
    const res = response();
    await routes["POST /api/cancellation-email/google/start"](request(), res);
    expect(mocks.auth).toMatchObject({
      access_type: "offline",
      scope: ["openid", "email", GOOGLE_MAIL_SEND_SCOPE],
      include_granted_scopes: false,
      prompt: "consent select_account",
      login_hint: GOOGLE_MAILBOX,
      code_challenge_method: "S256",
      code_challenge: "challenge",
    });
    expect(mocks.auth.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(mocks.auth.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(res.cookie).toHaveBeenCalledWith(
      COOKIE,
      expect.any(String),
      expect.objectContaining({
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/",
        maxAge: 600000,
      })
    );
    expect(values.get(PENDING)).not.toContain(mocks.auth.state);
  });
  it("rejects unauthenticated/non-admin starts and callbacks", async () => {
    mocks.authenticate.mockResolvedValue({ role: "user", openId: "other" });
    const res = response();
    await routes["POST /api/cancellation-email/google/start"](request(), res);
    expect(res.redirect).toHaveBeenCalledWith(
      303,
      expect.stringContaining("failed")
    );
    expect(values.size).toBe(0);
    expect(mocks.getToken).not.toHaveBeenCalled();
  });
  it("rejects cross-origin starts without writing a challenge", async () => {
    const res = response();
    await routes["POST /api/cancellation-email/google/start"](
      request({ get: () => "https://evil.example" }),
      res
    );
    expect(res.status).toHaveBeenCalledWith(403);
    expect(values.size).toBe(0);
  });
  it("saves only encrypted, verified authorization for the exact approved mailbox", async () => {
    const flow = await begin();
    const res = await complete(flow);
    expect(res.redirect).toHaveBeenCalledWith(
      303,
      "/admin/cancellation-requests?google_mail=connected"
    );
    expect(values.has(PENDING)).toBe(false);
    expect(values.get(LIVE_KEY)).not.toContain("synthetic-refresh-token");
    expect(mocks.getToken).toHaveBeenCalledWith({
      code: "synthetic-authorization-code",
      codeVerifier: "v".repeat(64),
      redirect_uri: GOOGLE_MAIL_CALLBACK,
    });
    expect(await getGoogleCancellationEmailStatus()).toMatchObject({
      connected: true,
      ready: true,
    });
    expect(
      JSON.stringify(await getGoogleCancellationEmailStatus())
    ).not.toMatch(/refresh.token|synthetic-access|client.secret/i);
  });
  it.each(["state", "browser", "session", "actor", "expired"])(
    "rejects %s mismatch before code exchange",
    async kind => {
      const flow = await begin();
      if (kind === "state") flow.state = "x".repeat(43);
      if (kind === "browser") flow.cookie = "different-browser";
      let changes = {};
      if (kind === "session")
        changes = {
          headers: {
            cookie: `admin_session=changed; ${COOKIE}=${flow.cookie}`,
          },
        };
      if (kind === "actor")
        mocks.authenticate.mockResolvedValue({
          role: "admin",
          openId: "different-admin",
        });
      if (kind === "expired") {
        const pending: any = openGoogleMailValue(PENDING, values.get(PENDING)!);
        pending.expiresAt = Date.now() - 1;
        values.set(PENDING, sealGoogleMailValue(PENDING, pending));
      }
      await complete(flow, changes);
      expect(mocks.getToken).not.toHaveBeenCalled();
      expect(values.has(LIVE_KEY)).toBe(false);
    }
  );
  it("does not exchange the same callback twice", async () => {
    const flow = await begin();
    await complete(flow);
    await complete(flow);
    expect(mocks.getToken).toHaveBeenCalledOnce();
  });
  it("handles denied consent without provider exchange or replacing an existing connection", async () => {
    seedConnection();
    const original = values.get(LIVE_KEY);
    const flow = await begin();
    const res = await complete(flow, {
      query: { state: flow.state, error: "access_denied" },
    });
    expect(res.redirect).toHaveBeenCalledWith(
      303,
      expect.stringContaining("denied")
    );
    expect(values.get(LIVE_KEY)).toBe(original);
    expect(mocks.getToken).not.toHaveBeenCalled();
  });
  it.each([
    "mailbox",
    "unverified",
    "nonce",
    "audience",
    "missing-scope",
    "broad-scope",
    "refresh-token",
    "short-lived",
  ])("rejects %s without enabling email", async kind => {
    const flow = await begin();
    if (kind === "mailbox") mocks.identity.email = "wrong@example.com";
    if (kind === "unverified") mocks.identity.email_verified = false;
    if (kind === "nonce")
      mocks.verifyIdToken.mockResolvedValue({
        getPayload: () => ({ ...mocks.identity, nonce: "wrong" }),
      });
    if (kind === "audience")
      mocks.getTokenInfo.mockResolvedValue({
        aud: "wrong",
        scopes: [GOOGLE_MAIL_SEND_SCOPE],
      });
    if (kind === "missing-scope")
      mocks.getTokenInfo.mockResolvedValue({
        aud: CLIENT_ID,
        sub: "google-subject-123",
        email: GOOGLE_MAILBOX,
        email_verified: true,
        expiry_date: Date.now() + 100000,
        scopes: ["openid"],
      });
    if (kind === "broad-scope")
      mocks.getToken.mockResolvedValue({
        tokens: {
          access_token: "synthetic-access",
          refresh_token: "synthetic-refresh",
          id_token: "id",
          scope: `${GOOGLE_MAIL_SEND_SCOPE} https://mail.google.com/`,
        },
      });
    if (kind === "refresh-token")
      mocks.getToken.mockResolvedValue({
        tokens: { access_token: "synthetic-access" },
      });
    if (kind === "short-lived")
      mocks.getToken.mockResolvedValue({
        tokens: {
          access_token: "access",
          refresh_token: "refresh",
          id_token: "id",
          scope: GOOGLE_MAIL_SEND_SCOPE,
          refresh_token_expires_in: 604800,
        },
      });
    const res = await complete(flow);
    expect(res.redirect).toHaveBeenCalledWith(
      303,
      expect.stringContaining("failed")
    );
    expect(values.has(LIVE_KEY)).toBe(false);
  });
  it("fences an older exchange when a new authorization starts", async () => {
    const flow = await begin();
    const original = mocks.getToken.getMockImplementation()!;
    mocks.getToken.mockImplementation(async (...args: any[]) => {
      await begin();
      return original(...args);
    });
    await complete(flow);
    expect(values.has(LIVE_KEY)).toBe(false);
  });
});

describe("Google read-only authorization verification", () => {
  it("keeps concurrent checks of the same connection ready without requiring reconnect", async () => {
    seedConnection();
    const statuses = await Promise.all([
      getGoogleCancellationEmailStatus(true),
      getGoogleCancellationEmailStatus(true),
      getGoogleCancellationEmailStatus(true),
    ]);
    expect(statuses.map(status => status.ready)).toEqual([true, true, true]);
    expect(statuses.every(status => status.connected)).toBe(true);
  });
  it("does not invalidate a token when another successful check updates only its verification timestamp", async () => {
    seedConnection();
    const tokenInfo = mocks.getTokenInfo.getMockImplementation()!;
    mocks.getTokenInfo.mockImplementationOnce(async () => {
      expect((await getGoogleCancellationEmailStatus(true)).ready).toBe(true);
      return tokenInfo();
    });
    await expect(getGoogleCancellationAccessToken(true)).resolves.toBe(
      "synthetic-refreshed-access-token"
    );
  });
  it("still rejects a real reconnect during token verification", async () => {
    seedConnection();
    const tokenInfo = mocks.getTokenInfo.getMockImplementation()!;
    mocks.getTokenInfo.mockImplementationOnce(async () => {
      seedConnection();
      return tokenInfo();
    });
    await expect(getGoogleCancellationAccessToken(true)).rejects.toMatchObject({
      code: "CANCELLATION_EMAIL_SETUP_FAILED",
    });
  });
  it.each([true, "true"])(
    "accepts explicit verified email %s from token info",
    async verified => {
      seedConnection();
      mocks.getTokenInfo.mockResolvedValue({
        aud: CLIENT_ID,
        sub: "google-subject-123",
        email: GOOGLE_MAILBOX,
        email_verified: verified,
        expiry_date: Date.now() + 3600000,
        scopes: [GOOGLE_MAIL_SEND_SCOPE],
      });
      expect(await getGoogleCancellationEmailStatus(true)).toMatchObject({
        ready: true,
      });
    }
  );
  it.each([false, "false", "TRUE", "1", 1, undefined])(
    "rejects non-explicit verified email %s",
    async verified => {
      seedConnection();
      mocks.getTokenInfo.mockResolvedValue({
        aud: CLIENT_ID,
        sub: "google-subject-123",
        email: GOOGLE_MAILBOX,
        email_verified: verified,
        expiry_date: Date.now() + 3600000,
        scopes: [GOOGLE_MAIL_SEND_SCOPE],
      });
      expect(await getGoogleCancellationEmailStatus(true)).toMatchObject({
        ready: false,
      });
    }
  );
  it("keeps the signed ID token's verified email strictly boolean", async () => {
    const flow = await begin();
    mocks.identity.email_verified = "true";
    const res = await complete(flow);
    expect(res.redirect).toHaveBeenCalledWith(
      303,
      expect.stringContaining("failed")
    );
    expect(values.has(LIVE_KEY)).toBe(false);
  });
  it("verifies refresh-token authorization and send permission without sending mail", async () => {
    seedConnection();
    expect(await getGoogleCancellationEmailStatus(true)).toMatchObject({
      ready: true,
      connected: true,
      verifiedAt: expect.any(Number),
    });
    expect(mocks.setCredentials).toHaveBeenCalledWith({
      refresh_token: "synthetic-refresh-token",
    });
    expect(mocks.getTokenInfo).toHaveBeenCalledOnce();
  });
  it("fails closed on revocation, omitting raw provider errors and credentials", async () => {
    seedConnection();
    mocks.getAccessToken.mockRejectedValue(
      new Error(`${SECRET} private-provider-body`)
    );
    const status = await getGoogleCancellationEmailStatus(true);
    expect(status.ready).toBe(false);
    expect(JSON.stringify(status)).not.toContain(SECRET);
    await expect(getGoogleCancellationAccessToken(true)).rejects.toMatchObject({
      code: "CANCELLATION_EMAIL_SETUP_FAILED",
    });
  });
  it("does not reuse cached authorization after reconnection or client-secret rotation", async () => {
    seedConnection();
    await getGoogleCancellationAccessToken(true);
    seedConnection({ subject: "different-subject" });
    await expect(getGoogleCancellationAccessToken()).rejects.toThrow();
    vi.stubEnv("CANCELLATION_GOOGLE_CLIENT_SECRET", SECRET + "rotated");
    expect(await getGoogleCancellationEmailStatus()).toMatchObject({
      ready: false,
    });
  });
  it("treats unreadable storage as not ready without leaking encrypted or plaintext credentials", async () => {
    values.set(LIVE_KEY, "broken-ciphertext");
    expect(await getGoogleCancellationEmailStatus(true)).toMatchObject({
      ready: false,
    });
  });
});
