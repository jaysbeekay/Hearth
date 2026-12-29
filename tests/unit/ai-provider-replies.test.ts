// #798 — what each document provider's reply means: text or "" is a final
// answer that the Inbox saves, null is a failure that it tries again.
import { beforeEach, describe, expect, it, vi } from "vitest";

const providerFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/egressProxy", () => ({ aiProviderFetch: providerFetch }));
vi.mock("@/lib/appSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/appSettings")>()),
  getOllamaConfig: async () => ({ baseUrl: "http://ollama.test", model: "m" }),
}));

import { callAnthropic } from "@/lib/ai/providers/anthropic";
import { callGemini } from "@/lib/ai/providers/gemini";
import { callOllama } from "@/lib/ai/providers/ollama";
import { callOpenAi } from "@/lib/ai/providers/openai";
import { callOpenRouter } from "@/lib/ai/providers/openrouter";
import { PROVIDER_TIMEOUT_MS } from "@/lib/ai/providers/types";

const PROVIDERS = [
  ["Anthropic", callAnthropic, { content: [{ type: "text", text: "{}" }] }, { content: [] }],
  ["Gemini", callGemini, { candidates: [{ content: { parts: [{ text: "{}" }] } }] }, { promptFeedback: { blockReason: "OTHER" } }],
  ["OpenAI", callOpenAi, { output: [{ content: [{ type: "output_text", text: "{}" }] }] }, { output: [] }],
  ["OpenRouter", callOpenRouter, { choices: [{ message: { content: "{}" } }] }, { choices: [{ message: {} }] }],
  ["Ollama", callOllama, { response: "{}" }, { response: "" }],
] as const;

const params = { apiKey: "test-key", model: "m", buffer: Buffer.from("x"), mimeType: "image/png", prompt: "p" };
const answer = (status: number, message = "") =>
  providerFetch.mockImplementation(async () => Response.json({ error: { message } }, { status }));

beforeEach(() => void providerFetch.mockReset());

describe.each(PROVIDERS)("%s's reply (#798)", (_, call, full, empty) => {
  it("is final when it answers, even with nothing", async () => {
    providerFetch.mockResolvedValueOnce(Response.json(full)).mockResolvedValueOnce(Response.json(empty));
    expect(await call(params)).toBe("{}");
    expect(await call(params)).toBe("");
  });

  it.each([400, 413, 415, 422])("is final when it rejects the file (%i)", async (status) => {
    answer(status, "Could not process image");
    expect(await call(params)).toBe("");
  });

  it.each([401, 402, 403, 404, 407, 408, 429, 500, 502, 503, 529])("is a failure for %i", async (status) => {
    answer(status);
    expect(await call(params)).toBeNull();
  });

  it("is a failure when it can't be reached, or the body isn't an answer", async () => {
    providerFetch.mockRejectedValueOnce(new Error("timeout"));
    expect(await call(params)).toBeNull();
    answer(200, "upstream failed");
    expect(await call(params)).toBeNull();
    providerFetch.mockResolvedValueOnce(new Response("<html>"));
    expect(await call(params)).toBeNull();
  });

  it("is a failure at the timeout when an error's body never arrives", async () => {
    vi.useFakeTimers();
    try {
      providerFetch.mockImplementation(async (_url: string, init: RequestInit) => {
        const body = new ReadableStream({
          start: (controller) => init.signal!.addEventListener("abort", () => controller.error(new Error("aborted"))),
        });
        return new Response(body, { status: 500 });
      });
      const settled = vi.fn();
      void call(params).then(settled, settled);
      await vi.advanceTimersByTimeAsync(PROVIDER_TIMEOUT_MS);
      expect(settled).toHaveBeenCalledWith(null);
    } finally {
      vi.useRealTimers();
    }
  });
});

it("counts an answer that broke off with an error as a failure", async () => {
  providerFetch.mockResolvedValueOnce(Response.json({ choices: [{ error: { code: 502 }, message: { content: "" } }] }));
  expect(await callOpenRouter(params)).toBeNull();
  providerFetch.mockResolvedValueOnce(Response.json({ status: "failed", output: [] }));
  expect(await callOpenAi(params)).toBeNull();
});

it("doesn't call Ollama about a PDF", async () => {
  expect(await callOllama({ ...params, mimeType: "application/pdf" })).toBeUndefined();
  expect(providerFetch).not.toHaveBeenCalled();
});

// The errors each provider documents that its status alone doesn't settle.
describe("an error whose status isn't enough (#798)", () => {
  const reply = async (call: typeof callGemini, status: number, error: object) => {
    providerFetch.mockResolvedValueOnce(Response.json({ error }, { status }));
    return call(params);
  };

  it("tries again after a 400 about the key, the billing or a spend limit", async () => {
    const invalidKey = { status: "INVALID_ARGUMENT", message: "API key not valid.", details: [{ reason: "API_KEY_INVALID" }] };
    expect(await reply(callGemini, 400, invalidKey)).toBeNull();
    expect(await reply(callGemini, 400, { status: "FAILED_PRECONDITION", message: "Enable billing." })).toBeNull();
    for (const message of [
      "You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.",
      "You have reached your specified workspace API usage limits.",
    ]) {
      expect(await reply(callAnthropic, 400, { type: "invalid_request_error", message })).toBeNull();
    }
  });

  it("doesn't send a file again that the content policy or the model refused", async () => {
    expect(await reply(callOpenRouter, 403, { code: 403, metadata: { error_type: "content_policy_violation" } })).toBe("");
    expect(await reply(callOpenRouter, 403, { code: 403, metadata: { error_type: "refusal" } })).toBe("");
    expect(await reply(callOpenRouter, 403, { code: 403, metadata: { reasons: ["x"], flagged_input: "x" } })).toBe("");
    expect(await reply(callOpenAi, 403, { code: "misalignment_policy_violation" })).toBe("");
    expect(await reply(callOpenRouter, 404, { code: 404, message: "No endpoints found that support image input" })).toBe("");
    expect(await reply(callOpenRouter, 403, { code: 403, metadata: { error_type: "permission_denied" } })).toBeNull();
  });

  it("goes by the code of an OpenRouter error that came with a 200", async () => {
    const invalidImage = { code: 400, metadata: { error_type: "invalid_image" } };
    expect(await reply(callOpenRouter, 200, invalidImage)).toBe("");
    expect(await reply(callOpenRouter, 200, { code: 502, message: "Provider returned error" })).toBeNull();
    providerFetch.mockResolvedValueOnce(Response.json({ choices: [{ error: invalidImage, message: { content: "" } }] }));
    expect(await callOpenRouter(params)).toBe("");
  });

  it("doesn't send a file again after a 400 it can't place", async () => {
    expect(await reply(callAnthropic, 400, { type: "invalid_request_error", message: "Something new." })).toBe("");
  });
});
