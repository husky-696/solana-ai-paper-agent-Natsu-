# Natsu — Solana Paper Research Agent

Natsu is an educational **paper-trading research prototype**. It reads public SOL market data, asks an OpenRouter LLM for a structured proposal, applies independent risk checks, and records hypothetical SOL trades in a small simulated portfolio.

> **Simulation only.** Natsu does not connect to a wallet for signing, request seed phrases/private keys, submit swaps, or move real funds. The dashboard's wallet panel is read-only and uses a public address.

## What it does

- Hourly scheduled paper-agent runs and manual runs from GitHub Actions.
- SOL price, 1-hour/24-hour change, volume and liquidity from DexScreener, with CoinGecko price fallback.
- OpenRouter model analysis using market context and simulated portfolio state.
- Visible LLM status in the dashboard: connected, error/fallback, or not configured; model name and latency are recorded per run.
- Independent risk checks, confidence threshold, cooldown, drawdown guard, simulated fees and slippage.
- $5 hypothetical starting balance and SOL-only paper execution.
- Read-only live wallet panel: native SOL and SPL / Token-2022 balances from Solana RPC, with optional USD estimates from DexScreener.
- Minimal dark-first dashboard with automatic refresh.

## Dashboard

Open: https://husky-696.github.io/solana-ai-paper-agent-Natsu-/

The wallet panel reads the public Solana address directly from mainnet RPC and never uses the saved paper portfolio JSON as a wallet-balance source. Wallet USD values are estimates and may be unavailable for unsupported tokens.

The rest of the dashboard shows the paper portfolio, the latest LLM proposal, risk-check result and simulated trades. The dashboard is read-only.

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

The current execution engine simulates SOL only. The LLM proposes an action; it does not bypass the independent risk checks. If market data or the model is unavailable or malformed, Natsu safely falls back to HOLD and records the reason.

This is a learning project, not investment advice or a reliable trading system. AI outputs can be wrong, public APIs can rate-limit, and simulated fills do not represent real execution.
