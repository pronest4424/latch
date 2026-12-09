// Railway healthcheck (railway.json → deploy.healthcheckPath).
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({
    ok: true,
    network: process.env.NEXT_PUBLIC_NETWORK ?? null,
    commit: process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
  });
}
