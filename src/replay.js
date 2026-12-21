const HORIZONS = [{ key: "30m", ms: 30 * 60_000 }, { key: "1h", ms: 60 * 60_000 }, { key: "4h", ms: 4 * 60 * 60_000 }];
const FEE_RATE = 0.002;
const SLIPPAGE_RATE = 0.005;

export function updateSignalOutcomes(ledger, candidates, now = new Date()) {
  const prices = new Map(candidates.filter(item => item?.eligible && Number(item.priceUsd) > 0).map(item => [item.mint, Number(item.priceUsd)]));
  for (const signal of ledger.signals || []) {
    const price = prices.get(signal.mint);
    if (!(price > 0)) continue;
    const elapsed = now.getTime() - Date.parse(signal.at);
    for (const horizon of HORIZONS) {
      if (signal.outcomes?.[horizon.key] || elapsed < horizon.ms) continue;
      const entry = Number(signal.entryPriceUsd);
      if (!(entry > 0)) continue;
      const netMultiplier = (price * (1 - SLIPPAGE_RATE) * (1 - FEE_RATE)) / (entry * (1 + SLIPPAGE_RATE) * (1 + FEE_RATE));
      signal.outcomes ||= {};
      signal.outcomes[horizon.key] = { observedAt: now.toISOString(), exitPriceUsd: price, netReturnPct: Number(((netMultiplier - 1) * 100).toFixed(4)) };
    }
  }
  ledger.signals = (ledger.signals || []).slice(-500);
  return ledger;
}

export function recordCandidateSignal(ledger, candidate, proposal, riskAccepted = false, now = new Date()) {
  if (!candidate?.eligible || proposal?.action !== "BUY" || candidate.mint !== proposal.mint || !(Number(candidate.priceUsd) > 0)) return false;
  ledger.signals ||= [];
  ledger.signals.push({ at: now.toISOString(), mint: candidate.mint, symbol: candidate.symbol, entryPriceUsd: Number(candidate.priceUsd), confidence: Number(proposal.confidence), riskAccepted: Boolean(riskAccepted), outcomes: {} });
  ledger.signals = ledger.signals.slice(-500);
  return true;
}

export function summarizeReplay(ledger) {
  const signals = ledger.signals || [];
  return Object.fromEntries(HORIZONS.map(({ key }) => {
    const values = signals.map(signal => signal.outcomes?.[key]?.netReturnPct).filter(Number.isFinite);
    return [key, { samples: values.length, winRatePct: values.length ? Number((values.filter(value => value > 0).length / values.length * 100).toFixed(2)) : 0, avgNetReturnPct: values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4)) : 0 }];
  }));
}
