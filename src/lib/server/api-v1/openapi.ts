// OpenAPI 3.1 description of the paid API, served at /api/v1/openapi.json. Prices are not part of it: they are set
// by environment and listed live at GET /api/v1.
const address = { type: "string", pattern: "^0x[0-9a-fA-F]{40}$", description: "EIP-55 address" };
const network = { name: "network", in: "query", required: false, schema: { type: "string", enum: ["mainnet", "testnet", "4663", "46630"], default: "mainnet" } };
const addr = (name = "address", description = "Contract (or wallet) address") => ({ name, in: "query", required: true, description, schema: address });
const envelope = {
  checked_at: { type: "string", format: "date-time" },
  block_number: { type: "string" },
  chain_id: { type: "integer", enum: [4663, 46630] },
  network: { type: "string" },
  disclaimer: { type: "string", const: "Facts, not advice. A low score is not a safety guarantee." },
  payment: { type: "object", properties: { mode: { type: "string", enum: ["free", "free-tier", "key", "x402"] }, free_calls_left_today: { type: "integer" } } },
};
const paid = {
  "402": {
    description:
      "Payment required. The PAYMENT-REQUIRED header is base64 JSON (x402 v2) with one `exact` requirement: USDG on eip155:4663, `amount` in base units (6 decimals), `payTo` the revenue wallet, `extra` {name: \"Global Dollar\", version: \"1\"}. Retry with PAYMENT-SIGNATURE, or send an API key with a prepaid balance.",
    headers: { "PAYMENT-REQUIRED": { schema: { type: "string" } }, "PAYMENT-RESPONSE": { schema: { type: "string" }, description: "On a refused payment: base64 SettlementResponse with success=false" } },
  },
  "400": { description: "Bad input or malformed payment. Never charged." },
  "502": { description: "The chain could not be read. Never charged." },
};
const ok = (props: Record<string, unknown>) => ({
  "200": {
    description: "Success. A paid x402 call carries PAYMENT-RESPONSE (base64 SettlementResponse with the settlement transaction).",
    headers: { "PAYMENT-RESPONSE": { schema: { type: "string" } }, "X-Latch-Balance": { schema: { type: "string" }, description: "API key balance left, USDG base units" } },
    content: { "application/json": { schema: { type: "object", properties: { ...props, ...envelope } } } },
  },
  ...paid,
});
const security = [{}, { apiKey: [] }, { x402: [] }];

export const OPENAPI = {
  openapi: "3.1.0",
  info: {
    title: "Latch API",
    version: "1.0.0",
    description:
      "Who can change a contract on Robinhood Chain, which of those keys a quantum computer could take, and how to move control to post-quantum keys. Read-only facts from the chain; not advice and not a safety guarantee. Never returns \"safe\". Charged only on a successful response.",
  },
  servers: [{ url: "https://www.latchlabs.tech/api/v1" }],
  components: {
    securitySchemes: {
      apiKey: { type: "http", scheme: "bearer", description: "lk_live_… key from POST /keys (wallet sign-in), with a prepaid USDG balance" },
      x402: { type: "apiKey", in: "header", name: "PAYMENT-SIGNATURE", description: "x402 v2 PaymentPayload, base64 JSON, scheme exact (EIP-3009 USDG)" },
    },
  },
  paths: {
    "/authority": {
      get: {
        summary: "Who controls a contract",
        description: "Owner, admin, proxy admin, multisig and signers, upgradeability, and who can pause, upgrade or mint.",
        parameters: [addr(), network],
        security,
        responses: ok({
          address,
          kind: { type: "string" },
          upgradeable: { type: "boolean" },
          implementation: { ...address, nullable: true },
          proxy_admin: { ...address, nullable: true },
          owner: { ...address, nullable: true },
          who_can: { type: "object", properties: { upgrade: { type: "array", items: address }, pause: { type: "array", items: address }, mint: { type: "array", items: address }, own: { type: "array", items: address }, admin: { type: "array", items: address } } },
          holders: { type: "array", items: { type: "object" } },
          summary: { type: "string" },
        }),
      },
    },
    "/exposure-score": {
      get: {
        summary: "Exposure score 0-100",
        description: "0 = every authority path ends in a post-quantum key (or no admin key was found); 100 = one exposed ECDSA key controls everything.",
        parameters: [addr(), network],
        security,
        responses: ok({ address, score: { type: "integer", minimum: 0, maximum: 100 }, complete: { type: "boolean", description: "false when a Safe, timelock or owned contract holds power but its signers could not be listed, so their keys are not in the score" }, summary: { type: "string" }, reasons: { type: "array", items: { type: "object" } }, exposed_keys: { type: "array", items: { type: "object" } } }),
      },
    },
    "/migration-plan": {
      get: {
        summary: "Ordered steps to move control to a Latch account or controller",
        parameters: [addr(), addr("new_owner", "The Latch account or LatchControllerV2 that should hold control"), network],
        security,
        responses: ok({ steps: { type: "array", items: { type: "object" } }, warnings: { type: "array", items: { type: "string" } }, projected_exposure_score: { type: ["integer", "null"] }, projection_note: { type: "string" } }),
      },
    },
    "/badge": {
      get: {
        summary: "Post-quantum readiness",
        parameters: [addr(), network],
        security,
        responses: ok({ pq_ready: { type: "boolean" }, protected_by: { type: "array", items: { type: "object" } }, since_block: { type: ["string", "null"], description: "Not measured yet: always null" }, badge_svg: { type: "string" } }),
      },
    },
    "/watch": {
      post: {
        summary: "Alerts on owner change, upgrade, roles, pause and Latch events",
        description: "Needs an owner: an API key, or an x402 payment (the payer owns the subscription). Alerts are signed webhooks (see /docs/watchtower).",
        parameters: [network],
        security: [{ apiKey: [] }, { x402: [] }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { type: "object", required: ["address", "webhook_url"], properties: { address, webhook_url: { type: "string", format: "uri" }, events: { type: "array", items: { type: "string" } } } } } },
        },
        responses: ok({ subscription_id: { type: "string" }, owner: address, webhook_secret: { type: "string", description: "Shown once" } }),
      },
    },
  },
} as const;
