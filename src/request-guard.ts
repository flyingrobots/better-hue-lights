/** Endings of names that a stranger cannot point at another machine: this network's own, and Tailscale's. */
const PRIVATE_NAMES = [".local", ".ts.net"];

/**
 * Why the API must not answer this request, or null when it may. There is no login, so this is what keeps a website that is
 * open in the same browser away from the lights.
 */
export function refusal(url: URL, origin: string | null, allowedHosts: readonly string[]): string | null {
  // A site can point its own name at this machine. Its page then has the server's origin, so only the name gives it away.
  if (!isTrustedName(url.hostname, allowedHosts)) {
    return `${url.hostname} is not a name this server answers to. If it is yours, add it to BETTER_HUE_LIGHTS_ALLOWED_HOSTS.`;
  }
  // Browsers name the page's origin on every write. Scripts send none. Only the host counts, because an HTTPS proxy hides the scheme.
  if (origin !== null && hostOf(origin) !== url.host) return "this request came from another website";
  return null;
}

/** The names in `BETTER_HUE_LIGHTS_ALLOWED_HOSTS`, which are separated by commas. */
export function parseAllowedHosts(setting: string | undefined): string[] {
  return (setting ?? "").split(",").map((name) => name.trim().toLowerCase()).filter((name) => name !== "");
}

function isTrustedName(name: string, allowedHosts: readonly string[]): boolean {
  const isAddress = name.startsWith("[") || /^\d+\.\d+\.\d+\.\d+$/.test(name);
  // A name without a dot, such as localhost, cannot be registered.
  return isAddress || !name.includes(".") || PRIVATE_NAMES.some((ending) => name.endsWith(ending)) || allowedHosts.includes(name);
}

function hostOf(origin: string): string | null {
  return URL.canParse(origin) ? new URL(origin).host : null;
}
