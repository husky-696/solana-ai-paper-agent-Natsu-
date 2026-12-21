import test from "node:test";
import assert from "node:assert/strict";
import { parseSplProposal, markSplPortfolio, executeSplPaperProposal } from "../src/spl.js";

const candidate = { mint: "Mint111", symbol: "TEST", priceUsd: 2, liquidityUsd: 150000, volume24hUsd: 80000, eligible: true };
const state = { cashUsd: 5, startingCashUsd: 5, marketValueUsd: 0, equityUsd: 5, pnlUsd: 0, pnlPct: 0, peakEquityUsd: 5, lastTradeAt: null, positions: [], trades: [] };

test("SPL model cannot select a mint outside the eligible scanner list", () => {
  assert.throws(() => parseSplProposal('{"action":"BUY","mint":"FakeMint","confidence":0.9}', [candidate], []), /outside the eligible/);
});

test("SPL model cannot sell a token that is not held", () => {
  assert.throws(() => parseSplProposal('{"action":"SELL","mint":"Mint111","confidence":0.9}', [candidate], []), /not held/);
});

test("SPL paper BUY creates a simulated position and leaves input immutable", () => {
  const proposal = { action: "BUY", mint: "Mint111", confidence: 0.9, reason: "Test" };
  const result = executeSplPaperProposal(proposal, state, [candidate], new Date("2026-01-01T00:00:00Z"));
  assert.equal(result.trade.action, "BUY");
  assert.equal(result.state.positions.length, 1);
  assert.ok(result.state.cashUsd < 5);
  assert.equal(state.cashUsd, 5);
  assert.ok(result.state.cashUsd >= 3.75);
});

test("SPL paper engine holds when confidence is too low", () => {
  const result = executeSplPaperProposal({ action: "BUY", mint: "Mint111", confidence: 0.5 }, state, [candidate], new Date("2026-01-01T00:00:00Z"));
  assert.equal(result.trade, null);
  assert.equal(result.state.cashUsd, 5);
});

test("SPL portfolio marks open positions to market and tracks peak drawdown", () => {
  const marked = markSplPortfolio({ ...state, cashUsd: 3, peakEquityUsd: 6, positions: [{ mint: "Mint111", symbol: "TEST", amount: 1, entryPriceUsd: 2, currentPriceUsd: 2, costUsd: 2 }] }, [{ ...candidate, priceUsd: 3 }]);
  assert.equal(marked.marketValueUsd, 3);
  assert.equal(marked.equityUsd, 6);
  assert.equal(marked.drawdownPct, 0);
});

test("SPL paper engine refuses to buy a token that fails eligibility", () => {
  const result = executeSplPaperProposal({ action: "BUY", mint: "Mint111", confidence: 0.99 }, state, [{ ...candidate, eligible: false }], new Date("2026-01-01T00:00:00Z"));
  assert.equal(result.trade, null);
  assert.match(result.reason, /no longer passes/);
});

test("SPL paper engine preserves cash reserve and caps exposure", () => {
  const crowded = {
    ...state,
    cashUsd: 2,
    marketValueUsd: 3,
    equityUsd: 5,
    positions: [
      { mint: "Other1", symbol: "A", amount: 1, currentPriceUsd: 1, costUsd: 1 },
      { mint: "Other2", symbol: "B", amount: 1, currentPriceUsd: 1, costUsd: 1 }
    ]
  };
  const result = executeSplPaperProposal({ action: "BUY", mint: "Mint111", confidence: 0.99 }, crowded, [candidate], new Date("2026-01-01T00:00:00Z"));
  assert.equal(result.trade, null);
  assert.match(result.reason, /Allocation rules preserve cash/);
});

test("SPL paper engine refuses stale-price exits", () => {
  const heldState = { ...state, cashUsd: 3, positions: [{ mint: "Mint111", symbol: "TEST", amount: 1, currentPriceUsd: 2, costUsd: 2 }] };
  const result = executeSplPaperProposal({ action: "SELL", mint: "Mint111", confidence: 0.99 }, heldState, [], new Date("2026-01-01T00:00:00Z"));
  assert.equal(result.trade, null);
  assert.match(result.reason, /stale price/);
});
