import "server-only";
// Split deployment: the front end on Vercel, the API, database and background jobs on Railway. When
// LATCH_BACKEND_URL is set, next.config.ts forwards /api/* to it and the two server pages that read the database
// (system status, authority report) fetch the same data from its API instead.

/** Origin of the API server when this deployment is only the front end, otherwise null. */
export function backendOrigin(): string | null {
  return backendOriginFromEnv(process.env);
}

export function backendOriginFromEnv(env: NodeJS.ProcessEnv): string | null {
  // Never on Railway itself: a backend that forwarded to itself would loop.
  if (env.RAILWAY_ENVIRONMENT_ID) return null;
  const v = env.LATCH_BACKEND_URL?.trim().replace(/\/+$/, "");
  return v || null;
}

/** GET a JSON route on the backend. Null on 404. */
export async function backendJson<T>(path: string): Promise<T | null> {
  const origin = backendOrigin();
  if (!origin) throw new Error("LATCH_BACKEND_URL is not set.");
  const res = await fetch(`${origin}${path}`, { cache: "no-store", signal: AbortSignal.timeout(25_000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Backend answered ${res.status} for ${path}.`);
  return (await res.json()) as T;
}
