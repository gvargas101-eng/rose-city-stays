import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import nodemailer from "nodemailer";
import { sendGoogleCancellationMessage } from "./cancellation-google-api";

const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const INPUT = {
  accessToken: "synthetic-access-token.not-a-real-token",
  from: "stay@rosecitystays.com",
  to: "synthetic-guest@example.com",
  subject: "Cancellation update — Booking #42",
  text: "Your reservation cancellation has been confirmed.\nRose City Stays",
  messageId: "<cancellation-73-guest-verified@rosecitystays.com>",
};
const INVALID = "CANCELLATION_EMAIL_INVALID_INPUT";
const SETUP = "CANCELLATION_EMAIL_SETUP_FAILED";
const REJECTED = "CANCELLATION_EMAIL_NOT_ACCEPTED";
const UNCERTAIN = "CANCELLATION_EMAIL_UNCERTAIN";
const SENSITIVE = `${INPUT.accessToken} ${INPUT.to} private-provider-response`;
let fetchMock: ReturnType<typeof vi.fn>;
let consoleSpies: Array<ReturnType<typeof vi.spyOn>>;

function requestMime() {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(url).toBe(SEND_URL);
  expect(options.method).toBe("POST");
  const payload = JSON.parse(options.body as string);
  expect(Object.keys(payload)).toEqual(["raw"]);
  expect(payload.raw).toMatch(/^[A-Za-z0-9_-]+$/);
  const mime = Buffer.from(payload.raw, "base64url").toString("utf8");
  const separator = mime.indexOf("\r\n\r\n");
  expect(separator).toBeGreaterThan(0);
  const headers = Object.fromEntries(
    mime
      .slice(0, separator)
      .replace(/\r\n[ \t]+/g, " ")
      .split("\r\n")
      .map(line => {
        const colon = line.indexOf(":");
        return [
          line.slice(0, colon).toLowerCase(),
          line.slice(colon + 1).trim(),
        ];
      })
  );
  const subject = headers.subject
    .replace(/(\?=)[ \t]+(?==\?UTF-8\?B\?)/gi, "$1")
    .replace(/=\?UTF-8\?B\?([^?]+)\?=/gi, (_, encoded: string) =>
      Buffer.from(encoded, "base64").toString("utf8")
    );
  expect(headers["content-transfer-encoding"]).toBe("base64");
  const text = Buffer.from(mime.slice(separator + 4), "base64").toString(
    "utf8"
  );
  return { options, payload, mime, headers, subject, text };
}

async function failure(...args: [unknown?]): Promise<Error & { code: string }> {
  try {
    await sendGoogleCancellationMessage(
      (args.length ? args[0] : INPUT) as typeof INPUT
    );
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    return error as Error & { code: string };
  }
  throw new Error("Expected synthetic send to fail");
}

function expectSanitized(error: Error & { code: string }, code: string) {
  expect(error.code).toBe(code);
  expect(Object.keys(error)).toEqual(["code"]);
  expect(error).not.toHaveProperty("cause");
  const exposed = `${error.message} ${error.stack} ${JSON.stringify(error)}`;
  for (const secret of [
    INPUT.accessToken,
    INPUT.to,
    "private-provider-response",
  ])
    expect(exposed).not.toContain(secret);
}

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({ id: "19syntheticProviderId_7", threadId: "unused" }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }
    )
  );
  // Every test replaces fetch before the helper runs; no real token or network.
  vi.stubGlobal("fetch", fetchMock);
  consoleSpies = ["log", "info", "warn", "error", "debug"].map(method =>
    vi.spyOn(console, method as "log").mockImplementation(() => undefined)
  );
});

afterEach(() => {
  for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Google cancellation MIME and one-shot send", () => {
  it("posts only RFC MIME base64url raw to the exact Gmail endpoint and returns the stable MIME ID", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    await expect(sendGoogleCancellationMessage(INPUT)).resolves.toEqual({
      messageId: INPUT.messageId,
    });
    const { options, payload, headers, subject, text } = requestMime();
    expect(options.redirect).toBe("error");
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(timeout).toHaveBeenCalledTimes(1);
    expect(timeout).toHaveBeenCalledWith(30_000);
    expect(options.headers).toEqual({
      Authorization: `Bearer ${INPUT.accessToken}`,
      "Content-Type": "application/json",
    });
    expect(headers.from).toBe(INPUT.from);
    expect(headers.to).toBe(INPUT.to);
    expect(headers["message-id"]).toBe(INPUT.messageId);
    expect(headers["content-type"]).toBe("text/plain; charset=utf-8");
    expect(headers["mime-version"]).toBe("1.0");
    expect(headers).not.toHaveProperty("bcc");
    expect(headers).not.toHaveProperty("cc");
    expect(subject).toBe(INPUT.subject);
    expect(text).toBe(INPUT.text);
    expect(JSON.stringify(payload)).not.toContain(INPUT.accessToken);
  });

  it("round-trips Unicode subjects/text and long unbroken lines without attachments or URL/file reads", async () => {
    const create = vi.spyOn(nodemailer, "createTransport");
    const subject = "Annulation confirmée — 予約取消 🏠 José";
    const text = `Bonjour José 🏠\n予約取消を確認しました。\n${"é🌹".repeat(2000)}\nhttps://example.invalid/not-fetched\nfile:///not-read`;
    await sendGoogleCancellationMessage({ ...INPUT, subject, text });
    const parsed = requestMime();
    expect(parsed.subject).toBe(subject);
    expect(parsed.text).toBe(text);
    expect(parsed.mime).not.toMatch(/multipart\/|attachment|text\/html/i);
    expect(parsed.mime).not.toMatch(/(?<!\r)\n/);
    for (const line of parsed.mime.split("\r\n"))
      expect(Buffer.byteLength(line)).toBeLessThanOrEqual(998);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      streamTransport: true,
      buffer: true,
      newline: "windows",
      disableFileAccess: true,
      disableUrlAccess: true,
      logger: false,
      debug: false,
    });
  });

  it.each(["a".repeat(998), "é".repeat(998), "=?UTF-8?B?bGl0ZXJhbA==?="])(
    "preserves boundary-length or literal encoded-word subjects with safe MIME line lengths (%#)",
    async subject => {
      await sendGoogleCancellationMessage({ ...INPUT, subject });
      const parsed = requestMime();
      expect(parsed.subject).toBe(subject);
      for (const line of parsed.mime.split("\r\n"))
        expect(Buffer.byteLength(line)).toBeLessThanOrEqual(998);
    }
  );

  it("accepts exact text/address/message-ID boundaries", async () => {
    const domain = ["b".repeat(63), "c".repeat(63), "d".repeat(57), "com"].join(
      "."
    );
    const to = `${"a".repeat(254 - domain.length - 1)}@${domain}`;
    expect(to).toHaveLength(254);
    const key = `cancellation-${"x".repeat(180 - "cancellation-".length)}`;
    const messageId = `<${key}@rosecitystays.com>`;
    const text = "界".repeat(200_000);
    await expect(
      sendGoogleCancellationMessage({ ...INPUT, to, messageId, text })
    ).resolves.toEqual({ messageId });
    const parsed = requestMime();
    expect(parsed.headers.to).toBe(to);
    expect(parsed.headers["message-id"]).toBe(messageId);
    expect(parsed.text).toBe(text);
  });

  it("accepts the existing dotted cancellation key and safe ASCII addr-spec punctuation", async () => {
    const messageId = "<cancellation-123.guest-v1@rosecitystays.com>";
    await expect(
      sendGoogleCancellationMessage({
        ...INPUT,
        from: "stay+cancel@rosecitystays.com",
        to: "guest.o'connor+stay@example.com",
        messageId,
      })
    ).resolves.toEqual({ messageId });
    requestMime();
  });

  it.each([201, 202, 299])(
    "requires safe success data even for HTTP %i",
    async status => {
      fetchMock.mockResolvedValue(
        new Response('{"id":"safe_Id-123"}', { status })
      );
      await expect(sendGoogleCancellationMessage(INPUT)).resolves.toEqual({
        messageId: INPUT.messageId,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );
});

describe("input validation before any POST", () => {
  const invalid: Array<[string, Record<string, unknown>]> = [
    ["empty token", { accessToken: "" }],
    ["token whitespace", { accessToken: " synthetic" }],
    ["token trailing newline", { accessToken: "synthetic\n" }],
    ["token header injection", { accessToken: "synthetic\r\nX-Header: value" }],
    ["overlong token", { accessToken: "x".repeat(16_385) }],
    ["display-name sender", { from: "Host <host@example.com>" }],
    [
      "sender header injection",
      { from: "host@example.com\r\nBcc: x@example.com" },
    ],
    ["recipient list", { to: "a@example.com,b@example.com" }],
    ["Unicode recipient", { to: "josé@example.com" }],
    ["Unicode domain", { to: "guest@例え.com" }],
    ["recipient comment", { to: "guest(comment)@example.com" }],
    ["quoted local", { to: '"guest"@example.com' }],
    ["leading space", { to: " guest@example.com" }],
    ["trailing space", { to: "guest@example.com " }],
    ["empty local", { to: "@example.com" }],
    ["double local dot", { to: "a..b@example.com" }],
    ["double at", { to: "a@b@example.com" }],
    ["local above 64", { to: `${"a".repeat(65)}@example.com` }],
    ["domain label above 63", { to: `guest@${"a".repeat(64)}.com` }],
    ["invalid domain label", { to: "guest@-example.com" }],
    ["single-label domain", { to: "guest@localhost" }],
    ["recipient above 254", { to: `${"a".repeat(64)}@${"b".repeat(190)}.com` }],
    ["empty subject", { subject: "" }],
    ["blank subject", { subject: "   " }],
    ["subject above 998", { subject: "s".repeat(999) }],
    ["subject newline", { subject: "Subject\r\nBcc: other@example.com" }],
    ["subject tab", { subject: "Subject\ttab" }],
    ["subject C1 control", { subject: "Subject\u0085control" }],
    ["subject Unicode separator", { subject: "Subject\u2028separator" }],
    ["subject DEL", { subject: "Subject\u007f" }],
    ["subject NUL", { subject: "Subject\0" }],
    ["empty text", { text: "" }],
    ["blank text", { text: "\r\n \t" }],
    ["text above 200k", { text: "x".repeat(200_001) }],
    [
      "non-string text",
      { text: { path: "https://example.invalid/not-fetched" } },
    ],
    ["unwrapped ID", { messageId: "cancellation-1@rosecitystays.com" }],
    ["foreign ID domain", { messageId: "<cancellation-1@example.com>" }],
    ["non-cancellation ID", { messageId: "<unrelated-1@rosecitystays.com>" }],
    [
      "empty cancellation key",
      { messageId: "<cancellation-@rosecitystays.com>" },
    ],
    [
      "ID empty dotted atom",
      { messageId: "<cancellation-1..guest@rosecitystays.com>" },
    ],
    [
      "ID above existing 180-key bound",
      {
        messageId: `<cancellation-${"x".repeat(181 - "cancellation-".length)}@rosecitystays.com>`,
      },
    ],
    [
      "ID injection",
      { messageId: "<cancellation-1@rosecitystays.com>\r\nX: unsafe" },
    ],
    ["ID Unicode", { messageId: "<cancellation-予約@rosecitystays.com>" }],
    [
      "ID Unicode control",
      { messageId: "<cancellation-1\u2029@rosecitystays.com>" },
    ],
  ];

  it.each(invalid)("rejects %s without starting fetch", async (_, changes) => {
    const create = vi.spyOn(nodemailer, "createTransport");
    expectSanitized(await failure({ ...INPUT, ...changes }), INVALID);
    expect(create).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([null, undefined, {}, false, 42])(
    "rejects malformed runtime input %j safely",
    async input => {
      expectSanitized(await failure(input), INVALID);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );

  it("sanitizes throwing input accessors", async () => {
    const input = {
      ...INPUT,
      get to(): string {
        throw new Error(SENSITIVE);
      },
    };
    expectSanitized(await failure(input), INVALID);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("setup failures are safe before any POST", () => {
  it("sanitizes transport initialization failures", async () => {
    vi.spyOn(nodemailer, "createTransport").mockImplementationOnce(() => {
      throw new Error(SENSITIVE);
    });
    expectSanitized(await failure(), SETUP);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sanitizes MIME compilation failures and closes the local transport", async () => {
    const close = vi.fn();
    vi.spyOn(nodemailer, "createTransport").mockReturnValueOnce({
      sendMail: vi.fn().mockRejectedValue(new Error(SENSITIVE)),
      close,
    } as unknown as ReturnType<typeof nodemailer.createTransport>);
    expectSanitized(await failure(), SETUP);
    expect(close).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    { message: "not a MIME buffer", messageId: INPUT.messageId },
    { message: Buffer.alloc(0), messageId: INPUT.messageId },
    { message: Buffer.from("MIME"), messageId: "<changed@example.com>" },
    undefined,
  ])("rejects unusable compiler output (%#)", async result => {
    vi.spyOn(nodemailer, "createTransport").mockReturnValueOnce({
      sendMail: vi.fn().mockResolvedValue(result),
      close: vi.fn(),
    } as unknown as ReturnType<typeof nodemailer.createTransport>);
    expectSanitized(await failure(), SETUP);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("classifies a missing built-in fetch as setup failure", async () => {
    vi.stubGlobal("fetch", undefined);
    expectSanitized(await failure(), SETUP);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("classifies timeout-signal initialization failure before POST", async () => {
    vi.spyOn(AbortSignal, "timeout").mockImplementationOnce(() => {
      throw new Error(SENSITIVE);
    });
    expectSanitized(await failure(), SETUP);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not turn successful provider acceptance into failure when local close throws", async () => {
    const actualCreate = nodemailer.createTransport.bind(nodemailer);
    vi.spyOn(nodemailer, "createTransport").mockImplementationOnce(
      (options: any) => {
        const transport = actualCreate(options);
        vi.spyOn(transport, "close").mockImplementationOnce(() => {
          throw new Error(SENSITIVE);
        });
        return transport;
      }
    );
    await expect(sendGoogleCancellationMessage(INPUT)).resolves.toEqual({
      messageId: INPUT.messageId,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("provider failures never retry or expose sensitive details", () => {
  it.each([400, 401, 403, 404, 409, 422, 429, 499])(
    "HTTP %i is rejected with exactly one POST, no refresh or body inspection",
    async status => {
      const json = vi.fn(() => {
        throw new Error(SENSITIVE);
      });
      const text = vi.fn(() => {
        throw new Error(SENSITIVE);
      });
      fetchMock.mockResolvedValue({ status, redirected: false, json, text });
      expectSanitized(await failure(), REJECTED);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(json).not.toHaveBeenCalled();
      expect(text).not.toHaveBeenCalled();
    }
  );

  it.each([408, 500, 502, 503, 504, 599, 301, 302, 307, 308, 0])(
    "HTTP %i is uncertain with exactly one POST and no body inspection",
    async status => {
      const json = vi.fn(() => {
        throw new Error(SENSITIVE);
      });
      const text = vi.fn(() => {
        throw new Error(SENSITIVE);
      });
      fetchMock.mockResolvedValue({ status, redirected: false, json, text });
      expectSanitized(await failure(), UNCERTAIN);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(json).not.toHaveBeenCalled();
      expect(text).not.toHaveBeenCalled();
    }
  );

  it.each([
    new TypeError(SENSITIVE),
    new DOMException(SENSITIVE, "TimeoutError"),
    new DOMException(SENSITIVE, "AbortError"),
    SENSITIVE,
  ])(
    "network or timeout error is sanitized and never retried (%#)",
    async error => {
      fetchMock.mockRejectedValue(error);
      expectSanitized(await failure(), UNCERTAIN);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it("sets redirect:error and sanitizes a rejected redirect without following it", async () => {
    fetchMock.mockImplementation(async (url, options) => {
      expect(url).toBe(SEND_URL);
      expect(options.redirect).toBe("error");
      throw new TypeError(`fetch failed: unexpected redirect ${SENSITIVE}`);
    });
    expectSanitized(await failure(), UNCERTAIN);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not trust an unexpected followed redirect even with a success ID", async () => {
    const json = vi.fn().mockResolvedValue({ id: "safeId" });
    fetchMock.mockResolvedValue({ status: 200, redirected: true, json });
    expectSanitized(await failure(), UNCERTAIN);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(json).not.toHaveBeenCalled();
  });

  it.each([
    "not JSON private-provider-response",
    "{}",
    "null",
    "[]",
    '{"id":""}',
    '{"id":" "}',
    '{"id":null}',
    '{"id":42}',
    '{"id":"unsafe\\r\\nHeader"}',
    '{"id":"unsafe\\n"}',
    '{"id":"unsafe\\r"}',
    '{"id":"unsafe\\u2028"}',
    '{"id":"../unsafe"}',
    '{"id":"unsafe@example.com"}',
    '{"id":"予約"}',
    JSON.stringify({ id: "x".repeat(257) }),
  ])(
    "malformed or missing success ID remains uncertain, without retry (%#)",
    async body => {
      fetchMock.mockResolvedValue(new Response(body, { status: 200 }));
      expectSanitized(await failure(), UNCERTAIN);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it("HTTP 204 without a provider ID is uncertain", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    expectSanitized(await failure(), UNCERTAIN);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sanitizes response parsing failures after a successful HTTP response", async () => {
    fetchMock.mockResolvedValue({
      status: 200,
      json: vi.fn().mockRejectedValue(new Error(SENSITIVE)),
    });
    expectSanitized(await failure(), UNCERTAIN);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
