# Solana AI Paper Agent

An educational **paper-trading simulator**. It reads public SOL/USDC prices, optionally asks an OpenRouter model for a proposal, applies independent risk checks, and records hypothetical trades in a $5 simulated portfolio.

> **Safety boundary:** This repository does not connect to a wallet, request a seed phrase/private key, sign transactions, or send swaps. No real funds are used. Do not add wallet secrets or transaction-signing code.

## Features

- Hourly GitHub Actions run, plus a manual run.
- $5 simulated starting cash.
- SOL-only simulated exposure; cash is held as USD/USDC.
- Optional OpenRouter model using JSON-mode responses and strict schema validation. Invalid, truncated, or unavailable AI responses safely fall back to HOLD.
- Trade-size cap, confidence threshold, cooldown, and drawdown circuit breaker.
- Simulated fees and slippage.
- Persistent simulated portfolio and trade history in `data/state.json`.
- Compact per-run dashboard history in `data/metrics.json` (last 500 successful runs).
- Minimal, dark-mode-first read-only dashboard in `docs/index.html`, with a light/dark toggle and automatic refresh.\n- Optional live SOL balance monitor using a public Solana address entered in the browser; the address is saved locally in that browser and never committed to the repository.\n- Read-only Solana token market explorer powered by DexScreener search, showing token identity, price, 24h change, liquidity, and volume.
- Dashboard snapshot in `docs/data/status.json`, updated after every successful agent run.
- Node.js tests for paper execution, risk checks, and malformed AI responses.
- Automatic checks on code changes; paper-data commits do not retrigger the agent workflow.

## Dashboard

The dashboard is a static GitHub Pages site. It reads only the public simulation files in this repository; it cannot control the agent or submit trades.

1. Open **Settings → Pages** in the repository.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.
3. The `Deploy Natsu Dashboard` workflow will publish the site after the dashboard files are pushed. You can also run it from **Actions → Deploy Natsu Dashboard → Run workflow**.
4. Your dashboard URL will be `https://husky-696.github.io/solana-ai-paper-agent-Natsu-/`.

The page refreshes the repository data and optional wallet balance every 60 seconds. The token explorer searches live Solana pairs on demand. The agent itself still runs hourly, so the dashboard displays the latest recorded paper decision rather than generating new decisions every minute. The wallet monitor is read-only: it calls Solana mainnet `getBalance`, stores only the public address in browser local storage, and never asks for a seed phrase or private key.\n\n**Current strategy scope:** Natsu's paper execution engine still simulates SOL only. The token explorer is a market research panel, not a token-trading engine. Token-specific paper execution must not be described as active until the strategy, per-token accounting, liquidity checks, and tests are implemented.

## Setup

1. Open **Settings → Secrets and variables → Actions** in this repository.
2. Optionally add a repository secret named `OPENROUTER_API_KEY` if you want AI proposals. Leave it unset to run in HOLD-only safe mode.
3. Optionally add a repository variable named `OPENROUTER_MODEL` with a model ID available to your OpenRouter account.
4. Go to **Actions → Hourly Paper Agent → Run workflow** to test it manually.

The scheduled workflow runs once per hour. Code changes also trigger a test/run workflow; updates to `data/state.json` or `data/metrics.json` alone do not retrigger it. The state-save step rebases before pushing and stops rather than overwriting conflicting paper data. GitHub Actions needs repository contents write permission to commit the updated simulation files.

## Run locally

Requires Node.js 20 or newer.

```bash
npm test
npm start
```

To enable the optional model locally, set `OPENROUTER_API_KEY` in your shell. Never commit API keys or `.env` files.

## Configuration

Edit `config.json`. All monetary amounts are USD and all trades are hypothetical.

- `maxTradeUsd`: maximum notional size per simulated trade.
- `maxPortfolioDrawdownPct`: stop simulated trading after this drawdown from the peak.
- `cooldownHours`: minimum time between simulated trades.
- `minConfidence`: minimum model confidence.
- `tradeFeePct`, `slippagePct`: assumed costs applied by the simulator.

To reset the simulation, restore `data/state.json` and `data/metrics.json` to their initial values and commit the changes.

## Limitations

This is a small prototype, not investment advice or a reliable trading system. AI outputs can be wrong, price APIs can fail or rate-limit, and simulated fills do not represent real execution. The baseline comparison is simply keeping the original $5 as cash. This project intentionally has no live-trading mode.
