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

  it.each([
    "API key not valid. Please pass a valid API key.",
    "Your credit balance is too low to access the API.",
    "User location is not supported for the API use.",
    "nope/nope is not a valid model ID",
    "The requested model 'nope' does not exist.",
  ])("is a failure for a 400 about the account or setup: %s", async (message) => {
    answer(400, message);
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
