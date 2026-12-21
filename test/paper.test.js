import test from "node:test";
import assert from "node:assert/strict";
import { executePaperTrade } from "../src/paper.js";
import { validateProposal } from "../src/risk.js";
import { parseProposalContent } from "../src/strategy.js";

const config = {
  maxTradeUsd: 1,
  maxPortfolioDrawdownPct: 10,
  cooldownHours: 1,
  minConfidence: 0.78,
  tradeFeePct: 0.1,
  slippagePct: 0.2,
  cashReservePct: 25,
  maxExposurePct: 60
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

test("proposal parser accepts a valid JSON response", () => {
  assert.deepEqual(
    parseProposalContent('{"action":"HOLD","confidence":0.9,"reason":"No clear signal"}'),
    { action: "HOLD", confidence: 0.9, reason: "No clear signal" }
  );
});

test("proposal parser accepts a fenced JSON response", () => {
  const parsed = parseProposalContent('```json\n{"action":"BUY_SOL","confidence":0.8,"reason":"Test"}\n```');
  assert.equal(parsed.action, "BUY_SOL");
  assert.equal(parsed.confidence, 0.8);
});

test("proposal parser rejects truncated JSON", () => {
  assert.throws(
    () => parseProposalContent('{"action":"BUY_SOL","confidence":0.8,"reason":"unfinished'),
    /complete JSON|malformed or truncated/
  );
});

test("proposal parser rejects unknown actions and invalid confidence", () => {
  assert.throws(() => parseProposalContent('{"action":"TRANSFER","confidence":0.8}'), /unsupported action/);
  assert.throws(() => parseProposalContent('{"action":"HOLD","confidence":1.5}'), /invalid confidence/);
});

test("SOL paper BUY preserves the configured cash reserve", () => {
  const initial = { cashUsd: 5, sol: 0, lastTradeAt: null };
  const result = executePaperTrade("BUY_SOL", initial, 100, config, new Date("2026-01-01T00:00:00Z"));
  assert.ok(result.trade);
  assert.ok(result.state.cashUsd >= 5 * 0.25);
});

test("SOL paper BUY refuses to exceed the exposure cap", () => {
  const initial = { cashUsd: 2, sol: 0.04, lastTradeAt: null };
  const result = executePaperTrade("BUY_SOL", initial, 100, config, new Date("2026-01-01T00:00:00Z"));
  assert.equal(result.trade, null);
  assert.equal(result.state.cashUsd, 2);
});

test("SOL risk engine blocks a BUY when the cash reserve would be breached", () => {
  const state = { cashUsd: 0.6, sol: 0, peakEquityUsd: 0.6, lastTradeAt: null };
  const result = validateProposal({ action: "BUY_SOL", confidence: 0.99 }, state, { SOL: 100 }, config);
  assert.equal(result.allowed, false);
  assert.match(result.reason, /Cash reserve/);
});
