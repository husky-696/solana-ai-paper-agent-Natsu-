const PROFILE_URL = "https://api.dexscreener.com/token-profiles/latest/v1";
const BOOST_URL = "https://api.dexscreener.com/token-boosts/latest/v1";
const PAIR_URL = "https://api.dexscreener.com/tokens/v1/solana/";
const SEARCH_URL = "https://api.dexscreener.com/latest/dex/search?q=";
const AI_URL = "https://openrouter.ai/api/v1/chat/completions";
const ESTABLISHED_SYMBOLS = ["JUP", "RAY", "BONK", "JTO", "PYTH", "WIF", "ORCA", "KMNO"];

const finite = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;

async function getJson(url) {
  const response = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`Market API HTTP ${response.status}`);
  return response.json();
}

function pairAgeHours(pair, now = Date.now()) {
  const created = finite(pair.pairCreatedAt);
  return created > 0 ? Math.max(0, (now - created) / 3600000) : 0;
}

function bestPairs(pairs) {
  const byMint = new Map();
  for (const pair of Array.isArray(pairs) ? pairs : []) {
    const mint = pair?.baseToken?.address;
    const price = finite(pair?.priceUsd);
    if (!mint || !price || pair.chainId !== "solana") continue;
    const current = byMint.get(mint);
    if (!current || finite(pair.liquidity?.usd) > finite(current.liquidity?.usd)) byMint.set(mint, pair);
  }
  return [...byMint.values()];
}

export async function scanSplTokens({ heldMints = [], now = Date.now() } = {}) {
  const [profilesResult, boostsResult, searchResults] = await Promise.all([
    getJson(PROFILE_URL).then(value => ({ status: "fulfilled", value })).catch(reason => ({ status: "rejected", reason })),
    getJson(BOOST_URL).then(value => ({ status: "fulfilled", value })).catch(reason => ({ status: "rejected", reason })),
    Promise.allSettled(ESTABLISHED_SYMBOLS.map(async symbol => {
      const data = await getJson(SEARCH_URL + encodeURIComponent(symbol));
      return (Array.isArray(data?.pairs) ? data.pairs : []).filter(pair =>
        pair?.chainId === "solana" && String(pair?.baseToken?.symbol || "").toUpperCase() === symbol
      );
    }))
  ]);

  const addresses = new Set(heldMints);
  for (const result of [profilesResult, boostsResult]) {
    if (result.status !== "fulfilled") continue;
    for (const item of Array.isArray(result.value) ? result.value : []) {
      if (item?.chainId === "solana" && typeof item.tokenAddress === "string") addresses.add(item.tokenAddress);
    }
  }

  const discoveryPairs = [];
  for (const result of searchResults) {
    if (result.status === "fulfilled") discoveryPairs.push(...result.value);
  }

  let tokenPairs = [];
  if (addresses.size) tokenPairs = await getJson(PAIR_URL + [...addresses].slice(0, 30).join(","));

  const candidates = bestPairs([...(Array.isArray(tokenPairs) ? tokenPairs : []), ...discoveryPairs]).map(pair => {
    const ageHours = pairAgeHours(pair, now);
    const liquidityUsd = finite(pair.liquidity?.usd);
    const volume24hUsd = finite(pair.volume?.h24);
    const txns24h = finite(pair.txns?.h24?.buys) + finite(pair.txns?.h24?.sells);
    const change1hPct = pair.priceChange?.h1 == null ? null : finite(pair.priceChange.h1);
    const change24hPct = pair.priceChange?.h24 == null ? null : finite(pair.priceChange.h24);
    const newToken = ageHours < 24;
    const filters = {
      age: ageHours >= 2,
      liquidity: liquidityUsd >= (newToken ? 25000 : 50000),
      volume: volume24hUsd >= 25000,
      activity: txns24h >= (newToken ? 150 : 100),
      volatility: change1hPct == null || Math.abs(change1hPct) <= (newToken ? 25 : 35)
    };
    const eligible = Object.values(filters).every(Boolean);
    const activityScore = Math.min(20, Math.log10(Math.max(txns24h, 1)) * 4);
    const liquidityScore = Math.min(30, Math.log10(Math.max(liquidityUsd, 1)) * 3);
    const volumeScore = Math.min(30, Math.log10(Math.max(volume24hUsd, 1)) * 3);
    const trendScore = change1hPct == null ? 0 : Math.max(-10, Math.min(10, change1hPct / 3));
    const score = Math.round(liquidityScore + volumeScore + activityScore + trendScore);
    const failedFilters = Object.entries(filters).filter(([, passed]) => !passed).map(([name]) => name);
    return {
      mint: pair.baseToken.address,
      symbol: String(pair.baseToken.symbol || "UNKNOWN").slice(0, 16),
      name: String(pair.baseToken.name || "Unknown token").slice(0, 48),
      priceUsd: finite(pair.priceUsd),
      liquidityUsd,
      volume24hUsd,
      txns24h,
      change1hPct,
      change24hPct,
      ageHours: Math.round(ageHours * 10) / 10,
      category: newToken ? "Newer" : "Established",
      pairUrl: pair.url || null,
      score,
      eligible,
      filters,
      filterReason: eligible ? "Passed all checks" : "Filtered: " + failedFilters.join(", ")
    };
  });

  return candidates
    .sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.score - a.score)
    .slice(0, 18);
}

export function parseSplProposal(content, candidates, positions) {
  if (typeof content !== "string" || !content.trim()) throw new Error("Empty SPL model response");
  const cleaned = content.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Incomplete SPL JSON response");
  const parsed = JSON.parse(cleaned.slice(start, end + 1));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid SPL proposal");
  if (!["HOLD", "BUY", "SELL"].includes(parsed.action)) throw new Error("Unsupported SPL action");
  const confidence = Number(parsed.confidence);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new Error("Invalid SPL confidence");
  const mint = typeof parsed.mint === "string" ? parsed.mint : null;
  if (parsed.action === "BUY" && !candidates.some(item => item.mint === mint && item.eligible)) {
    throw new Error("Model selected a token outside the eligible scanner list");
  }
  if (parsed.action === "SELL" && !positions.some(item => item.mint === mint)) {
    throw new Error("Model selected a token that is not held in the paper portfolio");
  }
  return { action: parsed.action, mint: parsed.action === "HOLD" ? null : mint, confidence, reason: String(parsed.reason || "No explanation").slice(0, 180) };
}

export async function getSplProposal({ candidates, state }) {
  const model = process.env.OPENROUTER_MODEL || "openrouter/auto";
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) return { action: "HOLD", confidence: 1, mint: null, reason: "OpenRouter is not configured.", ai: { status: "not_configured", model } };
  const eligible = candidates.filter(item => item.eligible).slice(0, 8);
  if (!eligible.length && state.positions.length === 0) return { action: "HOLD", confidence: 1, mint: null, reason: "No tokens passed the liquidity, activity and age filters.", ai: { status: "skipped", model, detail: "No eligible candidates or open positions; AI call skipped." } };
  const started = Date.now();
  try {
    const response = await fetch(AI_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        "http-referer": "https://github.com/husky-696/solana-ai-paper-agent-Natsu-",
        "x-title": "Natsu SPL Paper Research"
      },
      body: JSON.stringify({
        model, temperature: 0.1, max_tokens: 450, response_format: { type: "json_object" },
        messages: [
          { role: "system", content: `You analyse Solana SPL tokens for an educational paper-trading simulator. Return one JSON object: {"action":"HOLD","mint":null,"confidence":0,"reason":"..."}. Actions: HOLD, BUY, SELL. Only select BUY mints exactly from eligibleCandidates. Only SELL mints exactly from openPositions. Never invent a mint. Prefer HOLD; do not chase sharp spikes or infer safety from popularity. Consider liquidity, volume, activity, age and price changes. Do not claim a token is safe or predict profit. Simulation only; no wallet actions, swaps, leverage or real transactions. If evidence is mixed, choose HOLD. Keep reason under 180 characters.` },
          { role: "user", content: JSON.stringify({
            eligibleCandidates: eligible,
            openPositions: state.positions.map(position => ({ mint: position.mint, symbol: position.symbol, amount: position.amount, entryPriceUsd: position.entryPriceUsd, currentPriceUsd: candidates.find(item => item.mint === position.mint)?.priceUsd ?? null })),
            paperPortfolio: { cashUsd: state.cashUsd, equityUsd: state.equityUsd },
            limits: { maxTradeUsd: 1, maxOpenPositions: 3, minimumConfidence: 0.78 }
          }) }
        ]
      }),
      signal: AbortSignal.timeout(30000)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`OpenRouter HTTP ${response.status}: ${String(body?.error?.message || "").slice(0, 120)}`);
    if (body?.choices?.[0]?.finish_reason === "length") throw new Error("SPL model response was truncated");
    const message = body?.choices?.[0]?.message?.content;
    const content = Array.isArray(message) ? message.map(part => part?.text || "").join("") : message;
    const proposal = parseSplProposal(content, candidates, state.positions);
    return { ...proposal, ai: { status: "connected", model: body?.model || model, latencyMs: Date.now() - started, detail: "SPL proposal validated against scanner results." } };
  } catch (error) {
    return { action: "HOLD", confidence: 1, mint: null, reason: "SPL AI unavailable; safe HOLD fallback.", ai: { status: "error", model, latencyMs: Date.now() - started, detail: String(error.message).slice(0, 180) } };
  }
}

export function markSplPortfolio(state, candidates) {
  const priceMap = new Map(candidates.map(item => [item.mint, item.priceUsd]));
  const positions = state.positions.map(position => {
    const price = priceMap.get(position.mint);
    return { ...position, currentPriceUsd: price || position.currentPriceUsd, currentPriceFresh: Boolean(price) };
  });
  const marketValueUsd = positions.reduce((sum, item) => sum + item.amount * item.currentPriceUsd, 0);
  const equityUsd = state.cashUsd + marketValueUsd;
  return { ...state, positions, marketValueUsd, equityUsd, pnlUsd: equityUsd - state.startingCashUsd, pnlPct: (equityUsd / state.startingCashUsd - 1) * 100 };
}

export function executeSplPaperProposal(proposal, state, candidates, now = new Date()) {
  const portfolio = markSplPortfolio(state, candidates);
  if (proposal.action === "HOLD") return { state: portfolio, trade: null, reason: proposal.reason };
  if (proposal.confidence < 0.78) return { state: portfolio, trade: null, reason: "Confidence below SPL paper threshold." };
  if (portfolio.pnlPct <= -12) return { state: portfolio, trade: null, reason: "SPL drawdown guard is active." };
  if (portfolio.lastTradeAt && now.getTime() - Date.parse(portfolio.lastTradeAt) < 2 * 3600000) return { state: portfolio, trade: null, reason: "SPL portfolio cooldown is active." };
  const feeRate = 0.002;
  const slipRate = 0.005;
  if (proposal.action === "BUY") {
    const candidate = candidates.find(item => item.mint === proposal.mint && item.eligible);
    if (!candidate) return { state: portfolio, trade: null, reason: "Token no longer passes scanner filters." };
    if (portfolio.positions.length >= 3) return { state: portfolio, trade: null, reason: "Maximum of three open SPL positions reached." };
    if (portfolio.positions.some(item => item.mint === candidate.mint)) return { state: portfolio, trade: null, reason: "SPL token is already held." };
    const spend = Math.min(1, portfolio.cashUsd / (1 + feeRate));
    if (spend < 0.5) return { state: portfolio, trade: null, reason: "Insufficient simulated SPL cash." };
    const feeUsd = spend * feeRate;
    const amount = (spend - feeUsd) / (candidate.priceUsd * (1 + slipRate));
    const position = { mint: candidate.mint, symbol: candidate.symbol, amount, entryPriceUsd: candidate.priceUsd * (1 + slipRate), currentPriceUsd: candidate.priceUsd, currentPriceFresh: true, costUsd: spend, openedAt: now.toISOString() };
    const next = markSplPortfolio({ ...portfolio, cashUsd: portfolio.cashUsd - spend, positions: [...portfolio.positions, position], lastTradeAt: now.toISOString() }, candidates);
    return { state: next, trade: { at: now.toISOString(), action: "BUY", mint: candidate.mint, symbol: candidate.symbol, priceUsd: candidate.priceUsd, usd: spend, feeUsd, slippagePct: 0.5 }, reason: proposal.reason };
  }
  const position = portfolio.positions.find(item => item.mint === proposal.mint);
  if (!position) return { state: portfolio, trade: null, reason: "Token is not held in the SPL paper portfolio." };
  const price = position.currentPriceUsd;
  if (!(price > 0) || !position.currentPriceFresh) return { state: portfolio, trade: null, reason: "No fresh token price; refusing to simulate an exit at a stale price." };
  const gross = position.amount * price;
  const feeUsd = gross * feeRate;
  const proceeds = gross * (1 - slipRate) - feeUsd;
  const next = markSplPortfolio({ ...portfolio, cashUsd: portfolio.cashUsd + proceeds, positions: portfolio.positions.filter(item => item.mint !== position.mint), lastTradeAt: now.toISOString() }, candidates);
  return { state: next, trade: { at: now.toISOString(), action: "SELL", mint: position.mint, symbol: position.symbol, priceUsd: price, usd: gross, feeUsd, slippagePct: 0.5, realizedPnlUsd: proceeds - position.costUsd }, reason: proposal.reason };
}
