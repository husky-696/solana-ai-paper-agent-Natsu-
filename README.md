# Natsu — Solana Paper Research Agent

Natsu is an educational **paper-only research simulator** with separate SOL and SPL research engines. It reads public market data, asks OpenRouter for schema-constrained proposals, validates those proposals with deterministic rules, and records hypothetical trades in separate simulated portfolios.

> **Paper mode is hard-locked.** Natsu has no live executor, wallet signer, swap submission path or private-key handling. The `NATSU_EXECUTION_MODE` setting accepts only `paper`. The dashboard's wallet panel is read-only and uses a public address.

## What it does

- 30-minute scheduled paper-agent runs and manual runs from GitHub Actions.
- SOL price, 1-hour/24-hour change, volume and liquidity from DexScreener, with CoinGecko price fallback.
- Hybrid decision pipeline: OpenRouter proposes a structured decision; deterministic scanner, proposal validation, risk limits and paper executor independently decide whether a simulated trade is allowed.
- Shared OpenRouter client with strict JSON Schema output, provider parameter compatibility routing, timeout handling and fail-closed HOLD behavior.
- Visible LLM status in the dashboard: connected, error/fallback, or not configured; model name and latency are recorded per run.
- Independent risk checks, confidence threshold, cooldown, drawdown guard, simulated fees and slippage.
- Separate $5 hypothetical SOL and SPL starting balances; SPL positions are tracked independently.
- SPL discovery from DexScreener discovery feeds plus Jupiter top-traded tokens. Candidates are enriched in one batched Jupiter Tokens API lookup and screened for verification/organic score, mint and freeze authority status, holder concentration, suspicious-token flags, liquidity, volume, balanced buy/sell activity, age and volatility. Missing Jupiter risk metadata fails closed for eligibility.
- SPL paper execution with a separate portfolio, maximum three open positions, a 20% per-position equity cap, 60% total exposure cap, 25% cash reserve, confidence threshold, cooldown, simulated fees and slippage, and a peak-to-trough drawdown guard.
- Read-only live wallet panel: native SOL and SPL / Token-2022 balances from Solana RPC, with optional USD estimates from DexScreener.
- Minimal dark-first dashboard with automatic refresh.

## Dashboard

Open: https://husky-696.github.io/solana-ai-paper-agent-Natsu-/

The wallet panel reads the public Solana address directly from mainnet RPC and never uses the saved paper portfolio JSON as a wallet-balance source. Wallet USD values are estimates and may be unavailable for unsupported tokens.

The dashboard keeps SOL and SPL paper portfolios separate. The SPL section shows scanner candidates, eligibility, AI status, open simulated positions and the latest decision. The dashboard is read-only.

## Configure OpenRouter

1. Open **Settings → Secrets and variables → Actions** in this repository.
2. Add a repository secret named `OPENROUTER_API_KEY`.
3. Optionally add a repository variable named `OPENROUTER_MODEL`. If omitted, Natsu uses `openrouter/auto`.
4. Open **Actions → Hourly Paper Agent → Run workflow** to run a fresh analysis immediately.

The key is read only by the GitHub Actions runner. Never put it in browser code, the dashboard, source files, commits or chat messages. If a key has been exposed, revoke it and create a replacement.

## Run locally

Requires Node.js 20 or newer.

```bash
npm test
npm start
```

Set `OPENROUTER_API_KEY` in the local shell environment to enable model analysis. Never commit a key or `.env` file.

## Risk and limitations

Both engines are simulation-only. The SPL scanner is selective and may return no eligible candidates; the SPL AI then skips analysis and holds. The LLM cannot choose a token outside the scanner's eligible list or sell a token that is not held. Independent limits still apply. OpenRouter structured output constrains response shape; it does not make the model's market analysis correct. Missing data, failed model calls or invalid proposals result in HOLD.

The SPL discovery feed is not a complete list of every Solana token. Jupiter verification and audit metadata are screening signals, not endorsements or guarantees. Tokens without the required Jupiter metadata, disabled mint/freeze authorities, or acceptable holder concentration are excluded from eligibility. These checks still cannot prove a token is safe, liquid at a simulated fill, or free from manipulation. Treat all displayed returns as hypothetical; hourly snapshots cannot establish consistent profitability.

This is a learning project, not investment advice or a reliable trading system. AI outputs can be wrong, public APIs can rate-limit, and simulated fills do not represent real execution.

## Short-horizon paper evaluation

- The SPL dashboard displays a token only when the AI proposes it, the scanner confirms it is eligible, and the independent paper risk engine accepts the simulated BUY.
- Scanner pair requests run concurrently to reduce scan latency.
- Forward signal replay records 30-minute, 1-hour, and 4-hour outcomes for model-proposed entries. Estimated round-trip fees and slippage are deducted from those observations.
- This is forward paper evaluation, not a historical backtest. It needs time to collect observations and does not predict or guarantee future performance.
- Live execution remains disabled; no wallet signing or real swaps are available.
