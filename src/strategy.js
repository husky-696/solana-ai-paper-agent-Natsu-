const API_URL = "https://openrouter.ai/api/v1/chat/completions";

const SYSTEM_PROMPT = `You are a cautious analyst for a PAPER-TRADING educational simulator. You cannot execute real trades.
Return only JSON with this exact shape:
{"action":"HOLD"|"BUY_SOL"|"SELL_SOL","confidence":0.0,"reason":"short explanation"}
Rules:
- Only SOL and USDC are in the simulated portfolio.
- Prefer HOLD unless the supplied market data gives a clear reason.
- Never suggest leverage, borrowing, memecoins, or real wallet transactions.
- confidence must be between 0 and 1.`;

export async function getProposal({ prices, portfolio, config }) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) {
    return { action: "HOLD", confidence: 1, reason: "No OPENROUTER_API_KEY configured; safe default is HOLD." };
  }

  const models = [process.env.OPENROUTER_MODEL, "openrouter/auto"].filter(Boolean);
  const prompt = {
    prices,
    simulatedPortfolio: {
      cashUsd: Number(portfolio.cashUsd.toFixed(4)),
      sol: Number(portfolio.sol.toFixed(8)),
      equityUsd: Number((portfolio.cashUsd + portfolio.sol * prices.SOL).toFixed(4))
    },
    limits: { maxTradeUsd: config.maxTradeUsd, minConfidence: config.minConfidence }
  };

  for (const model of models) {
    try {
      const response = await fetch(API_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
          "http-referer": "https://github.com",
          "x-title": "Solana Paper Agent"
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 180,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: JSON.stringify(prompt) }
          ]
        }),
        signal: AbortSignal.timeout(25000)
      });

      if (!response.ok) throw new Error(`OpenRouter HTTP ${response.status}`);
      const body = await response.json();
      const content = body?.choices?.[0]?.message?.content;
      if (typeof content !== "string") throw new Error("Model returned no message");

      const cleaned = content.replace(/^\`\`\`(?:json)?\s*/i, "").replace(/\s*\`\`\`$/, "").trim();
      const proposal = JSON.parse(cleaned);
      if (!["HOLD", "BUY_SOL", "SELL_SOL"].includes(proposal.action)) throw new Error("Invalid action");
      const confidence = Number(proposal.confidence);
      if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new Error("Invalid confidence");

      return {
        action: proposal.action,
        confidence,
        reason: String(proposal.reason || "No reason provided").slice(0, 300)
      };
    } catch (error) {
      console.warn(`Model ${model} failed: ${error.message}`);
    }
  }

  return { action: "HOLD", confidence: 1, reason: "AI provider unavailable; safe default is HOLD." };
}