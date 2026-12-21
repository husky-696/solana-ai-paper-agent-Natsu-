const SOL_MINT = "So11111111111111111111111111111111111111112";
const DEX_URL = `https://api.dexscreener.com/tokens/v1/solana/${SOL_MINT}`;
const COINGECKO_URL = "https://api.coingecko.com/api/v3/simple/price?ids=solana,usd-coin&vs_currencies=usd&include_24hr_change=true";

async function readDexMarket() {
  const response = await fetch(DEX_URL, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`DexScreener HTTP ${response.status}`);
  const pairs = await response.json();
  const pair = (Array.isArray(pairs) ? pairs : [])
    .filter(item => item?.baseToken?.address === SOL_MINT && Number(item?.priceUsd) > 0)
    .sort((a, b) => Number(b?.liquidity?.usd || 0) - Number(a?.liquidity?.usd || 0))[0];
  if (!pair) throw new Error("No liquid SOL/USD market pair returned");
  return {
    SOL: Number(pair.priceUsd),
    market: {
      change1hPct: Number(pair.priceChange?.h1 || 0),
      change24hPct: Number(pair.priceChange?.h24 || 0),
      volume24hUsd: Number(pair.volume?.h24 || 0),
      liquidityUsd: Number(pair.liquidity?.usd || 0),
      source: "DexScreener"
    }
  };
}

async function readCoinGeckoFallback() {
  const response = await fetch(COINGECKO_URL, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error(`CoinGecko HTTP ${response.status}`);
  const data = await response.json();
  const SOL = Number(data?.solana?.usd);
  const USDC = Number(data?.["usd-coin"]?.usd);
  if (!Number.isFinite(SOL) || SOL <= 0 || !Number.isFinite(USDC) || USDC <= 0) {
    throw new Error("CoinGecko returned invalid prices");
  }
  return {
    SOL,
    USDC,
    market: {
      change1hPct: null,
      change24hPct: Number(data?.solana?.usd_24h_change ?? 0),
      volume24hUsd: null,
      liquidityUsd: null,
      source: "CoinGecko fallback"
    }
  };
}

export async function getPrices() {
  let market;
  try {
    market = await readDexMarket();
  } catch (dexError) {
    console.warn(`DexScreener market data unavailable: ${dexError.message}; trying CoinGecko.`);
    market = await readCoinGeckoFallback();
  }

  let USDC = 1;
  try {
    const response = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=usd-coin&vs_currencies=usd", {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(8000)
    });
    if (response.ok) {
      const data = await response.json();
      const candidate = Number(data?.["usd-coin"]?.usd);
      if (Number.isFinite(candidate) && candidate > 0) USDC = candidate;
    }
  } catch (error) {
    console.warn(`USDC reference unavailable; using $1.00: ${error.message}`);
  }

  return { ...market, USDC, fetchedAt: new Date().toISOString() };
}
