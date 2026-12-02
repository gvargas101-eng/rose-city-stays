# Google authorization for cancellation email

Owner-approved December 2, 2026: replace the blocked app-password setup with Google authorization for gustavo@rosecitystays.com. Keep this exact mailbox as both From and owner alert recipient. Preserve existing admin login, guest request-only intake, explicit cancellation approval, all financial safeguards, truthful independent email outcomes, and no automatic retry of uncertain sending.

## Implementation

Add an owner-only email setup panel to the existing cancellation request page. It describes Google Cloud setup, displays connection/readiness status without tokens, and provides an explicit Connect/Reconnect Google action after protected OAuth client credentials are configured. Google Cloud project must enable Gmail API and use a Web application OAuth client with the exact production callback. Prefer an Internal application owned by the Rose City Stays Workspace organization; respect any administrator restrictions. Do not leave an External app in Testing for production because Gmail refresh tokens in that mode expire after seven days.

Use the official Google authentication library, authorization-code flow with PKCE, random state/nonce, short-lived HttpOnly browser binding, durable single-use challenge, exact callback, same initiating authenticated admin session and verified Google ID token. Request only openid, email identity, and gmail.send; no inbox-read, deletion, full-mail scope or domain-wide delegation. Fail closed on wrong mailbox, missing refresh token, missing sending scope, expired/replayed state, changed client, or failed token verification.

Use dedicated private keys in the existing site_settings store, encrypted with authenticated encryption under a domain-separated key derived from the protected OAuth client secret. Separate production/development records. Hide and block private keys in the generic settings APIs. Store only encrypted OAuth state and connection tokens; no secret or raw provider error in the UI, source, logs or responses. Configuration needs protected CANCELLATION_GOOGLE_CLIENT_ID and CANCELLATION_GOOGLE_CLIENT_SECRET only; no ordinary Google password. Changing credentials invalidates the old encrypted connection and requires explicit reconnect.

Add a Gmail API MIME/base64url sending adapter with a single bounded send POST. Preserve stable notification Message-ID and require explicit API acceptance. No network retry or fallback after an attempted send. Keep the SMTP adapter for legacy use only when no Google credentials are selected; Google readiness must require a verified saved connection, never just credential presence. Update existing configuration callers to await readiness. Recoverable failed token refresh and uncertain send status remain separate from reservation/refund completion.

## Structure and existing design

- server/cancellation-google-email.ts: owner-only authorization, encrypted private storage, verified refresh and status.
- server/cancellation-google-api.ts: Gmail send-only transport.
- server/cancellation-email.ts: dispatch without changing templates.
- server/routers/cancellations.ts and server/\_core/index.ts: admin status / read-only verification and fixed OAuth endpoints.
- client/src/components/GoogleCancellationEmailSetup.tsx: compact panel reusing existing typography, borders, status text and buttons; no redesign.
- Existing cancellation preview/worker and generic settings API: readiness and private-store boundary integration.
- Focused synthetic tests, existing regressions, guide/TODO updates. No real cancellation/refund/deposit action or guest email for testing. Final activation awaits owner-provided protected Google client credentials and interactive consent.

## Verified provider references

- https://developers.google.com/workspace/gmail/api/auth/scopes — gmail.send is send-only; identity scopes used only to pin the authorized mailbox.
- https://developers.google.com/identity/protocols/oauth2/web-server — fixed redirect matching, state/browser binding, offline access and authorization code flow.
- https://developers.google.com/workspace/gmail/api/guides/sending — RFC2822 MIME/base64url raw payload to users.messages.send.
- https://developers.google.com/identity/protocols/oauth2 — External Testing refresh tokens with Gmail scope expire after seven days; refresh may fail after revocation/password/policy changes.
- https://developers.google.com/workspace/guides/configure-oauth-consent — Google Auth Platform Branding/Get Started, Audience, contact and Data Access; Internal organization apps do not require the external sensitive-scope review.
- https://developers.google.com/workspace/guides/create-credentials — Google Auth Platform → Clients → Create Client → Web application; server-side authorized redirect URI.
