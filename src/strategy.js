import { requestOpenRouterJson } from "./openrouter.js";

const SYSTEM_PROMPT = "You are Natsu market analyst for an educational PAPER-TRADING simulator. Evaluate short-horizon opportunities over the next 1–3 hours using only the supplied SOL market snapshot and simulated portfolio. Use only supplied facts; never invent missing prices, indicators or events. If data is missing, stale, weak or contradictory, choose HOLD. Prefer HOLD over weak signals and never force a trade. Never request wallet credentials or suggest real transactions, leverage or borrowing. Explain the main evidence and uncertainty briefly.";

const SOL_PROPOSAL_SCHEMA = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["HOLD", "BUY_SOL", "SELL_SOL"] },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    reason: { type: "string", maxLength: 180 }
  },
  required: ["action", "confidence", "reason"],
  additionalProperties: false
};

export function parseProposalContent(content) {
  if (typeof content !== "string" || !content.trim()) throw new Error("Model returned an empty response");
  const fence = String.fromCharCode(96).repeat(3);
  const cleaned = content.replace(new RegExp("^" + fence + "(?:json)?\\s*", "i"), "").replace(new RegExp("\\s*" + fence + "$", "i"), "").trim();
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace < 0 || lastBrace <= firstBrace) throw new Error("Model response did not contain a complete JSON object");
  let parsed;
  try { parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)); } catch { throw new Error("Model returned malformed or truncated JSON"); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Model response must be a JSON object");
  if (!["HOLD", "BUY_SOL", "SELL_SOL"].includes(parsed.action)) throw new Error("Model returned an unsupported action");
  const confidence = Number(parsed.confidence);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new Error("Model returned invalid confidence");
  return { action: parsed.action, confidence, reason: String(parsed.reason || "No reason provided").slice(0, 180) };
}

export async function getProposal({ prices, portfolio, config }) {
  const model = process.env.OPENROUTER_MODEL || "openrouter/auto";
  if (!process.env.OPENROUTER_API_KEY) return {
    action: "HOLD", confidence: 1,
    reason: "OpenRouter API key is not configured; safe fallback is HOLD.",
    ai: { status: "not_configured", provider: "OpenRouter", model, detail: "Add OPENROUTER_API_KEY as a GitHub Actions secret." }
  };
  const market = prices.market || {};
  const prompt = {
    market: {
      asset: "SOL", priceUsd: prices.SOL,
      change1hPct: market.change1hPct ?? null,
      change24hPct: market.change24hPct ?? null,
      volume24hUsd: market.volume24hUsd ?? null,
      liquidityUsd: market.liquidityUsd ?? null,
      dataSource: market.source || "unknown",
      fetchedAt: prices.fetchedAt || null
    },
    simulatedPortfolio: {
      cashUsd: Number(portfolio.cashUsd.toFixed(4)),
      sol: Number(portfolio.sol.toFixed(8)),
      equityUsd: Number((portfolio.cashUsd + portfolio.sol * prices.SOL).toFixed(4))
    },
    paperRiskLimits: {
      maxTradeUsd: config.maxTradeUsd,
      minConfidence: config.minConfidence,
      cooldownHours: config.cooldownHours,
      maxPortfolioDrawdownPct: config.maxPortfolioDrawdownPct
    }
  };
  const started = Date.now();
  try {
    const result = await requestOpenRouterJson({
      schemaName: "natsu_sol_paper_proposal",
      schema: SOL_PROPOSAL_SCHEMA,
      maxTokens: 300,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: JSON.stringify(prompt) }
      ]
    });
    const proposal = parseProposalContent(JSON.stringify(result.data));
    return {
      ...proposal,
      ai: {
        status: "connected", provider: "OpenRouter", model: result.model,
        latencyMs: result.latencyMs, usage: result.usage,
        detail: "Structured proposal validated; independent risk engine must still approve it."
      }
    };
  } catch (error) {
    console.warn("OpenRouter request failed; using safe HOLD fallback:", error.message);
    return {
      action: "HOLD", confidence: 1,
      reason: "LLM unavailable; safe HOLD fallback. Check AI status for details.",
      ai: { status: "error", provider: "OpenRouter", model, latencyMs: Date.now() - started, detail: String(error.message).slice(0, 220) }
    };
  }
}
