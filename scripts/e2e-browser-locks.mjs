#!/usr/bin/env node
// Drives the real console in a browser against a local chain (anvil, chain id 46630) with a stand-in wallet that
// forwards to anvil's unlocked dev account. Covers: generate a key, create an account, pay from it with an ML-DSA
// signature, deploy a controller, queue + cancel + queue + (time travel) + execute.
// Usage: node scripts/e2e-browser-locks.mjs http://localhost:3201 http://127.0.0.1:8546
// Needs playwright-core and an installed Chrome or Edge: npm i --no-save playwright-core
let chromium;
try {
  ({ chromium } = await import("playwright-core"));
} catch {
  console.error("This test needs playwright-core: npm i --no-save playwright-core");
  process.exit(1);
}

const [base = "http://localhost:3201", rpc = "http://127.0.0.1:8546"] = process.argv.slice(2);
const DEV = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const PW = "correct horse battery staple";
const call = async (method, params = []) => {
  const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
};
const step = (s) => console.log(`- ${s}`);

const browser = await (async () => {
  for (const channel of ["chrome", "msedge", undefined]) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch {}
  }
  throw new Error("no browser");
})();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !/favicon|Failed to load resource/.test(m.text()) && errors.push(m.text()));
page.on("dialog", (d) => d.accept());

await page.addInitScript(
  ({ rpc, dev }) => {
    const listeners = {};
    const provider = {
      async request({ method, params }) {
        if (method === "eth_requestAccounts" || method === "eth_accounts") return [dev];
        if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return null;
        if (method === "eth_sendTransaction") params = [{ ...params[0], from: dev }];
        const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params: params ?? [] }) });
        const j = await r.json();
        if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code });
        return j.result;
      },
      on: (e, f) => ((listeners[e] ||= []).push(f), provider),
      removeListener: () => provider,
    };
    const info = { uuid: "e2e-wallet", name: "Test wallet", icon: "", rdns: "dev.latch.e2e" };
    const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }));
    window.addEventListener("eip6963:requestProvider", announce);
    announce();
  },
  { rpc, dev: DEV },
);

async function connect() {
  const btn = page.getByRole("button", { name: "Connect wallet" });
  if (await btn.count()) {
    await btn.click();
    await page.getByRole("button", { name: "Test wallet" }).click();
  }
}
async function signInDialog() {
  const dlg = page.getByRole("dialog");
  await dlg.waitFor({ timeout: 20_000 });
  await dlg.getByLabel(/Password for/).fill(PW);
  await dlg.getByRole("button", { name: "Words match, sign" }).click();
}

try {
  step("generate an ML-DSA-44 key");
  await page.goto(`${base}/console/keys`);
  await page.getByLabel("Label (optional)").fill("e2e admin");
  await page.getByLabel(/^Password \(12\+/).fill(PW);
  await page.getByLabel("Repeat password").fill(PW);
  await page.getByRole("button", { name: "Generate key" }).click();
  await page.getByText("Key created.").waitFor({ timeout: 60_000 });

  step("create an account (limit 0.5 ETH/day)");
  await page.goto(`${base}/console/accounts`);
  await connect();
  await page.getByText(/^0x[0-9a-fA-F]{40}$/).first().waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByText(/Account created in block/).waitFor({ timeout: 60_000 });
  const accHref = await page.getByRole("link", { name: "Open it" }).getAttribute("href");
  const account = accHref.split("/").pop().split("?")[0];
  step(`account ${account}`);

  step("fund it with 1 ETH from another dev account");
  await call("eth_sendTransaction", [{ from: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", to: account, value: "0xde0b6b3a7640000" }]);

  step("pay 0.1 ETH with an ML-DSA signature");
  const recipient = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
  const before = BigInt(await call("eth_getBalance", [recipient, "latest"]));
  await page.goto(`${base}${accHref}`);
  await connect();
  await page.getByRole("tab", { name: "Pay or call" }).waitFor({ timeout: 30_000 });
  await page.getByLabel("Recipient address").fill(recipient);
  await page.getByLabel("ETH value").fill("0.1");
  await page.getByRole("button", { name: "Sign and send" }).click();
  await signInDialog();
  await page.getByText("Done.").waitFor({ timeout: 60_000 });
  const after = BigInt(await call("eth_getBalance", [recipient, "latest"]));
  if (after - before !== BigInt("100000000000000000")) throw new Error(`recipient got ${after - before} wei`);
  step("recipient received exactly 0.1 ETH");

  step("over the daily limit is refused before the wallet");
  await page.getByLabel("ETH value").fill("0.6");
  await page.getByRole("button", { name: "Sign and send" }).click();
  await page.getByText(/only .* ETH is left under today's limit/).waitFor({ timeout: 10_000 });

  step("deploy a controller with a 1 hour delay");
  await page.goto(`${base}/console/controllers`);
  await connect();
  await page.getByText("1 hour", { exact: true }).click();
  await page.getByText(/^0x[0-9a-fA-F]{40}$/).first().waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Deploy controller" }).click();
  await page.getByText("Controller deployed.").waitFor({ timeout: 60_000 });
  const ctrlHref = await page.getByRole("link", { name: "Open it to adopt a contract" }).getAttribute("href");

  step("queue a delay change, then cancel it");
  await page.goto(`${base}${ctrlHref}`);
  await connect();
  await page.getByLabel("What to change").selectOption("delay");
  await page.getByLabel(/New delay in hours/).fill("2");
  await page.getByRole("button", { name: "Sign and queue" }).click();
  await signInDialog();
  await page.getByText("Done.").first().waitFor({ timeout: 60_000 });
  await page.reload();
  await connect();
  await page.getByText("waiting").first().waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Cancel" }).first().click();
  await signInDialog();
  await page.getByText("Done.").first().waitFor({ timeout: 60_000 });
  await page.reload();
  await page.getByText("cancelled").first().waitFor({ timeout: 30_000 });

  step("queue again, jump 1 hour, execute");
  await connect();
  await page.getByLabel("What to change").selectOption("delay");
  await page.getByLabel(/New delay in hours/).fill("3");
  await page.getByRole("button", { name: "Sign and queue" }).click();
  await signInDialog();
  await page.getByText("Done.").first().waitFor({ timeout: 60_000 });
  await call("evm_increaseTime", [3700]);
  await call("evm_mine", []);
  // the page counts with the browser clock; anvil is now ahead, so reload with a shifted clock
  await page.clock?.install?.({ time: Date.now() + 3700 * 1000 }).catch(() => {});
  await page.reload();
  await connect();
  await page.getByRole("button", { name: "Execute" }).first().click({ timeout: 30_000 });
  await page.getByText("Executed.").waitFor({ timeout: 60_000 });
  const ctrl = ctrlHref.split("/").pop().split("?")[0];
  const delay = BigInt(await call("eth_call", [{ to: ctrl, data: "0x6a42b8f8" }, "latest"]));
  if (delay !== BigInt(3 * 3600)) throw new Error(`controller delay is ${delay}, expected 10800`);
  step("controller delay is now 3 hours on-chain");

  step("portfolio lists both");
  await page.goto(`${base}/console/portfolio`);
  await page.getByText("Holdings").waitFor();
  await page.screenshot({ path: ".check/e2e-portfolio.png", fullPage: true });

  if (errors.length) throw new Error(`console errors: ${errors.slice(0, 3).join(" | ")}`);
  console.log("\nE2E PASS");
} catch (e) {
  await page.screenshot({ path: ".check/e2e-fail.png", fullPage: true }).catch(() => {});
  console.error(`\nE2E FAIL: ${e.message.split("\n")[0]}`);
  if (errors.length) console.error(`console errors: ${errors.slice(0, 5).join(" | ")}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
