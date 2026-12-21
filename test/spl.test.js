import test from "node:test";
import assert from "node:assert/strict";
import { parseSplProposal, markSplPortfolio, executeSplPaperProposal } from "../src/spl.js";

const candidate = { mint: "Mint111", symbol: "TEST", priceUsd: 2, liquidityUsd: 150000, volume24hUsd: 80000, eligible: true };
const state = { cashUsd: 5, startingCashUsd: 5, marketValueUsd: 0, equityUsd: 5, pnlUsd: 0, pnlPct: 0, lastTradeAt: null, positions: [], trades: [] };

test("SPL model cannot select a mint outside the eligible scanner list", () => {
  assert.throws(() => parseSplProposal('{"action":"BUY","mint":"FakeMint","confidence":0.9}', [candidate], []), /outside the eligible/);
});

test("SPL model cannot sell a token that is not held", () => {
  assert.throws(() => parseSplProposal('{"action":"SELL","mint":"Mint111","confidence":0.9}', [candidate], []), /not held/);
});

test("SPL paper BUY creates a simulated position only", () => {
  const proposal = { action: "BUY", mint: "Mint111", confidence: 0.9, reason: "Test" };
  const result = executeSplPaperProposal(proposal, state, [candidate], new Date("2026-01-01T00:00:00Z"));
  assert.equal(result.trade.action, "BUY");
  assert.equal(result.state.positions.length, 1);
  assert.ok(result.state.cashUsd < 5);
  assert.equal(state.cashUsd, 5);
});

test("SPL paper engine holds when confidence is too low", () => {
  const result = executeSplPaperProposal({ action: "BUY", mint: "Mint111", confidence: 0.5 }, state, [candidate], new Date("2026-01-01T00:00:00Z"));
  assert.equal(result.trade, null);
  assert.equal(result.state.cashUsd, 5);
});

test("SPL portfolio marks open positions to market", () => {
  const marked = markSplPortfolio({ ...state, cashUsd: 3, positions: [{ mint: "Mint111", symbol: "TEST", amount: 1, entryPriceUsd: 2, currentPriceUsd: 2, costUsd: 2 }] }, [{ ...candidate, priceUsd: 3 }]);
  assert.equal(marked.marketValueUsd, 3);
  assert.equal(marked.equityUsd, 6);
});
