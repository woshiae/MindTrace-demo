import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { callQwenJson } from "../lib/ai/qwen";

const resultSchema = z.object({ ok: z.literal(true) });

test("retries truncated Qwen JSON with a larger completion budget", async () => {
  const requestBodies: Array<Record<string, unknown>> = [];
  let callCount = 0;
  const fetchImpl: typeof fetch = async (_input, init) => {
    requestBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    callCount += 1;
    return Response.json(callCount === 1
      ? {
          choices: [{ finish_reason: "length", message: { content: "{\"ok\":" } }],
          usage: { completion_tokens: 1700 },
        }
      : {
          choices: [{ finish_reason: "stop", message: { content: "{\"ok\":true}" } }],
          usage: { completion_tokens: 8 },
        });
  };

  const result = await callQwenJson({
    apiKey: "test-key",
    systemPrompt: "Return JSON.",
    userPrompt: "Analyze this input as JSON.",
    schema: resultSchema,
    maxCompletionTokens: 1700,
    operation: "test_synthesis",
    fetchImpl,
  });

  assert.deepEqual(result, { ok: true });
  assert.equal(requestBodies.length, 2);
  assert.equal(requestBodies[0].max_completion_tokens, 1700);
  assert.equal(requestBodies[1].max_completion_tokens, 3400);
  const secondMessages = requestBodies[1].messages as Array<{ content: string }>;
  assert.match(secondMessages[1].content, /Token 上限/);
});

test("does not retry a non-retryable authentication error", async () => {
  let callCount = 0;
  const fetchImpl: typeof fetch = async () => {
    callCount += 1;
    return new Response("invalid api key", { status: 401 });
  };

  await assert.rejects(
    callQwenJson({
      apiKey: "bad-key",
      systemPrompt: "Return JSON.",
      userPrompt: "Return JSON.",
      schema: resultSchema,
      fetchImpl,
    }),
    /Qwen API 401/,
  );
  assert.equal(callCount, 1);
});
