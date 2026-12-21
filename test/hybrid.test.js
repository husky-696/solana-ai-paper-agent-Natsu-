import test from "node:test";
import assert from "node:assert/strict";
import { requestOpenRouterJson } from "../src/openrouter.js";
import { assertPaperOnly } from "../src/execution.js";

const schema = {
  type: "object",
  properties: { action: { type: "string", enum: ["HOLD"] } },
  required: ["action"],
  additionalProperties: false
};

test("OpenRouter client requests strict structured output and validates JSON", async () => {
  let request;
  const result = await requestOpenRouterJson({
    apiKey: "test-key",
    model: "openrouter/auto",
    schemaName: "test_proposal",
    schema,
    messages: [{ role: "user", content: "test" }],
    fetchImpl: async (url, options) => {
      request = { url, body: JSON.parse(options.body) };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          model: "test/provider",
          id: "req_test",
          usage: { total_tokens: 12 },
          choices: [{ finish_reason: "stop", message: { content: '{"action":"HOLD"}' } }]
        })
      };
    }
  });

  assert.equal(request.url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(request.body.response_format.type, "json_schema");
  assert.equal(request.body.response_format.json_schema.strict, true);
  assert.equal(request.body.provider.require_parameters, true);
  assert.deepEqual(result.data, { action: "HOLD" });
  assert.equal(result.model, "test/provider");
});

test("OpenRouter client rejects missing credentials without making a request", async () => {
  await assert.rejects(
    () => requestOpenRouterJson({
      apiKey: "",
      schemaName: "test_proposal",
      schema,
      messages: [{ role: "user", content: "test" }],
      fetchImpl: async () => { throw new Error("Should not be called"); }
    }),
    /OPENROUTER_API_KEY is not configured/
  );
});

test("OpenRouter client rejects truncated and malformed responses", async () => {
  await assert.rejects(
    () => requestOpenRouterJson({
      apiKey: "test-key",
      schemaName: "test_proposal",
      schema,
      messages: [{ role: "user", content: "test" }],
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ finish_reason: "length", message: { content: "" } }] })
      })
    }),
    /token limit/
  );

  await assert.rejects(
    () => requestOpenRouterJson({
      apiKey: "test-key",
      schemaName: "test_proposal",
      schema,
      messages: [{ role: "user", content: "test" }],
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ finish_reason: "stop", message: { content: "not-json" } }] })
      })
    }),
    /invalid JSON/
  );
});

test("Natsu always starts in paper mode and rejects a live-mode request", () => {
  assert.deepEqual(assertPaperOnly({ executionMode: "paper" }, {}), {
    mode: "paper",
    liveEnabled: false,
    adapter: "paper-simulator"
  });
  assert.throws(
    () => assertPaperOnly({ executionMode: "paper" }, { NATSU_EXECUTION_MODE: "live" }),
    /locked to paper mode/
  );
  assert.throws(
    () => assertPaperOnly({ executionMode: "live" }, {}),
    /locked to paper mode/
  );
});
