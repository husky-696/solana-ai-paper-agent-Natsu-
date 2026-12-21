import { readFile, writeFile } from "node:fs/promises";
import { getPrices } from "./market.js";
import { getProposal } from "./strategy.js";
import { validateProposal } from "./risk.js";
import { executePaperTrade } from "./paper.js";
import { scanSplTokens, getSplProposal, executeSplPaperProposal, markSplPortfolio } from "./spl.js";
import { assertPaperOnly } from "./execution.js";
import { updateSignalOutcomes, recordCandidateSignal, summarizeReplay } from "./replay.js";

const config = JSON.parse(await readFile(new URL("../config.json", import.meta.url), "utf8"));
const execution = assertPaperOnly(config);
const statePath = new URL("../data/state.json", import.meta.url);
const metricsPath = new URL("../data/metrics.json", import.meta.url);
const dashboardPath = new URL("../docs/data/status.json", import.meta.url);
const splStatePath = new URL("../data/spl-state.json", import.meta.url);
const replayPath = new URL("../data/replay.json", import.meta.url);
const replayState = JSON.parse(await readFile(replayPath, "utf8"));
const splState = JSON.parse(await readFile(splStatePath, "utf8"));
const state = JSON.parse(await readFile(statePath, "utf8"));
const now = new Date();

function round(value, digits = 4) {
  return Number(value.toFixed(digits));
}

try {
  const prices = await getPrices();
  const equityBefore = state.cashUsd + state.sol * prices.SOL;
  state.peakEquityUsd = Math.max(state.peakEquityUsd || equityBefore, equityBefore);

  const proposal = await getProposal({ prices, portfolio: state, config });
  const risk = validateProposal(proposal, state, prices, config, now.getTime());

  let trade = null;
  let decision = proposal.action;
  let note = proposal.reason;

  if (risk.allowed) {
    const result = executePaperTrade(proposal.action, state, prices.SOL, config, now);
    Object.assign(state, result.state);
    trade = result.trade;
    if (!trade) {
      decision = "HOLD";
      note = "Trade size was below the minimum simulated amount.";
    }
  } else {
    decision = "HOLD";
    note = risk.reason;
  }

  const equity = state.cashUsd + state.sol * prices.SOL;
  state.peakEquityUsd = Math.max(state.peakEquityUsd, equity);
  state.lastRunAt = now.toISOString();
  if (trade) state.trades.push(trade);
  state.trades = state.trades.slice(-500);

  let splSnapshot = { status: "unavailable", detail: "SPL scanner has not completed.", candidates: [], portfolio: splState, trades: [] };
  try {
    const pendingSignalMints = replayState.signals.filter(signal => !signal.outcomes?.["4h"]).slice(-20).map(signal => signal.mint);
    const candidates = await scanSplTokens({ heldMints: [...new Set([...splState.positions.map(position => position.mint), ...pendingSignalMints])], now: now.getTime() });
    Object.assign(splState, markSplPortfolio(splState, candidates));
    const splProposal = await getSplProposal({ candidates, state: splState });
    updateSignalOutcomes(replayState, candidates, now);
    const selectedCandidate = splProposal.action === "BUY" ? candidates.find(item => item.mint === splProposal.mint && item.eligible) : null;
    const splResult = executeSplPaperProposal(splProposal, splState, candidates, now);
    const executedCandidate = splResult.trade?.action === "BUY" ? selectedCandidate : null;
    if (selectedCandidate) recordCandidateSignal(replayState, selectedCandidate, splProposal, Boolean(splResult.trade), now);
    Object.assign(splState, splResult.state);
    if (splResult.trade) splState.trades.push(splResult.trade);
    splState.trades = splState.trades.slice(-200);
    await writeFile(splStatePath, JSON.stringify(splState, null, 2) + "\n");
    await writeFile(replayPath, JSON.stringify(replayState, null, 2) + "\n");
    splSnapshot = {
      status: "ok",
      scannedAt: now.toISOString(),
      candidateCount: candidates.length,
      eligibleCount: candidates.filter(item => item.eligible).length,
      candidates: executedCandidate ? [executedCandidate] : [],
      replay: summarizeReplay(replayState),
      ai: splProposal.ai || { status: "unknown" },
      decision: { action: splResult.trade?.action || "HOLD", proposedAction: splProposal.action, mint: splProposal.mint, confidence: splProposal.confidence, reason: splResult.reason || splProposal.reason },
      portfolio: { cashUsd: splState.cashUsd, marketValueUsd: splState.marketValueUsd, equityUsd: splState.equityUsd, pnlUsd: splState.pnlUsd, pnlPct: splState.pnlPct, positions: splState.positions },
      trades: splState.trades.slice(-12).reverse(),
      replay: summarizeReplay(replayState)
    };
  } catch (splError) {
    console.warn("SPL scanner unavailable; SOL engine continues:", splError.message);
    splSnapshot = { status: "error", detail: String(splError.message).slice(0, 180), candidates: [], ai: { status: "unknown" }, portfolio: { cashUsd: splState.cashUsd, marketValueUsd: splState.marketValueUsd, equityUsd: splState.equityUsd, pnlUsd: splState.pnlUsd, pnlPct: splState.pnlPct, positions: splState.positions }, trades: splState.trades.slice(-12).reverse() };
  }

  const pnl = equity - state.startingEquityUsd;
  const pnlPct = state.startingEquityUsd > 0 ? pnl / state.startingEquityUsd * 100 : 0;

  // Keep a compact, read-only history for the dashboard; the workflow commits it with the latest paper state.
  let history = [];
  try {
    history = JSON.parse(await readFile(metricsPath, "utf8"));
    if (!Array.isArray(history)) history = [];
  } catch {
    history = [];
  }
  history.push({
    timestamp: now.toISOString(),
    solPriceUsd: round(prices.SOL, 6),
    usdcPriceUsd: round(prices.USDC, 6),
    decision,
    confidence: round(proposal.confidence, 4),
    reason: String(note || "").slice(0, 240),
    aiStatus: proposal.ai?.status || "unknown",
    aiModel: proposal.ai?.model || null,
    riskAllowed: proposal.action === "HOLD" ? null : Boolean(risk.allowed),
    riskReason: String(risk.reason || "").slice(0, 160),
    trade,
    cashUsd: round(state.cashUsd),
    sol: round(state.sol, 8),
    equityUsd: round(equity, 6),
    pnlUsd: round(pnl, 6),
    pnlPct: round(pnlPct, 4)
  });
  history = history.slice(-500);

  await writeFile(statePath, JSON.stringify(state, null, 2) + "\n");
  await writeFile(metricsPath, JSON.stringify(history, null, 2) + "\n");

  // Publish a read-only snapshot consumed by the static dashboard.
  const latest = history.at(-1);
  const dashboardSnapshot = {
    schemaVersion: 1,
    mode: execution.mode,
    execution,
    timestamp: now.toISOString(),
    prices: { SOL: prices.SOL, USDC: prices.USDC, market: prices.market || {}, fetchedAt: prices.fetchedAt },
    ai: proposal.ai || { status: "unknown", provider: "OpenRouter", detail: "No AI status was returned." },
    spl: splSnapshot,
    decision: {
      action: decision,
      proposedAction: proposal.action,
      confidence: proposal.confidence,
      reason: note,
      riskAllowed: proposal.action === "HOLD" ? null : Boolean(risk.allowed),
      riskReason: risk.reason
    },
    portfolio: {
      cashUsd: round(state.cashUsd),
      sol: round(state.sol, 8),
      equityUsd: round(equity),
      startingEquityUsd: round(state.startingEquityUsd),
      peakEquityUsd: round(state.peakEquityUsd),
      pnlUsd: round(pnl),
      pnlPct: round(pnlPct, 2)
    },
    tradeCount: state.trades.length,
    trades: state.trades.slice(-50),
    history: history.map((item) => ({
      timestamp: item.timestamp,
      equityUsd: item.equityUsd,
      solPriceUsd: item.solPriceUsd,
      pnlUsd: item.pnlUsd
    }))
  };
  await writeFile(dashboardPath, JSON.stringify(dashboardSnapshot, null, 2) + "\n");

  console.log("=== SOLANA PAPER AGENT (LIVE EXECUTION LOCKED) ===");
  console.log("Execution mode:", execution.mode, "| liveEnabled:", execution.liveEnabled);
  console.log(JSON.stringify({
    timestamp: now.toISOString(),
    prices,
    ai: proposal.ai || null,
    decision,
    confidence: proposal.confidence,
    note,
    trade,
    portfolio: {
      cashUsd: round(state.cashUsd),
      sol: round(state.sol, 8),
      equityUsd: round(equity),
      pnlUsd: round(pnl),
      pnlPct: round(pnlPct, 2),
      cashHoldBaselineUsd: round(state.startingEquityUsd)
    }
  }, null, 2));
} catch (error) {
  console.error("Agent run failed safely:", error.message);
  process.exitCode = 1;
}
