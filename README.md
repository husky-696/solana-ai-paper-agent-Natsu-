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
- Persistent portfolio and trade history in `data/state.json`.
- Node.js tests for paper execution, risk checks, and malformed AI responses.
- Automatic checks on code changes; portfolio-state commits do not retrigger the workflow.

## Setup

1. Open **Settings → Secrets and variables → Actions** in this repository.
2. Optionally add a repository secret named `OPENROUTER_API_KEY` if you want AI proposals. Leave it unset to run in HOLD-only safe mode.
3. Optionally add a repository variable named `OPENROUTER_MODEL` with a model ID available to your OpenRouter account.
4. Go to **Actions → Hourly Paper Agent → Run workflow** to test it manually.

The scheduled workflow runs once per hour. Code changes also trigger a test/run workflow; updates to `data/state.json` alone do not retrigger it. The state-save step rebases before pushing and stops rather than overwriting a conflicting remote state. GitHub Actions needs repository contents write permission to commit the updated simulated state.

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

To reset the simulation, restore `data/state.json` to its initial values and commit the change.

## Limitations

This is a small prototype, not investment advice or a reliable trading system. AI outputs can be wrong, price APIs can fail or rate-limit, and simulated fills do not represent real execution. The baseline comparison is simply keeping the original $5 as cash. This project intentionally has no live-trading mode.