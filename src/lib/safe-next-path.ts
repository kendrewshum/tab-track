const PLACEHOLDER_ORIGIN = "https://tab-track.invalid";
// Signed-in visitors to these pages are sent on to `next`, so returning to
// them would loop.
const AUTH_PAGES = new Set(["/login", "/signup"]);

/**
 * The page to return to after signing in, or "/" when `value` is not a
 * same-origin relative path. Guards against open redirects such as
 * `//evil.example`, `/\evil.example` and `https://evil.example`. The sign-in
 * and sign-up pages also fall back to "/".
 */
export function safeNextPath(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/")) {
    return "/";
  }
  // Browsers drop tabs and newlines, so "/\t/evil.example" would become
  // "//evil.example".
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    return "/";
  }

  let url: URL;
  try {
    url = new URL(value, PLACEHOLDER_ORIGIN);
  } catch {
    return "/";
  }
  const path = `${url.pathname}${url.search}${url.hash}`;
  // Check the normalized path too: "/.//evil.example" resolves to
  // "//evil.example", which browsers treat as another host. "/\" is
  // protocol-relative as well.
  if (
    url.origin !== PLACEHOLDER_ORIGIN ||
    /^\/[/\\]/.test(value) ||
    /^\/[/\\]/.test(path) ||
    AUTH_PAGES.has(url.pathname.replace(/\/+$/, ""))
  ) {
    return "/";
  }

  return path;
}

/** `path` with `?next=` added, unless the destination is just "/". */
export function withNextPath(path: string, next: string): string {
  return next === "/" ? path : `${path}?next=${encodeURIComponent(next)}`;
}
