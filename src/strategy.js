const API_URL = "https://openrouter.ai/api/v1/chat/completions";

const SYSTEM_PROMPT = `You are the analysis model for an educational PAPER-TRADING simulator.
Return exactly one JSON object:
{"action":"HOLD","confidence":0.0,"reason":"short explanation"}
Allowed actions: HOLD, BUY_SOL, SELL_SOL.
Rules:
- Simulation only. Never request or use wallet credentials or suggest real transactions.
- Analyse the supplied price changes, volume and liquidity; do not invent missing data.
- If market data is missing, liquidity is weak, or evidence conflicts, choose HOLD.
- Prefer HOLD over weak or speculative signals.
- Never suggest leverage, borrowing, or other assets.
- Confidence must be from 0 to 1. Keep reason under 180 characters.`;

export function parseProposalContent(content) {
  if (typeof content !== "string" || !content.trim()) throw new Error("Model returned an empty response");
  const cleaned = content.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace < 0 || lastBrace <= firstBrace) throw new Error("Model response did not contain a complete JSON object");
  let parsed;
  try { parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)); }
  catch { throw new Error("Model returned malformed or truncated JSON"); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Model response must be a JSON object");
  if (!["HOLD", "BUY_SOL", "SELL_SOL"].includes(parsed.action)) throw new Error("Model returned an unsupported action");
  const confidence = Number(parsed.confidence);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new Error("Model returned invalid confidence");
  return { action: parsed.action, confidence, reason: String(parsed.reason || "No reason provided").slice(0, 300) };
}

export async function getProposal({ prices, portfolio, config }) {
  const key = process.env.OPENROUTER_API_KEY;
  const model = process.env.OPENROUTER_MODEL || "openrouter/auto";
  if (!key) {
    return {
      action: "HOLD", confidence: 1,
      reason: "OpenRouter API key is not configured; safe fallback is HOLD.",
      ai: { status: "not_configured", provider: "OpenRouter", model, detail: "Add OPENROUTER_API_KEY as a GitHub Actions secret." }
    };
  }

  const market = prices.market || {};
  const prompt = {
    market: {
      asset: "SOL",
      priceUsd: prices.SOL,
      change1hPct: market.change1hPct,
      change24hPct: market.change24hPct,
      volume24hUsd: market.volume24hUsd,
      liquidityUsd: market.liquidityUsd,
      dataSource: market.source || "unknown"
    },
    simulatedPortfolio: {
      cashUsd: Number(portfolio.cashUsd.toFixed(4)),
      sol: Number(portfolio.sol.toFixed(8)),
      equityUsd: Number((portfolio.cashUsd + portfolio.sol * prices.SOL).toFixed(4))
    },
    paperRiskLimits: { maxTradeUsd: config.maxTradeUsd, minConfidence: config.minConfidence, cooldownHours: config.cooldownHours }
  };

  const started = Date.now();
  try {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        "http-referer": "https://github.com/husky-696/solana-ai-paper-agent-Natsu-",
        "x-title": "Natsu Paper Trading Research"
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 350,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: JSON.stringify(prompt) }
        ]
      }),
      signal: AbortSignal.timeout(30000)
    });

    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const providerMessage = body?.error?.message;
      throw new Error(`OpenRouter HTTP ${response.status}${providerMessage ? `: ${String(providerMessage).slice(0, 180)}` : ""}`);
    }
    const choice = body?.choices?.[0];
    if (choice?.finish_reason === "length") throw new Error("Model response hit the token limit");
    const message = choice?.message?.content;
    const content = Array.isArray(message) ? message.map(part => typeof part === "string" ? part : part?.text || "").join("") : message;
    const proposal = parseProposalContent(content);
    return {
      ...proposal,
      ai: {
        status: "connected", provider: "OpenRouter", model: body?.model || model,
        latencyMs: Date.now() - started, usage: body?.usage?.total_tokens ?? null,
        detail: "Model returned a valid proposal."
      }
    };
  } catch (error) {
    console.warn(`OpenRouter request failed; using safe HOLD fallback: ${error.message}`);
    return {
      action: "HOLD", confidence: 1,
      reason: "LLM unavailable; safe HOLD fallback. Check the AI status for the error.",
      ai: { status: "error", provider: "OpenRouter", model, latencyMs: Date.now() - started, detail: String(error.message).slice(0, 220) }
    };
  }
}
