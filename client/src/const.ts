export { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";

declare global {
  interface Window {
    __ROSE_CITY_PUBLIC_CONFIG__?: { appId: string; oauthPortalUrl: string };
  }
}

// Generate login URL at runtime so redirect URI reflects the current origin.
export const getLoginUrl = () => {
  const oauthPortalUrl = window.__ROSE_CITY_PUBLIC_CONFIG__?.oauthPortalUrl || import.meta.env.VITE_OAUTH_PORTAL_URL;
  const appId = window.__ROSE_CITY_PUBLIC_CONFIG__?.appId || import.meta.env.VITE_APP_ID;
  const redirectUri = `${window.location.origin}/api/oauth/callback`;
  const state = btoa(redirectUri);

  const url = new URL(`${oauthPortalUrl}/app-auth`);
  url.searchParams.set("appId", appId);
  url.searchParams.set("redirectUri", redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("type", "signIn");

  return url.toString();
};
