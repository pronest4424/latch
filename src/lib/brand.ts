// Rename the project here. Story: a latch holds a door until the right key lifts it; the keys here are lattices
// (ML-DSA) and hash trees (SLH-DSA), and the controller's timelock is the latch everyone can watch.
export const BRAND = {
  name: "Latch",
  domain: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
  tagline: "Post-quantum keys for the contracts and treasuries on Robinhood Chain.",
  cli: "latchkit",
  token: {
    symbol: "LATCH",
    // No token exists. If one is ever launched, set its address and the holder rule turns on.
    address: process.env.NEXT_PUBLIC_TOKEN_ADDRESS ?? "",
    discountBps: 1500,
    minHolding: BigInt(1_000_000),
  },
  repo: process.env.NEXT_PUBLIC_REPO_URL ?? "",
  x: "https://x.com/Latchquant",
} as const;
