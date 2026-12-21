export function executePaperTrade(action, state, price, config, now = new Date()) {
  if (action === "HOLD") return { state, trade: null };
  const equity = state.cashUsd + state.sol * price;
  const requestedUsd = Math.min(config.maxTradeUsd, equity * 0.2);
  const feeRate = config.tradeFeePct / 100;
  const slippageRate = config.slippagePct / 100;

  if (action === "BUY_SOL") {
    const reserveUsd = equity * ((config.cashReservePct ?? 0) / 100);
    const cashAvailable = Math.max(0, state.cashUsd - reserveUsd);
    const exposureLimitUsd = equity * ((config.maxExposurePct ?? 100) / 100);
    const exposureRoomUsd = Math.max(0, exposureLimitUsd - state.sol * price);
    const spend = Math.min(requestedUsd, cashAvailable / (1 + feeRate), exposureRoomUsd);
    if (spend < 0.5) return { state, trade: null };
    const fee = spend * feeRate;
    const effectivePrice = price * (1 + slippageRate);
    const receivedSol = (spend - fee) / effectivePrice;
    const next = {
      ...state,
      cashUsd: state.cashUsd - spend,
      sol: state.sol + receivedSol,
      lastTradeAt: now.toISOString()
    };
    return {
      state: next,
      trade: { at: now.toISOString(), action, priceUsd: price, usd: spend, feeUsd: fee, slippagePct: config.slippagePct, sol: receivedSol }
    };
  }

  if (action === "SELL_SOL") {
    const sellUsd = Math.min(requestedUsd, state.sol * price);
    if (sellUsd < 0.5) return { state, trade: null };
    const soldSol = sellUsd / price;
    const fee = sellUsd * feeRate;
    const proceeds = sellUsd * (1 - slippageRate) - fee;
    const next = {
      ...state,
      cashUsd: state.cashUsd + proceeds,
      sol: state.sol - soldSol,
      lastTradeAt: now.toISOString()
    };
    return {
      state: next,
      trade: { at: now.toISOString(), action, priceUsd: price, usd: sellUsd, feeUsd: fee, slippagePct: config.slippagePct, sol: -soldSol }
    };
  }

  throw new Error(`Unsupported paper action: ${action}`);
}
