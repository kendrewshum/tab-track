const PLACEHOLDER_ORIGIN = "https://tab-track.invalid";

/**
 * The page to return to after signing in, or "/" when `value` is not a
 * same-origin relative path. Guards against open redirects such as
 * `//evil.example`, `/\evil.example` and `https://evil.example`.
 */
export function safeNextPath(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/")) {
    return "/";
  }
  // Browsers treat "//" and "/\" as protocol-relative, and drop tabs and
  // newlines, so "/\t/evil.example" would become "//evil.example".
  if (/^\/[/\\]/.test(value) || /[\u0000-\u001f\u007f]/.test(value)) {
    return "/";
  }

  let url: URL;
  try {
    url = new URL(value, PLACEHOLDER_ORIGIN);
  } catch {
    return "/";
  }
  if (url.origin !== PLACEHOLDER_ORIGIN) {
    return "/";
  }

  return `${url.pathname}${url.search}${url.hash}`;
}

/** `path` with `?next=` added, unless the destination is just "/". */
export function withNextPath(path: string, next: string): string {
  return next === "/" ? path : `${path}?next=${encodeURIComponent(next)}`;
}
