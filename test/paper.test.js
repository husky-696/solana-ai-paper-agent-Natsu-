import test from "node:test";
import assert from "node:assert/strict";
import { executePaperTrade } from "../src/paper.js";
import { validateProposal } from "../src/risk.js";

const config = {
  maxTradeUsd: 1,
  maxPortfolioDrawdownPct: 15,
  cooldownHours: 6,
  minConfidence: 0.7,
  tradeFeePct: 0.1,
  slippagePct: 0.2
};

test("BUY_SOL changes only the simulated portfolio", () => {
  const initial = { cashUsd: 5, sol: 0, lastTradeAt: null };
  const result = executePaperTrade("BUY_SOL", initial, 100, config, new Date("2026-01-01T00:00:00Z"));
  assert.ok(result.state.cashUsd < 5);
  assert.ok(result.state.sol > 0);
  assert.equal(initial.cashUsd, 5);
  assert.equal(initial.sol, 0);
});

test("risk engine rejects low-confidence proposals", () => {
  const state = { cashUsd: 5, sol: 0, peakEquityUsd: 5, lastTradeAt: null };
  const result = validateProposal({ action: "BUY_SOL", confidence: 0.2 }, state, { SOL: 100 }, config);
  assert.equal(result.allowed, false);
});

test("HOLD never creates a trade", () => {
  const result = executePaperTrade("HOLD", { cashUsd: 5, sol: 0 }, 100, config);
  assert.equal(result.trade, null);
});