import { readFile, writeFile } from "node:fs/promises";
import { getPrices } from "./market.js";
import { getProposal } from "./strategy.js";
import { validateProposal } from "./risk.js";
import { executePaperTrade } from "./paper.js";

const config = JSON.parse(await readFile(new URL("../config.json", import.meta.url), "utf8"));
const statePath = new URL("../data/state.json", import.meta.url);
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

  await writeFile(statePath, JSON.stringify(state, null, 2) + "\n");

  const pnl = equity - state.startingEquityUsd;
  const pnlPct = state.startingEquityUsd > 0 ? pnl / state.startingEquityUsd * 100 : 0;
  console.log("=== SOLANA PAPER AGENT (NO REAL TRANSACTIONS) ===");
  console.log(JSON.stringify({
    timestamp: now.toISOString(),
    prices,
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
      holdOnlyComparisonUsd: round(state.startingEquityUsd * (prices.SOL / (state.initialSolPrice || prices.SOL)))
    }
  }, null, 2));
} catch (error) {
  console.error("Agent run failed safely:", error.message);
  process.exitCode = 1;
}