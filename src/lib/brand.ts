// Rename the project here. Story: a latch holds a door until the right key lifts it; the keys here are lattices
// (ML-DSA) and hash trees (SLH-DSA), and the controller's timelock is the latch everyone can watch.
export const BRAND = {
  name: "Latch",
  domain: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
  tagline: "Post-quantum keys for the contracts and treasuries on Robinhood Chain.",
  cli: "latchkit",
  token: {
    symbol: "LATCH",
    // The official LATCH token (ERC-20, Robinhood Chain mainnet). NEXT_PUBLIC_TOKEN_ADDRESS overrides it.
    address: process.env.NEXT_PUBLIC_TOKEN_ADDRESS?.trim() || "0x06629946F09d1ccC242a45e15836376DD45607A0",
    discountBps: 1500,
    minHolding: BigInt(1_000_000),
  },
  repo: process.env.NEXT_PUBLIC_REPO_URL ?? "",
  x: "https://x.com/Latchquant",
} as const;
