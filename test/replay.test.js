import test from "node:test";
import assert from "node:assert/strict";
import { recordCandidateSignal, summarizeReplay, updateSignalOutcomes } from "../src/replay.js";
const candidate = { mint: "MintA", symbol: "AAA", priceUsd: 10, eligible: true };
const proposal = { action: "BUY", mint: "MintA", confidence: 0.9 };
test("records only exact eligible BUY proposals", () => {
  const ledger = { signals: [] };
  assert.equal(recordCandidateSignal(ledger, candidate, proposal, true, new Date("2026-01-01T00:00:00Z")), true);
  assert.equal(recordCandidateSignal(ledger, { ...candidate, eligible: false }, proposal), false);
  assert.equal(recordCandidateSignal(ledger, candidate, { ...proposal, mint: "Other" }), false);
  assert.equal(ledger.signals.length, 1);
  assert.equal(ledger.signals[0].riskAccepted, true);
});
test("records matured forward outcomes after estimated round-trip costs", () => {
  const ledger = { signals: [] };
  recordCandidateSignal(ledger, candidate, proposal, false, new Date("2026-01-01T00:00:00Z"));
  updateSignalOutcomes(ledger, [{ ...candidate, priceUsd: 11 }], new Date("2026-01-01T04:00:00Z"));
  assert.ok(ledger.signals[0].outcomes["30m"].netReturnPct > 0);
  assert.ok(ledger.signals[0].outcomes["1h"].netReturnPct > 0);
  assert.ok(ledger.signals[0].outcomes["4h"].netReturnPct > 0);
  assert.equal(summarizeReplay(ledger)["4h"].samples, 1);
});
test("does not score a signal before its horizon or without fresh eligible price", () => {
  const ledger = { signals: [] };
  recordCandidateSignal(ledger, candidate, proposal, false, new Date("2026-01-01T00:00:00Z"));
  updateSignalOutcomes(ledger, [{ ...candidate, eligible: false, priceUsd: 12 }], new Date("2026-01-01T00:45:00Z"));
  assert.equal(ledger.signals[0].outcomes["30m"], undefined);
  updateSignalOutcomes(ledger, [{ ...candidate, priceUsd: 12 }], new Date("2026-01-01T00:20:00Z"));
  assert.equal(ledger.signals[0].outcomes["30m"], undefined);
});
