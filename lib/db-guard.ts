/** Hostnames as `new URL().hostname` returns them for a postgres URL. */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** True only for this machine, by exact `new URL().hostname`, so `localhost.evil.com` fails. */
export function isLocalHostname(hostname: string): boolean {
  return LOCAL_HOSTS.has(hostname);
}

/**
 * True only for a database URL that points at this machine. Exact hostname
 * match, so `localhost.evil.com` fails. A `host` or `hostaddr` query parameter
 * is refused because node-postgres would connect there instead.
 */
export function isLocalDatabaseUrl(url: string): boolean {
  // URL strips edge whitespace and control characters, but node-postgres may not.
  if (url !== url.trim() || /[\u0000-\u001f\u007f]/.test(url)) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    isLocalHostname(parsed.hostname) &&
    !parsed.searchParams.has("host") &&
    !parsed.searchParams.has("hostaddr")
  );
}
