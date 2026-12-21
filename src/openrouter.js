const API_URL = "https://openrouter.ai/api/v1/chat/completions";

function extractContent(message) {
  const value = message?.content;
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.map(part => typeof part === "string" ? part : part?.text || "").join("").trim();
  return "";
}

export async function requestOpenRouterJson({
  messages, schemaName, schema, maxTokens = 400, temperature = 0.1,
  apiKey = process.env.OPENROUTER_API_KEY,
  model = process.env.OPENROUTER_MODEL || "openrouter/auto",
  fetchImpl = fetch
}) {
  if (!apiKey) throw new Error("OPENROUTER_API_KEY is not configured");
  if (!Array.isArray(messages) || !messages.length) throw new Error("OpenRouter messages are required");
  if (!schemaName || !schema || typeof schema !== "object") throw new Error("A JSON response schema is required");
  const started = Date.now();
  const response = await fetchImpl(API_URL, {
    method: "POST",
    headers: {
      authorization: "Bearer " + apiKey,
      "content-type": "application/json",
      "http-referer": "https://github.com/husky-696/solana-ai-paper-agent-Natsu-",
      "x-title": "Natsu Paper Research"
    },
    body: JSON.stringify({
      model, temperature, max_tokens: maxTokens,
      provider: { require_parameters: true },
      response_format: { type: "json_schema", json_schema: { name: schemaName, strict: true, schema } },
      messages
    }),
    signal: AbortSignal.timeout(30000)
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error("OpenRouter HTTP " + response.status + ": " + String(body?.error?.message || "Provider request failed").slice(0, 180));
  const choice = body?.choices?.[0];
  if (choice?.finish_reason === "length") throw new Error("OpenRouter response hit the token limit");
  if (choice?.finish_reason === "content_filter") throw new Error("OpenRouter response was filtered");
  const content = extractContent(choice?.message);
  if (!content) throw new Error("OpenRouter returned an empty structured response");
  let data;
  try { data = JSON.parse(content); } catch { throw new Error("OpenRouter returned invalid JSON despite structured-output mode"); }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("OpenRouter response must be a JSON object");
  return { data, model: body?.model || model, latencyMs: Date.now() - started, usage: body?.usage?.total_tokens ?? null, requestId: body?.id || null };
}
