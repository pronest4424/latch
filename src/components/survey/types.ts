import type { InspectResult } from "@/lib/inspect/inspect";

/** An inspection as the API returns it (same shape as the server's StoredInspection). */
export type StoredInspectionLike = InspectResult & { id: string };
