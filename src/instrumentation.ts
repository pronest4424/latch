// Background jobs in the Node server: the status prober (every 30 s), daily monitors and the watchtower (every 30 s).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.LATCH_JOBS === "off") return;
  // A front-end-only deployment (LATCH_BACKEND_URL) leaves the jobs to the backend.
  if (process.env.LATCH_BACKEND_URL && !process.env.RAILWAY_ENVIRONMENT_ID) return;
  const jobs: [string, () => Promise<unknown>][] = [
    ["prober", () => import("./lib/server/prober").then((m) => m.startProber())],
    ["monitors", () => import("./lib/server/monitors").then((m) => m.startMonitors())],
    ["watchtower", () => import("./lib/server/watchtower").then((m) => m.startWatchtower())],
  ];
  for (const [name, start] of jobs) {
    start().catch((e: Error) => console.error(`[jobs] ${name} did not start: ${e.message}`));
  }
}
