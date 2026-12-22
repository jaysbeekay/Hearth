import { readFileSync } from "node:fs";
import { getCACertificates } from "node:tls";
import { ProxyAgent, fetch as undiciFetch } from "undici";
import { env, isAiEgressProxyConfigured } from "@/lib/env";
import { assertSafeOutboundUrl } from "@/lib/net/outbound";

// Optional integration point for a local agent-firewall proxy (e.g.
// Pipelock, https://github.com/pipelab-org/pipelock) sitting between Hearth
// and the AI providers it calls for document extraction and the household
// chat assistant. When AI_EGRESS_PROXY_URL is configured, every provider
// request goes out through that proxy as a standard HTTP forward proxy
// (CONNECT for https, absolute-URI requests for plain-http Ollama), so the
// firewall can inspect it before it leaves the network. This complements,
// and doesn't replace, the prompt-level hardening in the extraction prompts
// and the assistant's system prompt.
//
// Pipelock's /fetch endpoint, which this used to target, only accepts GET
// and returns extracted page text, so it can't carry a provider's POST API
// call (#559). Only provider calls use the proxy: the rest of Hearth's
// outbound traffic (price feeds, geocoding, email) is unaffected.
//
// Without AI_EGRESS_PROXY_CA_CERT the proxy only sees the hostname of each
// https call (a CONNECT tunnel). To let it scan request and response
// bodies, enable TLS interception in the proxy and point
// AI_EGRESS_PROXY_CA_CERT at its CA certificate; Hearth then trusts that CA
// for provider calls only, on top of Node's default trust store (bundled
// roots plus NODE_EXTRA_CA_CERTS, and the OS store if Node uses it).

let cachedAgent: ProxyAgent | null = null;

function egressAgent(): ProxyAgent {
  if (cachedAgent) return cachedAgent;
  const caFile = env.aiEgressProxy.caCertFile;
  const ca = caFile ? [...getCACertificates("default"), readFileSync(caFile, "utf8")] : undefined;
  cachedAgent = new ProxyAgent({
    uri: env.aiEgressProxy.url,
    // Plain-http targets (a LAN Ollama) are sent as absolute-URI requests so
    // the proxy reads them in the clear instead of tunnelling them blind.
    proxyTunnel: false,
    ...(ca ? { requestTls: { ca } } : {}),
  });
  return cachedAgent;
}

// Drop-in for fetch() on every outbound AI provider call. With no proxy
// configured it is the global fetch, as before. Callers pass a fixed provider
// endpoint or the admin-configured Ollama URL. Every call goes through the
// same outbound policy as webhooks and ntfy (#167): http(s) only, never a
// cloud metadata address, and no local addresses when
// BLOCK_PRIVATE_NETWORK_TARGETS is set. Throws UnsafeOutboundUrlError
// otherwise.
export async function aiProviderFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const target = await assertSafeOutboundUrl(url);
  // Redirects aren't followed (#709): their target never went through the
  // check above. The provider APIs and Ollama answer without redirecting.
  // Set after the caller's init, so a caller can't turn following back on.
  const guarded: RequestInit = { ...init, redirect: "manual" };
  // False positive (node-ssrf): `target` has just passed assertSafeOutboundUrl.
  if (!isAiEgressProxyConfigured()) return fetch(target, guarded); // nosemgrep
  const res = await undiciFetch(target, {
    ...(guarded as Parameters<typeof undiciFetch>[1]),
    dispatcher: egressAgent(),
  });
  // A firewall block otherwise looks like "the model found nothing", since
  // callers fall back quietly on any non-OK response. Log the host and
  // status (never the body) so the block shows up on Hearth's side too.
  if (isEgressProxyRefusal(res.status)) {
    console.warn(
      `AI egress proxy returned HTTP ${res.status} for ${new URL(target).host}; see the proxy's logs (e.g. docker compose logs pipelock).`,
    );
  }
  return res as unknown as Response;
}

// Statuses that, with the proxy on, most likely came from the proxy itself:
// a block (403), proxy auth (407) or an upstream failure (502).
export function isEgressProxyRefusal(status: number): boolean {
  return status === 403 || status === 407 || status === 502;
}

// For tests: forget the cached agent after changing the proxy env.
export function resetAiEgressAgentForTests() {
  cachedAgent = null;
}
