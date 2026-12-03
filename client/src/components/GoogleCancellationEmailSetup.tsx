import React, { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";

const GOOGLE_MAILBOX = "gustavo@rosecitystays.com";
const PRODUCTION_ORIGIN = "https://www.rosecitystays.com";

function googleReturnMessage(search: string): string | null {
  const result = new URLSearchParams(search).get("google_mail");
  switch (result) {
    case "connected":
      return "Google authorization returned successfully. Check the current connection status below; this is not proof of email delivery.";
    case "denied":
      return "Google authorization was not granted. No new connection was confirmed.";
    case "failed":
      return "Google authorization could not be completed. Check setup and try connecting again on the live site.";
    case "invalid":
      return "The Google authorization request was invalid or expired. Start a new connection on the live site.";
    case "forbidden":
      return "Google authorization was not allowed. Use the authorized admin session on the live site and the required mailbox.";
    default:
      return null;
  }
}

export function GoogleCancellationEmailSetup() {
  const status = trpc.cancellations.emailStatus.useQuery(undefined, {
    retry: false,
  });
  const verify = trpc.cancellations.verifyEmailConnection.useMutation({
    retry: false,
    onSuccess: () => status.refetch(),
  });
  const [connecting, setConnecting] = useState(false);
  const connectionInFlight = useRef(false);
  const data = verify.data ?? status.data;
  const verificationFailed =
    verify.isError || (!!verify.data && !verify.data.ready);
  const statusBusy = status.isLoading || status.isPending || status.isFetching;
  const statusAvailable = !!data && !statusBusy && !status.isError;
  const liveSite =
    typeof window !== "undefined" &&
    window.location.origin === PRODUCTION_ORIGIN;
  const returnMessage =
    typeof window !== "undefined"
      ? googleReturnMessage(window.location.search)
      : null;
  const busy = connecting || verify.isPending || statusBusy;
  const canConnect =
    statusAvailable && !!data?.clientConfigured && liveSite && !busy;
  const canVerify =
    statusAvailable && !!data?.clientConfigured && !!data.connected && !busy;
  const verifiedDate =
    data?.verifiedAt != null && Number.isFinite(data.verifiedAt)
      ? new Date(data.verifiedAt)
      : null;
  const verifiedAt =
    verifiedDate && Number.isFinite(verifiedDate.getTime())
      ? verifiedDate.toLocaleString("en-US", {
          timeZone: "America/Chicago",
        })
      : null;

  return (
    <section
      aria-label="Google cancellation email setup"
      className="rounded-lg border border-border bg-background p-4 space-y-3 text-sm"
      aria-busy={!!busy}
    >
      <div className="space-y-1">
        <h2 className="font-semibold">
          Cancellation email · Google connection
        </h2>
        <p className="text-xs text-muted-foreground break-words">
          Sender: {GOOGLE_MAILBOX} · Owner alerts: {GOOGLE_MAILBOX}
        </p>
      </div>

      {returnMessage && (
        <p role="status" className="text-amber-800">
          {returnMessage}
        </p>
      )}
      {(statusBusy || (!data && !status.isError)) && (
        <p role="status">Checking Google email connection…</p>
      )}
      {status.isError && (
        <div role="alert" className="space-y-2 text-red-700">
          <p>
            Could not load Google email connection status. Connection actions
            are unavailable until status can be checked.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!!busy}
            onClick={() => {
              if (!busy) void status.refetch();
            }}
          >
            Retry status
          </Button>
        </div>
      )}

      {statusAvailable && !data.clientConfigured && (
        <div className="space-y-2">
          <p className="font-medium text-amber-800">
            Setup pending — protected Google Client ID and client secret are not
            configured.
          </p>
          <p className="text-xs text-muted-foreground">
            A project administrator must enable the Gmail API in the Google
            Cloud project, configure Google Auth Platform for the organization,
            and create an OAuth client of type Web application. Add the exact
            authorized redirect URI below. Configure the Client ID and client
            secret only in the protected server configuration, never in this
            page or a chat message.
          </p>
          <p className="text-xs text-muted-foreground">
            Use an Internal app for the Rose City Stays Workspace organization
            when available. Do not leave an External app in Testing for
            production; Gmail authorization in that mode is short-lived. Respect
            any organization approval requirements for this specific app and its
            minimal permissions.
          </p>
          <div className="space-y-1 text-xs">
            <p className="font-medium">
              Exact authorized redirect URI (copy this plain text):
            </p>
            <code className="block select-text break-all rounded border border-border bg-muted/40 px-2 py-2">
              {data.redirectUri}
            </code>
          </div>
          <p className="text-xs text-muted-foreground">
            <a
              href="https://console.cloud.google.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2"
            >
              Google Cloud console
            </a>
            {" · "}
            <a
              href="https://developers.google.com/identity/protocols/oauth2/web-server"
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2"
            >
              Web OAuth client and redirect setup
            </a>
            {" · "}
            <a
              href="https://developers.google.com/workspace/gmail/api/auth/scopes"
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2"
            >
              Gmail send-only permission reference
            </a>
          </p>
        </div>
      )}

      {statusAvailable && data.clientConfigured && (
        <div className="space-y-2">
          <p
            role="status"
            className={
              data.ready && !verificationFailed
                ? "font-medium"
                : "font-medium text-amber-800"
            }
          >
            {verificationFailed
              ? "The latest read-only connection check failed. Try Check connection again before reconnecting; readiness is not confirmed yet."
              : data.ready
                ? "Google email credentials are ready for cancellation notifications. You do not need to reconnect for each cancellation."
                : data.connected
                  ? "Google email is connected, but readiness is not confirmed. Try Check connection first."
                  : "Google client configured — mailbox connection is still required."}
          </p>
          {data.ready && !verificationFailed && (
            <p className="text-xs text-muted-foreground">
              If a request still shows an email warning, select Refresh policy
              &amp; refund preview in that request to load a fresh approval
              preview.
            </p>
          )}
          {verifiedAt && (
            <p className="text-xs text-muted-foreground">
              Last successful read-only credential verification: {verifiedAt}{" "}
              Central Time. This is not an inbox delivery check.
            </p>
          )}
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        Sign in to Google as exactly {GOOGLE_MAILBOX}. This connection requests
        Google sending permission (gmail.send) and identity only (openid and
        email), with no inbox-read access.
      </p>
      <p className="text-xs text-muted-foreground">
        Connection is allowed only on https://www.rosecitystays.com. Open the
        live Admin Cancellation Requests page to connect; preview sites cannot
        connect this mailbox.
      </p>
      {!liveSite && (
        <p className="text-xs text-muted-foreground">
          Preview email status is separate from the live website. A missing
          preview connection does not mean the live mailbox is disconnected.
        </p>
      )}

      {data?.clientConfigured && (
        <div className="flex flex-wrap items-center gap-2">
          <details open={!data.connected} className="space-y-2">
            <summary className="cursor-pointer text-xs text-muted-foreground">
              {data.connected
                ? "Advanced: reconnect Google email (optional)"
                : "Connect the approved Google mailbox"}
            </summary>
            <form
              method="POST"
              action="/api/cancellation-email/google/start"
              onSubmit={event => {
                if (!canConnect || connectionInFlight.current) {
                  event.preventDefault();
                  return;
                }
                connectionInFlight.current = true;
                setConnecting(true);
              }}
            >
              <Button type="submit" size="sm" disabled={!canConnect}>
                {connecting
                  ? "Opening Google authorization…"
                  : data.connected
                    ? "Reconnect Google email"
                    : "Connect Google email"}
              </Button>
            </form>
          </details>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!canVerify}
            onClick={() => {
              if (canVerify) verify.mutate();
            }}
          >
            {verify.isPending
              ? "Checking credentials — no email sent…"
              : "Check connection (no email sent)"}
          </Button>
        </div>
      )}
      {verificationFailed && (
        <p role="alert" className="text-red-700">
          Could not verify the Google email connection. No email was sent. A
          previously successful check does not confirm current readiness.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Readiness is a credential check, not proof of delivery. No email is sent
        by connecting or running this read-only check. This panel does not send
        a test email or cancel a reservation.
      </p>
    </section>
  );
}

export default GoogleCancellationEmailSetup;
