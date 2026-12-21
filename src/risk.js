export function validateProposal(proposal, state, prices, config, now = Date.now()) {
  if (proposal.action === "HOLD") return { allowed: false, reason: proposal.reason || "Model chose HOLD" };
  if (proposal.confidence < config.minConfidence) return { allowed: false, reason: "Confidence below configured minimum" };

  const equity = state.cashUsd + state.sol * prices.SOL;
  const peak = Math.max(state.peakEquityUsd || equity, equity);
  const drawdownPct = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
  if (drawdownPct >= config.maxPortfolioDrawdownPct) {
    return { allowed: false, reason: "Drawdown circuit breaker active" };
  }

  if (state.lastTradeAt) {
    const elapsedHours = (now - Date.parse(state.lastTradeAt)) / 3600000;
    if (elapsedHours < config.cooldownHours) return { allowed: false, reason: "Trade cooldown active" };
  }

  if (proposal.action === "BUY_SOL" && state.cashUsd < 0.5) {
    return { allowed: false, reason: "Insufficient simulated cash" };
  }
  if (proposal.action === "SELL_SOL" && state.sol * prices.SOL < 0.5) {
    return { allowed: false, reason: "Insufficient simulated SOL value" };
  }
  return { allowed: true, reason: "Risk checks passed" };
}