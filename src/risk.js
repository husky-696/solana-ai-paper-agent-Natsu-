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

  if (proposal.action === "BUY_SOL") {
    if (state.cashUsd < 0.5) return { allowed: false, reason: "Insufficient simulated cash" };
    const exposurePct = equity > 0 ? (state.sol * prices.SOL / equity) * 100 : 100;
    if (exposurePct >= config.maxExposurePct) return { allowed: false, reason: "Maximum simulated SOL exposure reached" };
    const reserveUsd = equity * (config.cashReservePct / 100);
    if (state.cashUsd - reserveUsd < 0.5) return { allowed: false, reason: "Cash reserve protection is active" };
  }
  if (proposal.action === "SELL_SOL" && state.sol * prices.SOL < 0.5) {
    return { allowed: false, reason: "Insufficient simulated SOL value" };
  }
  return { allowed: true, reason: "Risk checks passed" };
}
