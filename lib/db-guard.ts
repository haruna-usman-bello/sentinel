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

/**
 * Why the seed must not run, or null when it may. The seed clears every table,
 * so only a local DATABASE_URL (and DIRECT_URL, when set) passes, unless the
 * shell sets SEED_ALLOW_REMOTE=1. `parsed` is what dotenv read from .env: the
 * Prisma CLI copies .env into the environment, so a .env that defines the flag
 * at all (any case) is refused, whatever `env` says.
 */
export function seedRefusal(
  env: Record<string, string | undefined>,
  parsed: Record<string, string> | undefined,
): string | null {
  if (Object.keys(parsed ?? {}).some((key) => key.toUpperCase() === "SEED_ALLOW_REMOTE")) {
    return "Refusing to seed: SEED_ALLOW_REMOTE is set in a .env file. Set it in the shell only.";
  }
  // dotenv reads these, so a .env could point the seed's config() at another file.
  if (env.DOTENV_PATH !== undefined || env.DOTENV_CONFIG_PATH !== undefined) {
    return "Refusing to seed: DOTENV_PATH or DOTENV_CONFIG_PATH is set. Unset it before seeding.";
  }
  if (env.SEED_ALLOW_REMOTE === "1") return null;
  for (const name of ["DATABASE_URL", "DIRECT_URL"] as const) {
    const url = env[name];
    if (name === "DIRECT_URL" && url === undefined) continue;
    if (!isLocalDatabaseUrl(url ?? "")) {
      return (
        `Refusing to seed: ${name} is not a local database (localhost, 127.0.0.1 or [::1]). ` +
        "The seed clears every table. Set SEED_ALLOW_REMOTE=1 in the shell to seed it anyway."
      );
    }
  }
  return null;
}
