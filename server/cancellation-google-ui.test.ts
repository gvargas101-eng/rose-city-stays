import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tree: null as any,
  query: vi.fn(),
  mutation: vi.fn(),
  status: {
    data: undefined as any,
    isLoading: false,
    isPending: false,
    isFetching: false,
    isError: false,
    error: null as Error | null,
    refetch: vi.fn(),
  },
  verify: {
    mutate: vi.fn(),
    data: undefined as any,
    isPending: false,
    isError: false,
    error: null as Error | null,
  },
}));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    cancellations: {
      emailStatus: {
        useQuery: (...args: unknown[]) => {
          mocks.query(...args);
          return mocks.status;
        },
      },
      verifyEmailConnection: {
        useMutation: (options: unknown) => {
          mocks.mutation(options);
          return mocks.verify;
        },
      },
    },
  },
}));

import { GoogleCancellationEmailSetup } from "../client/src/components/GoogleCancellationEmailSetup";

const mailbox = "gustavo@rosecitystays.com";
const productionOrigin = "https://www.rosecitystays.com";
const redirectUri =
  "https://www.rosecitystays.com/api/cancellation-email/google/callback";
const configuredStatus = () => ({
  clientConfigured: true,
  connected: false,
  ready: false,
  mailbox,
  ownerEmail: mailbox,
  redirectUri,
  reason: "Connection required",
  verifiedAt: null as number | null,
});

function render() {
  function Wrapper() {
    mocks.tree = GoogleCancellationEmailSetup();
    return mocks.tree;
  }
  return renderToStaticMarkup(React.createElement(Wrapper));
}

function elements(...args: any[]): any[] {
  const node = args.length ? args[0] : mocks.tree;
  if (Array.isArray(node)) return node.flatMap(child => elements(child));
  if (!React.isValidElement(node)) return [];
  return [node, ...elements((node.props as any).children)];
}

const button = (text: string) =>
  elements().find(node => node.props.children === text);
const form = () => elements().find(node => node.type === "form");
const stubLocation = (origin = productionOrigin, search = "") =>
  vi.stubGlobal("window", { location: { origin, search } });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tree = null;
  mocks.status.data = configuredStatus();
  mocks.status.isLoading = false;
  mocks.status.isPending = false;
  mocks.status.isFetching = false;
  mocks.status.isError = false;
  mocks.status.error = null;
  mocks.verify.data = undefined;
  mocks.verify.isPending = false;
  mocks.verify.isError = false;
  mocks.verify.error = null;
  stubLocation();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Google cancellation email setup UI", () => {
  it("shows pending protected-client setup and a plain-text exact redirect without credential inputs", () => {
    mocks.status.data = {
      ...configuredStatus(),
      clientConfigured: false,
    };
    const html = render();
    for (const text of [
      "Setup pending",
      "protected Google Client ID and client secret",
      "Gmail API",
      "Google Auth Platform",
      "Web application",
      "Exact authorized redirect URI",
      redirectUri,
      "Internal app",
      "External app in Testing",
    ]) {
      expect(html).toContain(text);
    }
    const code = elements().find(node => node.type === "code");
    expect(code.props.children).toBe(redirectUri);
    expect(elements().filter(node => node.type === "input")).toHaveLength(0);
    expect(elements().filter(node => node.type === "textarea")).toHaveLength(0);
    expect(form()).toBeUndefined();
    expect(html).not.toMatch(/app.password|trusted app|type="password"/i);
    const links = elements()
      .filter(node => node.type === "a")
      .map(node => node.props.href);
    expect(links).toEqual([
      "https://console.cloud.google.com/",
      "https://developers.google.com/identity/protocols/oauth2/web-server",
      "https://developers.google.com/workspace/gmail/api/auth/scopes",
    ]);
  });

  it("uses the exact native POST endpoint on production and does not expose credential or token fields", () => {
    const html = render();
    expect(mocks.query).toHaveBeenCalledWith(undefined, { retry: false });
    expect(form().props.method).toBe("POST");
    expect(form().props.action).toBe("/api/cancellation-email/google/start");
    expect(html).toContain(
      '<form action="/api/cancellation-email/google/start" method="POST">'
    );
    expect(button("Connect Google email").props.type).toBe("submit");
    expect(button("Connect Google email").props.disabled).toBe(false);
    expect(elements().filter(node => node.type === "input")).toHaveLength(0);
    expect(html).not.toMatch(
      /name="(?:token|code|secret|client_secret|password)"/i
    );
    expect(html).toContain(`Sender: ${mailbox}`);
    expect(html).toContain(`Owner alerts: ${mailbox}`);
    expect(html).toContain(`Sign in to Google as exactly ${mailbox}`);
    expect(html).toContain("gmail.send");
    expect(html).toContain("openid and email");
    expect(html).toContain("no inbox-read access");
    expect(mocks.verify.mutate).not.toHaveBeenCalled();
  });

  it("allows only one native authorization submission while opening Google", () => {
    render();
    const preventDefault = vi.fn();
    const submit = form().props.onSubmit;
    submit({ preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    submit({ preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(mocks.verify.mutate).not.toHaveBeenCalled();
  });

  it.each([
    "https://preview.example.com",
    "http://www.rosecitystays.com",
    "https://rosecitystays.com",
    "https://www.rosecitystays.com.evil.example",
  ])(
    "does not enable connection from %s or construct preview links",
    origin => {
      stubLocation(origin);
      const html = render();
      expect(button("Connect Google email").props.disabled).toBe(true);
      const preventDefault = vi.fn();
      form().props.onSubmit({ preventDefault });
      expect(preventDefault).toHaveBeenCalledOnce();
      expect(html).toContain("live Admin Cancellation Requests page");
      expect(html).not.toContain(`href="${origin}`);
      expect(form().props.action).toBe("/api/cancellation-email/google/start");
    }
  );

  it("renders safely without window and leaves connection disabled", () => {
    vi.stubGlobal("window", undefined);
    expect(render()).toContain("Cancellation email");
    expect(button("Connect Google email").props.disabled).toBe(true);
  });

  it("reports connected readiness and verification time without claiming inbox delivery", () => {
    mocks.status.data = {
      ...configuredStatus(),
      connected: true,
      ready: true,
      verifiedAt: Date.UTC(2026, 11, 2, 18, 30),
    };
    const html = render();
    expect(html).toContain("credentials are ready");
    expect(html).toContain("Last successful read-only credential verification");
    expect(html).toContain("Central Time");
    expect(html).toContain("not an inbox delivery check");
    expect(html).toContain("not proof of delivery");
    expect(html).toContain("No email is sent");
    expect(button("Reconnect Google email").props.disabled).toBe(false);
    expect(button("Check connection (no email sent)").props.disabled).toBe(
      false
    );
    expect(mocks.verify.mutate).not.toHaveBeenCalled();
  });

  it("requires an explicit read-only verification action with retries off and refetches status on success", () => {
    // A failed live check must not be cleared by merely refetching saved status.
    mocks.status.data.connected = true;
    const html = render();
    expect(html).toContain("readiness is not confirmed");
    const options = mocks.mutation.mock.calls.at(-1)![0];
    expect(options.retry).toBe(false);
    expect(mocks.verify.mutate).not.toHaveBeenCalled();
    button("Check connection (no email sent)").props.onClick();
    expect(mocks.verify.mutate).toHaveBeenCalledWith();
    options.onSuccess();
    expect(mocks.status.refetch).toHaveBeenCalledOnce();
  });

  it("keeps reconnect optional for an already connected mailbox and explains how to refresh an old preview", () => {
    mocks.status.data = { ...configuredStatus(), connected: true, ready: true };
    const html = render();
    expect(html).toContain("do not need to reconnect for each cancellation");
    expect(html).toContain("Refresh policy");
    expect(html).toContain("refund preview");
    expect(elements().find(node => node.type === "details").props.open).toBe(
      false
    );
    expect(html).toContain("reconnect Google email (optional)");
    expect(mocks.verify.mutate).not.toHaveBeenCalled();
  });

  it("distinguishes preview email status from the live connection", () => {
    stubLocation("https://preview.example.com");
    expect(render()).toContain(
      "does not mean the live mailbox is disconnected"
    );
    expect(button("Connect Google email").props.disabled).toBe(true);
  });

  it.each(["isLoading", "isPending", "isFetching"] as const)(
    "disables actions and shows loading while status %s, even with cached data",
    field => {
      mocks.status.data.connected = true;
      mocks.status[field] = true;
      expect(render()).toContain("Checking Google email connection");
      expect(button("Reconnect Google email").props.disabled).toBe(true);
      expect(button("Check connection (no email sent)").props.disabled).toBe(
        true
      );
      const preventDefault = vi.fn();
      form().props.onSubmit({ preventDefault });
      expect(preventDefault).toHaveBeenCalledOnce();
      button("Check connection (no email sent)").props.onClick();
      expect(mocks.verify.mutate).not.toHaveBeenCalled();
    }
  );

  it("shows generic status errors, never enables a cached connection, and permits a status retry", () => {
    mocks.status.isError = true;
    mocks.status.error = new Error("private provider details: refresh_token");
    mocks.status.data.connected = true;
    mocks.status.data.ready = true;
    const html = render();
    expect(html).toContain("Could not load Google email connection status");
    expect(html).toContain('role="alert"');
    expect(html).not.toContain("private provider details");
    expect(html).not.toContain("credentials are ready");
    expect(button("Reconnect Google email").props.disabled).toBe(true);
    expect(button("Check connection (no email sent)").props.disabled).toBe(
      true
    );
    button("Retry status").props.onClick();
    expect(mocks.status.refetch).toHaveBeenCalledOnce();
    expect(mocks.verify.mutate).not.toHaveBeenCalled();
  });

  it("shows initial loading and initial errors without an enabled connect form", () => {
    mocks.status.data = undefined;
    mocks.status.isLoading = true;
    expect(render()).toContain("Checking Google email connection");
    expect(form()).toBeUndefined();
    mocks.status.isLoading = false;
    mocks.status.isError = true;
    expect(render()).toContain("Could not load Google email connection status");
    expect(form()).toBeUndefined();
  });

  it("disables both actions during verification and displays failure without leaking provider errors or stale readiness", () => {
    mocks.status.data.connected = true;
    mocks.status.data.ready = true;
    mocks.verify.isPending = true;
    expect(render()).toContain("Checking credentials — no email sent");
    expect(button("Reconnect Google email").props.disabled).toBe(true);
    expect(button("Checking credentials — no email sent…").props.disabled).toBe(
      true
    );
    mocks.verify.isPending = false;
    mocks.verify.isError = true;
    mocks.verify.error = new Error("secret provider response");
    const html = render();
    expect(html).toContain("latest read-only connection check failed");
    expect(html).toContain("No email was sent");
    expect(html).not.toContain("credentials are ready");
    expect(html).not.toContain("secret provider response");
  });

  it("keeps a resolved ready=false live check visible over saved ready=true data", () => {
    mocks.status.data.connected = true;
    mocks.status.data.ready = true;
    mocks.verify.data = { ...mocks.status.data, ready: false };
    const html = render();
    expect(html).toContain("latest read-only connection check failed");
    expect(html).toContain("No email was sent");
    expect(html).not.toContain("credentials are ready");
    expect(button("Reconnect Google email").props.disabled).toBe(false);
    expect(button("Check connection (no email sent)").props.disabled).toBe(
      false
    );
    mocks.verify.data.ready = true;
    expect(render()).toContain("credentials are ready");
  });

  it.each([
    ["connected", "Google authorization returned successfully"],
    ["denied", "Google authorization was not granted"],
    ["failed", "Google authorization could not be completed"],
    ["invalid", "invalid or expired"],
    ["forbidden", "Google authorization was not allowed"],
  ])(
    "displays a fixed safe return message for %s without making readiness assumptions",
    (result, text) => {
      stubLocation(
        productionOrigin,
        `?google_mail=${result}&error=private-provider-detail&token=secret-token`
      );
      mocks.status.data.reason = "private status reason";
      const html = render();
      expect(html).toContain(text);
      expect(html).toContain("mailbox connection is still required");
      expect(html).not.toContain("credentials are ready");
      expect(html).not.toContain("private-provider-detail");
      expect(html).not.toContain("secret-token");
      expect(html).not.toContain("private status reason");
      expect(mocks.verify.mutate).not.toHaveBeenCalled();
    }
  );

  it("ignores arbitrary OAuth return values and does not reflect query content", () => {
    stubLocation(
      productionOrigin,
      "?google_mail=%3Cscript%3Eprivate-query-content%3C%2Fscript%3E"
    );
    const html = render();
    expect(html).not.toContain("private-query-content");
    expect(html).not.toContain("Google authorization returned successfully");
    expect(elements().filter(node => node.type === "input")).toHaveLength(0);
    expect(mocks.verify.mutate).not.toHaveBeenCalled();
  });
});
