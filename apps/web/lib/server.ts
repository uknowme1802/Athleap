import { ApiError } from "@looma/api-client";
import { notFound } from "next/navigation";

/**
 * Runs a server-side API call. A missing item becomes the 404 page; if the API is unreachable or
 * broken, `fallback` is returned and `failed` is true so the page can say so instead of crashing.
 */
export async function load<T>(call: Promise<T>, fallback: T): Promise<{ data: T; failed: boolean }> {
  try {
    return { data: await call, failed: false };
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    console.error("API call failed:", e instanceof Error ? e.message : e);
    return { data: fallback, failed: true };
  }
}
