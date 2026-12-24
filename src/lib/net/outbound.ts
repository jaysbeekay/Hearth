import type { LookupAddress } from "node:dns";
import dns from "node:dns/promises";
import net from "node:net";
import { Agent, fetch as undiciFetch, type RequestInit as UndiciRequestInit, type Response as UndiciResponse } from "undici";

// Guards for outbound requests to destinations an administrator configures:
// webhook endpoints, the ntfy server and the Ollama base URL (#167).
//
// The guiding constraint is that this app is self-hosted and its integrations
// live on the operator's own network. Bare IP addresses and local hostnames
// are first-class, supported destinations, not suspicious ones:
//
//   * https://192.168.1.50:8123        — Home Assistant by LAN IP
//   * https://homeassistant.local:8123 — the webhook form's own placeholder
//   * http://ntfy:80                   — the ntfy service in docker-compose
//   * http://host.docker.internal:11434 and http://localhost:11434 — Ollama
//
// So the policy is narrow on purpose. Only two things are refused outright:
// schemes that aren't HTTP(S), and the cloud instance-metadata addresses,
// which have no legitimate use from this app and are the actual prize in an
// SSRF. Everything else — every private range, loopback, link-local/APIPA,
// carrier-grade NAT, and any hostname at all — is permitted.
//
// Operators who genuinely have no local integrations can set
// BLOCK_PRIVATE_NETWORK_TARGETS=true to refuse local destinations as well.
// It is off by default, because turning it on breaks the setups above.
//
// A name that doesn't resolve is NOT treated as a failure. Resolution is
// advisory here: `.local` names need mDNS, which the Alpine runtime image
// doesn't have, and a service may simply be down when its webhook is saved.
// Refusing those would make the app's own suggested configuration
// unsaveable. An unresolvable host is passed through and fails, if it fails,
// at connect time with an ordinary network error.
//
// safeFetch and aiProviderFetch (src/lib/ai/egressProxy.ts) also check the
// addresses their connection uses (#709, #769), through pinnedFetch: its
// undici Agent resolves the name itself and refuses an address the check
// above would refuse, so a name that answers a permitted address to the check
// and a metadata address to the connection isn't followed.

export class UnsafeOutboundUrlError extends Error {}

// Specific, well-known instance-metadata endpoints. Deliberately an exact-
// match list rather than a range: blocking all of 169.254.0.0/16 would also
// catch APIPA addresses, which are ordinary self-assigned addresses on a real
// network.
const METADATA_ADDRESSES = new Set([
  "169.254.169.254", // AWS, GCP, Azure, DigitalOcean, Hetzner
  "169.254.170.2", // AWS ECS task metadata
  "100.100.100.200", // Alibaba Cloud
  "192.0.0.192", // Oracle Cloud
  "fd00:ec2::254", // AWS IPv6
]);

export type AddressClass = "metadata" | "local" | "public";

function ipv4Parts(address: string): number[] | null {
  if (!net.isIPv4(address)) return null;
  return address.split(".").map(Number);
}

function classifyIpv4(address: string): AddressClass {
  if (METADATA_ADDRESSES.has(address)) return "metadata";

  const parts = ipv4Parts(address);
  if (!parts) return "public";
  const [a, b] = parts;

  if (a === 10) return "local"; // 10/8
  if (a === 127) return "local"; // loopback
  if (a === 172 && b >= 16 && b <= 31) return "local"; // 172.16/12
  if (a === 192 && b === 168) return "local"; // 192.168/16
  if (a === 100 && b >= 64 && b <= 127) return "local"; // 100.64/10 CGNAT, e.g. Tailscale
  if (a === 169 && b === 254) return "local"; // link-local / APIPA
  if (a === 0) return "local"; // 0.0.0.0 — "this host" on some stacks
  if (a >= 224) return "local"; // multicast / reserved — never routable anyway

  return "public";
}

/** The eight 16-bit groups of an IPv6 address, or null if it doesn't parse. */
function ipv6Groups(address: string): number[] | null {
  let text = address;
  const dotted = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const parts = ipv4Parts(dotted[1]);
    if (!parts) return null;
    const tail = [((parts[0] << 8) | parts[1]).toString(16), ((parts[2] << 8) | parts[3]).toString(16)];
    text = text.slice(0, -dotted[1].length) + tail.join(":");
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string) => (part === "" ? [] : part.split(":").map((g) => parseInt(g, 16)));
  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  const fill = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : fill < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? fill : 0).fill(0), ...rest];
  return groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}

const dottedFrom = (high: number, low: number) => [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");

/**
 * The IPv4 address an IPv6 address carries, for the forms a gateway or the
 * kernel turns back into IPv4 (#709): IPv4-mapped ::ffff:0:0/96, SIIT
 * ::ffff:0:0:0/96, IPv4-compatible ::/96, NAT64 64:ff9b::/96 and 6to4
 * 2002::/16. Without this, the metadata list could be sidestepped by
 * spelling its addresses in one of these forms.
 */
function embeddedIpv4(groups: number[]): string | null {
  const zero = (from: number, to: number) => groups.slice(from, to).every((g) => g === 0);
  const [g0, g1, , , , g5, g6, g7] = groups;
  if (zero(0, 5) && g5 === 0xffff) return dottedFrom(g6, g7); // mapped
  if (zero(0, 4) && groups[4] === 0xffff && g5 === 0) return dottedFrom(g6, g7); // SIIT
  if (g0 === 0x64 && g1 === 0xff9b && zero(2, 6)) return dottedFrom(g6, g7); // NAT64
  if (g0 === 0x2002) return dottedFrom(g1, groups[2]); // 6to4
  // IPv4-compatible (deprecated). :: and ::1 are handled as themselves.
  if (zero(0, 6) && (g6 !== 0 || g7 > 1)) return dottedFrom(g6, g7);
  return null;
}

function classifyIpv6(address: string): AddressClass {
  // Strip brackets and any zone index (fe80::1%eth0).
  const lower = address.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  if (METADATA_ADDRESSES.has(lower)) return "metadata";

  // Classify by the embedded IPv4 address, whichever spelling arrives: the
  // dotted form ::ffff:169.254.169.254 is what a person types, and new URL()
  // normalises it to the hex form ::ffff:a9fe:a9fe.
  const groups = ipv6Groups(lower);
  const embedded = groups ? embeddedIpv4(groups) : null;
  if (embedded) return classifyIpv4(embedded);
  // Local-use NAT64 (64:ff9b:1::/48, RFC 8215) is the operator's own
  // translator: never public, and metadata when the usual /96 layout puts a
  // metadata address in the last 32 bits.
  if (groups && groups[0] === 0x64 && groups[1] === 0xff9b && groups[2] === 1) {
    return classifyIpv4(dottedFrom(groups[6], groups[7])) === "metadata" ? "metadata" : "local";
  }

  if (lower === "::" || lower === "::0") return "local"; // unspecified
  if (lower === "::1") return "local"; // loopback
  if (lower.startsWith("fe8") || lower.startsWith("fe9")) return "local"; // link-local
  if (lower.startsWith("fea") || lower.startsWith("feb")) return "local";
  if (lower.startsWith("fc") || lower.startsWith("fd")) return "local"; // unique-local
  if (lower.startsWith("ff")) return "local"; // multicast

  return "public";
}

export function classifyAddress(address: string): AddressClass {
  if (net.isIPv4(address)) return classifyIpv4(address);
  if (net.isIPv6(address)) return classifyIpv6(address);
  // Not an address at all. Nothing to judge — the caller's own resolution
  // step decides whether it goes anywhere.
  return "public";
}

export interface OutboundUrlOptions {
  /**
   * Whether destinations on the operator's own network are permitted.
   * Defaults to true, and to false only when the operator sets
   * BLOCK_PRIVATE_NETWORK_TARGETS=true.
   */
  allowLocal?: boolean;
}

function localAllowedByDefault(): boolean {
  return process.env.BLOCK_PRIVATE_NETWORK_TARGETS !== "true";
}

/**
 * Validates a destination URL. Returns the parsed URL.
 *
 * Rejects only non-HTTP(S) schemes and cloud instance-metadata addresses —
 * plus local destinations when the operator has opted into blocking them.
 * IP-literal hosts and local hostnames are supported destinations.
 */
export async function assertSafeOutboundUrl(
  rawUrl: string,
  options: OutboundUrlOptions = {},
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new UnsafeOutboundUrlError("That doesn't look like a valid URL.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new UnsafeOutboundUrlError("Only http:// and https:// URLs are allowed.");
  }

  const allowLocal = options.allowLocal ?? localAllowedByDefault();
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");

  // An IP literal is judged directly and never looked up — a "hostname" that
  // is already an address must not get a second, different answer.
  const addresses = net.isIP(hostname) ? [hostname] : await resolveQuietly(hostname);

  for (const address of addresses) assertAllowedAddress(parsed.hostname, address, allowLocal);

  return parsed;
}

function assertAllowedAddress(hostname: string, address: string, allowLocal: boolean): void {
  const classification = classifyAddress(address);

  if (classification === "metadata") {
    throw new UnsafeOutboundUrlError(`${hostname} resolves to ${address}, a cloud instance-metadata address.`);
  }

  if (classification === "local" && !allowLocal) {
    throw new UnsafeOutboundUrlError(
      `${hostname} resolves to ${address} on this machine's own network, and ` +
        "BLOCK_PRIVATE_NETWORK_TARGETS is set.",
    );
  }
}

type LookupCallback = (error: Error | null, address: string | LookupAddress[], family?: number) => void;

/**
 * The connection's own DNS lookup (#709): every address the name resolves to
 * is checked as assertSafeOutboundUrl checks them, and the connection goes to
 * the first one, so it can't reach an address the check would refuse.
 */
export function pinnedLookup(allowLocal: boolean) {
  return (hostname: string, options: { all?: boolean }, callback: LookupCallback): void => {
    dns
      .lookup(hostname, { all: true })
      .then((entries) => {
        if (entries.length === 0) throw new Error(`${hostname} didn't resolve to an address.`);
        for (const entry of entries) assertAllowedAddress(hostname, entry.address, allowLocal);
        if (options.all) callback(null, entries);
        else callback(null, entries[0].address, entries[0].family);
      })
      .catch((error: Error) => callback(error, ""));
  };
}

const pinnedAgents = new Map<boolean, Agent>();

function pinnedAgent(allowLocal: boolean): Agent {
  let agent = pinnedAgents.get(allowLocal);
  if (!agent) {
    agent = new Agent({ connect: { lookup: pinnedLookup(allowLocal) } });
    pinnedAgents.set(allowLocal, agent);
  }
  return agent;
}

/**
 * Resolves a hostname, returning an empty list if it can't be resolved.
 *
 * Not being resolvable is not a policy failure — see the note at the top of
 * this file. Callers treat an empty list as "nothing to check".
 */
async function resolveQuietly(hostname: string): Promise<string[]> {
  try {
    const entries = await dns.lookup(hostname, { all: true });
    return entries.map((entry) => entry.address);
  } catch {
    return [];
  }
}

/**
 * The request itself, for a URL that has just passed assertSafeOutboundUrl
 * with the same options. The connection's lookup checks a name's addresses
 * again, but an IP address is never looked up, so only that check covers it.
 */
export async function pinnedFetch(
  url: URL,
  init: UndiciRequestInit,
  options: OutboundUrlOptions = {},
): Promise<UndiciResponse> {
  // A redirect isn't followed (#709): its target never went through the
  // check, so a configured endpoint could bounce the request, body and
  // signature included, to a metadata or LAN address. The 3xx comes back to
  // the caller as a failed response instead.
  // Set after the caller's init, so a caller can't turn following back on.
  // False positive (node-ssrf): `url` has just passed assertSafeOutboundUrl,
  // and this is the guarded fetch the rule asks for.
  // The dispatcher's lookup checks the addresses this connection uses.
  const allowLocal = options.allowLocal ?? localAllowedByDefault();
  return undiciFetch(url, {
    ...init,
    redirect: "manual",
    dispatcher: pinnedAgent(allowLocal),
  }).catch((error: unknown) => {
    // A refusal at connect time arrives as fetch's "fetch failed"; pass on
    // the refusal itself, so callers can say why, as for the check above.
    const cause = error instanceof Error ? error.cause : undefined;
    throw cause instanceof UnsafeOutboundUrlError ? cause : error;
  }); // nosemgrep
}

/** The request options safeFetch passes on. It sets redirect, signal and dispatcher itself. */
export type SafeFetchInit = Pick<UndiciRequestInit, "method" | "headers" | "body" | "redirect">;

export interface SafeFetchOptions extends OutboundUrlOptions {
  timeoutMs?: number;
  /**
   * Caps how much of the response body is read. A configured endpoint that
   * streams indefinitely would otherwise hold memory for as long as it likes.
   */
  maxBytes?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;

/**
 * fetch() with the destination checked first, a hard timeout, and a bounded
 * response body. Returns the response plus the already-read body text, since
 * enforcing the size cap means consuming the stream here. A body over the cap
 * is cut off there, not treated as a failure: the status alone says whether
 * the request was delivered (#709 review).
 */
/** What callers read from a safeFetch reply; the body is read here, capped. */
export interface SafeFetchResponse {
  ok: boolean;
  status: number;
}

export async function safeFetch(
  rawUrl: string,
  init: SafeFetchInit = {},
  options: SafeFetchOptions = {},
): Promise<{ response: SafeFetchResponse; body: string }> {
  const url = await assertSafeOutboundUrl(rawUrl, options);

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await pinnedFetch(url, { ...init, signal: controller.signal }, options);
    const body = await readCapped(response, maxBytes);
    return { response, body };
  } finally {
    clearTimeout(timer);
  }
}

/** How a failed status reads in a delivery log, saying when it was a redirect. */
export function failureMessage(status: number): string {
  return status >= 300 && status < 400 ? `HTTP ${status}: redirects aren't followed` : `HTTP ${status}`;
}

async function readCapped(response: UndiciResponse, maxBytes: number): Promise<string> {
  if (!response.body) return "";

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const room = maxBytes - total;
      if (value.byteLength > room) {
        chunks.push(value.subarray(0, room));
        await reader.cancel();
        break;
      }
      total += value.byteLength;
      chunks.push(value);
    }
  } catch {
    // #725 review: the status already came back and decides the outcome, so
    // a reply that stalls past the timeout or breaks off keeps what arrived
    // instead of turning a delivered request into a failure (and a resend).
    await reader.cancel().catch(() => undefined);
  }

  return Buffer.concat(chunks).toString("utf8");
}
