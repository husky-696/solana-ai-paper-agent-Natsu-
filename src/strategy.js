const API_URL = "https://openrouter.ai/api/v1/chat/completions";

const SYSTEM_PROMPT = `You are a cautious analyst for an educational PAPER-TRADING simulator.
Return one valid JSON object only, with exactly these fields:
{"action":"HOLD","confidence":0.0,"reason":"short explanation"}
Allowed actions: HOLD, BUY_SOL, SELL_SOL.
Rules:
- This is simulation only; never mention or request a wallet, private key, seed phrase, or real transaction.
- Prefer HOLD when evidence is unclear.
- Never suggest leverage, borrowing, or other tokens.
- confidence must be a number from 0 to 1.
- Keep reason under 160 characters.`;

export function parseProposalContent(content) {
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("Model returned an empty response");
  }

  const cleaned = content
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace < 0 || lastBrace <= firstBrace) {
    throw new Error("Model response did not contain a complete JSON object");
  }

  let parsed;
  try {
    parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
  } catch {
    throw new Error("Model returned malformed or truncated JSON");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Model response must be a JSON object");
  }
  if (!["HOLD", "BUY_SOL", "SELL_SOL"].includes(parsed.action)) {
    throw new Error("Model returned an unsupported action");
  }

  const confidence = Number(parsed.confidence);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new Error("Model returned invalid confidence");
  }

  return {
    action: parsed.action,
    confidence,
    reason: String(parsed.reason || "No reason provided").slice(0, 300)
  };
}

export async function getProposal({ prices, portfolio, config }) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) {
    return { action: "HOLD", confidence: 1, reason: "No API key configured; safe default is HOLD." };
  }

  const model = process.env.OPENROUTER_MODEL || "openrouter/auto";
  const prompt = {
    prices: { SOL: prices.SOL, USDC: prices.USDC },
    simulatedPortfolio: {
      cashUsd: Number(portfolio.cashUsd.toFixed(4)),
      sol: Number(portfolio.sol.toFixed(8)),
      equityUsd: Number((portfolio.cashUsd + portfolio.sol * prices.SOL).toFixed(4))
    },
    limits: { maxTradeUsd: config.maxTradeUsd, minConfidence: config.minConfidence }
  };

  try {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        "http-referer": "https://github.com/husky-696/solana-ai-paper-agent-Natsu-",
        "x-title": "Solana Paper Agent"
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 300,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: JSON.stringify(prompt) }
        ]
      }),
      signal: AbortSignal.timeout(25000)
    });

    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const providerMessage = body?.error?.message;
      throw new Error(`OpenRouter HTTP ${response.status}${providerMessage ? `: ${String(providerMessage).slice(0, 180)}` : ""}`);
    }

    const choice = body?.choices?.[0];
    if (choice?.finish_reason === "length") {
      throw new Error("Model response hit the token limit");
    }

    const message = choice?.message?.content;
    const content = Array.isArray(message)
      ? message.map(part => typeof part === "string" ? part : part?.text || "").join("")
      : message;
    return parseProposalContent(content);
  } catch (error) {
    console.warn(`AI proposal unavailable; using HOLD: ${error.message}`);
    return {
      action: "HOLD",
      confidence: 1,
      reason: "AI response unavailable or invalid; safe default is HOLD."
    };
  }
}
