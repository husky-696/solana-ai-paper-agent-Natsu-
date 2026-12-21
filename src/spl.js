import { requestOpenRouterJson } from "./openrouter.js";

const PROFILE_URL = "https://api.dexscreener.com/token-profiles/latest/v1";
const BOOST_URL = "https://api.dexscreener.com/token-boosts/latest/v1";
const PAIR_URL = "https://api.dexscreener.com/tokens/v1/solana/";
const JUPITER_TOP_TRADED_URL = "https://api.jup.ag/tokens/v2/toptraded/24h";
const JUPITER_MINT_URL = "https://api.jup.ag/tokens/v2/search?query=";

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

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

export function jupiterAuditPass(token) {
  const audit = token?.audit || {};
  if (audit.topHoldersPercentage == null) return false;
  const concentration = Number(audit.topHoldersPercentage);
  return token?.audit?.isSus !== true &&
    audit.mintAuthorityDisabled === true &&
    audit.freezeAuthorityDisabled === true &&
    Number.isFinite(concentration) &&
    concentration <= 35;
}

export function assessCandidate(pair, metadata, now = Date.now()) {
  const ageHours = pairAgeHours(pair, now);
  const liquidityUsd = finite(pair.liquidity?.usd);
  const volume24hUsd = finite(pair.volume?.h24);
  const buys24h = finite(pair.txns?.h24?.buys);
  const sells24h = finite(pair.txns?.h24?.sells);
  const txns24h = buys24h + sells24h;
  const rawChange1h = Number(pair.priceChange?.h1);
  const rawChange24h = Number(pair.priceChange?.h24);
  const change1hPct = pair.priceChange?.h1 == null || !Number.isFinite(rawChange1h) ? null : rawChange1h;
  const change24hPct = pair.priceChange?.h24 == null || !Number.isFinite(rawChange24h) ? null : rawChange24h;
  const newToken = ageHours < 24;
  const organicScore = metadata?.organicScore == null ? null : finite(metadata.organicScore);
  const verified = metadata?.isVerified === true;
  const identityPass = Boolean(metadata) && (verified || (organicScore !== null && organicScore >= 70));
  const auditPass = jupiterAuditPass(metadata);
  const topHolderPct = metadata?.audit?.topHoldersPercentage == null ? null : finite(metadata.audit.topHoldersPercentage);
  const buySellBalance = Math.min(buys24h, sells24h) / Math.max(buys24h, sells24h, 1);
  const filters = {
    age: ageHours >= 6,
    liquidity: liquidityUsd >= (newToken ? 100000 : 75000),
    volume: volume24hUsd >= 50000,
    activity: txns24h >= (newToken ? 250 : 150) && Math.min(buys24h, sells24h) >= 25,
    balancedFlow: buySellBalance >= 0.2,
    volatility: change1hPct !== null && Math.abs(change1hPct) <= (newToken ? 20 : 30),
    dailyMove: change24hPct !== null && Math.abs(change24hPct) <= 200,
    identity: identityPass,
    audit: auditPass
  };
  const eligible = Object.values(filters).every(Boolean);
  const activityScore = Math.min(15, Math.log10(Math.max(txns24h, 1)) * 3);
  const liquidityScore = Math.min(25, Math.log10(Math.max(liquidityUsd, 1)) * 2.5);
  const volumeScore = Math.min(25, Math.log10(Math.max(volume24hUsd, 1)) * 2.5);
  const organicScorePoints = organicScore == null ? 0 : Math.min(20, organicScore * 0.2);
  const trendScore = change1hPct == null ? 0 : Math.max(-8, Math.min(8, change1hPct / 4));
  const score = Math.round(liquidityScore + volumeScore + activityScore + organicScorePoints + trendScore + (verified ? 5 : 0));
  const failedFilters = Object.entries(filters).filter(([, passed]) => !passed).map(([name]) => name);
  return {
    mint: pair.baseToken.address,
    symbol: String(pair.baseToken.symbol || "UNKNOWN").slice(0, 16),
    name: String(pair.baseToken.name || "Unknown token").slice(0, 48),
    priceUsd: finite(pair.priceUsd),
    liquidityUsd,
    volume24hUsd,
    txns24h,
    buys24h,
    sells24h,
    buySellBalance: Math.round(buySellBalance * 100) / 100,
    change1hPct,
    change24hPct,
    ageHours: Math.round(ageHours * 10) / 10,
    category: newToken ? "Newer" : "Established",
    pairUrl: pair.url || null,
    verified,
    organicScore,
    topHolderPct,
    audit: {
      mintAuthorityDisabled: metadata?.audit?.mintAuthorityDisabled === true,
      freezeAuthorityDisabled: metadata?.audit?.freezeAuthorityDisabled === true,
      isSus: metadata?.audit?.isSus === true
    },
    score,
    eligible,
    filters,
    filterReason: eligible ? "Passed all market and Jupiter risk checks" : "Filtered: " + failedFilters.join(", ")
  };
}

export async function scanSplTokens({ heldMints = [], now = Date.now() } = {}) {
  const [profilesResult, boostsResult, trustedResult] = await Promise.all([
    getJson(PROFILE_URL).then(value => ({ status: "fulfilled", value })).catch(reason => ({ status: "rejected", reason })),
    getJson(BOOST_URL).then(value => ({ status: "fulfilled", value })).catch(reason => ({ status: "rejected", reason })),
    getJson(JUPITER_TOP_TRADED_URL).then(value => ({ status: "fulfilled", value })).catch(reason => ({ status: "rejected", reason }))
  ]);

  const addresses = new Set(heldMints.filter(value => typeof value === "string"));
  for (const result of [profilesResult, boostsResult]) {
    if (result.status !== "fulfilled") continue;
    for (const item of Array.isArray(result.value) ? result.value : []) {
      if (item?.chainId === "solana" && typeof item.tokenAddress === "string") addresses.add(item.tokenAddress);
    }
  }
  const trustedTokens = trustedResult.status === "fulfilled" && Array.isArray(trustedResult.value)
    ? trustedResult.value
    : [];
  for (const token of trustedTokens.slice(0, 25)) {
    if (typeof token?.id === "string") addresses.add(token.id);
  }

  const addressList = [...addresses].slice(0, 120);
  const chunks = [];
  for (let i = 0; i < addressList.length; i += 30) chunks.push(addressList.slice(i, i + 30));
  const pairResults = await Promise.allSettled(chunks.map(chunk => getJson(PAIR_URL + chunk.join(","))));
  const pairChunks = pairResults.flatMap(result => result.status === "fulfilled" && Array.isArray(result.value) ? result.value : []);
  const heldSet = new Set(heldMints);
  const pairs = bestPairs(pairChunks).sort((a, b) => Number(heldSet.has(b.baseToken.address)) - Number(heldSet.has(a.baseToken.address)) || (finite(b.liquidity?.usd) + finite(b.volume?.h24)) - (finite(a.liquidity?.usd) + finite(a.volume?.h24)));
  if (!pairs.length) throw new Error("No Solana token pairs were returned by the market feed.");

  // Jupiter's keyless Tokens API is rate-limited; keep this to one batched metadata request per scan.
  await wait(2100);
  let metadataByMint = new Map();
  let metadataError = null;
  try {
    const query = pairs.slice(0, 100).map(pair => pair.baseToken.address).join(",");
    const metadata = await getJson(JUPITER_MINT_URL + encodeURIComponent(query));
    metadataByMint = new Map((Array.isArray(metadata) ? metadata : []).map(token => [token.id, token]));
  } catch (error) {
    metadataError = String(error.message || "Jupiter metadata unavailable").slice(0, 120);
  }

  const candidates = pairs.map(pair => assessCandidate(pair, metadataByMint.get(pair.baseToken.address), now));
  const held = heldSet;
  return candidates
    .sort((a, b) => Number(held.has(b.mint)) - Number(held.has(a.mint)) || Number(b.eligible) - Number(a.eligible) || b.score - a.score)
    .slice(0, 18)
    .map(candidate => ({
      ...candidate,
      filterReason: metadataError && !candidate.filters.identity
        ? "Filtered: Jupiter metadata unavailable"
        : candidate.filterReason
    }));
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

const SPL_PROPOSAL_SCHEMA = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["HOLD", "BUY", "SELL"] },
    mint: { type: "string", maxLength: 64 },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    reason: { type: "string", maxLength: 180 }
  },
  required: ["action", "mint", "confidence", "reason"],
  additionalProperties: false
};

export async function getSplProposal({ candidates, state }) {
  const model = process.env.OPENROUTER_MODEL || "openrouter/auto";
  if (!process.env.OPENROUTER_API_KEY) return { action: "HOLD", confidence: 1, mint: null, reason: "OpenRouter is not configured.", ai: { status: "not_configured", provider: "OpenRouter", model } };
  const eligible = candidates.filter(item => item.eligible).slice(0, 8);
  if (!eligible.length && state.positions.length === 0) return { action: "HOLD", confidence: 1, mint: null, reason: "No tokens passed the market-quality and Jupiter risk checks.", ai: { status: "skipped", provider: "OpenRouter", model, detail: "No eligible candidates or open positions; AI call skipped." } };
  const started = Date.now();
  try {
    const result = await requestOpenRouterJson({
      schemaName: "natsu_spl_paper_proposal",
      schema: SPL_PROPOSAL_SCHEMA,
      maxTokens: 400,
      messages: [
        {
          role: "system",
          content: "You are Natsu SPL market analyst for an educational PAPER-TRADING simulator. Focus on selective short-horizon setups and re-evaluate open paper positions each scan. Allowed actions: HOLD, BUY, SELL. BUY must use an exact mint from eligibleCandidates. SELL must use an exact mint from openPositions. For HOLD, mint must be an empty string. Never invent a mint or market fact. Consider liquidity, volume, balanced buy/sell flow, age, volatility, verification, organic score, audit flags and holder concentration. Do not chase spikes, force trades, claim a token is safe or predict profit. No wallet actions, swaps, leverage or real transactions. If evidence is mixed or incomplete, choose HOLD."
        },
        {
          role: "user",
          content: JSON.stringify({
            eligibleCandidates: eligible,
            openPositions: state.positions.map(position => ({
              mint: position.mint,
              symbol: position.symbol,
              amount: position.amount,
              entryPriceUsd: position.entryPriceUsd,
              currentPriceUsd: candidates.find(item => item.mint === position.mint)?.priceUsd ?? null
            })),
            paperPortfolio: { cashUsd: state.cashUsd, equityUsd: state.equityUsd },
            constraints: {
              maxPositionPctOfEquity: 20,
              maxTotalExposurePct: 60,
              cashReservePct: 25,
              maxTradeUsd: 1,
              maxOpenPositions: 3,
              minimumConfidence: 0.82
            }
          })
        }
      ]
    });
    const proposal = parseSplProposal(JSON.stringify({ ...result.data, mint: result.data.mint || null }), candidates, state.positions);
    return {
      ...proposal,
      ai: {
        status: "connected", provider: "OpenRouter", model: result.model,
        latencyMs: result.latencyMs, usage: result.usage,
        detail: "Structured proposal validated against eligible candidates; paper risk engine must still approve it."
      }
    };
  } catch (error) {
    return {
      action: "HOLD", confidence: 1, mint: null,
      reason: "SPL AI unavailable; safe HOLD fallback.",
      ai: { status: "error", provider: "OpenRouter", model, latencyMs: Date.now() - started, detail: String(error.message).slice(0, 180) }
    };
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
  const startingCashUsd = finite(state.startingCashUsd) || 5;
  const peakEquityUsd = Math.max(finite(state.peakEquityUsd) || startingCashUsd, equityUsd);
  const exposurePct = equityUsd > 0 ? marketValueUsd / equityUsd * 100 : 0;
  const drawdownPct = peakEquityUsd > 0 ? (equityUsd / peakEquityUsd - 1) * 100 : 0;
  return {
    ...state,
    startingCashUsd,
    positions,
    marketValueUsd,
    equityUsd,
    peakEquityUsd,
    exposurePct,
    cashPct: equityUsd > 0 ? state.cashUsd / equityUsd * 100 : 0,
    drawdownPct,
    pnlUsd: equityUsd - startingCashUsd,
    pnlPct: startingCashUsd > 0 ? (equityUsd / startingCashUsd - 1) * 100 : 0
  };
}

export function executeSplPaperProposal(proposal, state, candidates, now = new Date()) {
  const portfolio = markSplPortfolio(state, candidates);
  if (proposal.action === "HOLD") return { state: portfolio, trade: null, reason: proposal.reason };
  if (proposal.confidence < 0.82) return { state: portfolio, trade: null, reason: "Confidence below SPL paper threshold." };
  if (portfolio.drawdownPct <= -8) return { state: portfolio, trade: null, reason: "SPL peak-to-trough drawdown guard is active." };
  if (portfolio.lastTradeAt && now.getTime() - Date.parse(portfolio.lastTradeAt) < 30 * 60000) return { state: portfolio, trade: null, reason: "SPL portfolio cooldown is active." };
  const feeRate = 0.002;
  const slipRate = 0.005;
  if (proposal.action === "BUY") {
    const candidate = candidates.find(item => item.mint === proposal.mint && item.eligible);
    if (!candidate) return { state: portfolio, trade: null, reason: "Token no longer passes scanner filters." };
    if (portfolio.positions.length >= 3) return { state: portfolio, trade: null, reason: "Maximum of three open SPL positions reached." };
    if (portfolio.positions.some(item => item.mint === candidate.mint)) return { state: portfolio, trade: null, reason: "SPL token is already held." };
    const maxPositionUsd = Math.min(1, portfolio.equityUsd * 0.2);
    const reserveUsd = portfolio.equityUsd * 0.25;
    const exposureRoomUsd = Math.max(0, portfolio.equityUsd * 0.6 - portfolio.marketValueUsd);
    const spend = Math.min(maxPositionUsd, portfolio.cashUsd - reserveUsd, exposureRoomUsd) / (1 + feeRate);
    if (spend < 0.5) return { state: portfolio, trade: null, reason: "Allocation rules preserve cash; available simulated size is below $0.50." };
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
