const COINGECKO_URL = "https://api.coingecko.com/api/v3/simple/price?ids=solana,usd-coin&vs_currencies=usd";

export async function getPrices() {
  const response = await fetch(COINGECKO_URL, {
    headers: { "accept": "application/json" },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`Price API returned HTTP ${response.status}`);
  const data = await response.json();
  const sol = Number(data?.solana?.usd);
  const usdc = Number(data?.["usd-coin"]?.usd);
  if (!Number.isFinite(sol) || sol <= 0 || !Number.isFinite(usdc) || usdc <= 0) {
    throw new Error("Price API returned invalid SOL/USDC prices");
  }
  return { SOL: sol, USDC: usdc, fetchedAt: new Date().toISOString() };
}