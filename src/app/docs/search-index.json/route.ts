// Prebuilt search index for the docs dialog: titles, headings and plain text of every page.
import { searchIndex } from "@/lib/docs";

export const dynamic = "force-static";

export function GET() {
  return Response.json(searchIndex(), { headers: { "cache-control": "public, max-age=300" } });
}
