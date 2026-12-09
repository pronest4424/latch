// Usage: npx tsx scripts/inspect.ts <address> [mainnet|testnet]
import { inspect } from "../src/lib/inspect/inspect";
const [addr, net = "mainnet"] = process.argv.slice(2);
inspect(net as "mainnet" | "testnet", addr).then((r) => console.log(JSON.stringify(r, null, 1)), (e) => { console.error(e.message); process.exit(1); });
