"use client";
import { getState } from "@/lib/client/store";

/** fetch() for the workspace API: adds this browser's anonymous workspace token. */
export async function wsFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getState().workspaceToken;
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", "x-latch-owner": token, ...(init.headers ?? {}) },
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((d as { error?: string }).error ?? `HTTP ${res.status}`);
  return d as T;
}
