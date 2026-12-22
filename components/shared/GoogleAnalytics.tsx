import Script from "next/script"
import { GOOGLE_ADS_ACCOUNT_ID } from "@/lib/google-ads-tag"

/**
 * Loads gtag.js once and configures both the GA4 measurement (if
 * NEXT_PUBLIC_GA_MEASUREMENT_ID is set) and the Google Ads conversion
 * account. A single gtag.js script handles both.
 *
 * Google never sees an admin address. gtag sends the page's full address on
 * every page view, the previous page's on the next one, and an in-app move
 * counts as a page view, so not rendering this on /admin is not enough. The
 * snippet decides once per full page load:
 *  - it does not load at all when the page, the page we came from, or the
 *    sign-in page's return address (?callbackUrl=) is an admin page;
 *  - once loaded, it stops the first time the window is on an admin page, and
 *    stays stopped until the next full page load. Two switches, both needed:
 *    Google's own `ga-disable-<id>` (read by GA4 before each send, including
 *    its automatic page views; the Ads tag ignores it) and our `gtag()`
 *    dropping every call, which is how conversions and events reach Ads.
 */
export function googleTagSnippet(ids: string[]): string {
  return `(function () {
  var ids = ${JSON.stringify(ids)};
  function isAdmin(path) { return path === "/admin" || path.indexOf("/admin/") === 0; }
  function isPrivate(href) {
    try {
      var u = new URL(href, location.href);
      if (u.origin !== location.origin) return false;
      var back = u.searchParams.get("callbackUrl");
      return isAdmin(u.pathname) || (back !== null && isAdmin(new URL(back, location.origin).pathname));
    } catch (e) {
      return true;
    }
  }
  if (isPrivate(location.href) || (document.referrer && isPrivate(document.referrer))) return;
  var off = false;
  function stopped() { return (off = off || isPrivate(location.href)); }
  // Check on every address change, so the stop never waits for a send to read it.
  ["pushState", "replaceState"].forEach(function (k) {
    var orig = history[k];
    history[k] = function () { var r = orig.apply(this, arguments); stopped(); return r; };
  });
  window.addEventListener("popstate", stopped);
  ids.forEach(function (id) {
    Object.defineProperty(window, "ga-disable-" + id, { configurable: true, get: stopped });
  });
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { if (!stopped()) window.dataLayer.push(arguments); };
  window.gtag("js", new Date());
  ids.forEach(function (id) { window.gtag("config", id); });
  var s = document.createElement("script");
  s.async = true;
  s.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(ids[0]);
  document.head.appendChild(s);
})();`
}

/** Renders nothing when neither GA nor Google Ads is configured. */
export function GoogleAnalytics() {
  const ids = [process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID, GOOGLE_ADS_ACCOUNT_ID].filter((id): id is string => !!id)
  if (ids.length === 0) return null
  return (
    <Script id="google-analytics" strategy="afterInteractive">
      {googleTagSnippet(ids)}
    </Script>
  )
}
