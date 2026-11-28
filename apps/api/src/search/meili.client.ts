import { Inject, Injectable } from "@nestjs/common";
import { AppConfig, CONFIG } from "../config";

export interface MeiliSearchBody {
  q?: string;
  filter?: string[];
  sort?: string[];
  facets?: string[];
  page: number;
  hitsPerPage: number;
}

export interface MeiliSearchResult<T> {
  hits: T[];
  totalHits: number;
  facetDistribution?: Record<string, Record<string, number>>;
}

/**
 * A small Meilisearch HTTP client. Only what Athleap needs, no extra dependency.
 * `enabled` is false when no server is configured (and always under tests, which inject a fake).
 */
@Injectable()
export class MeiliClient {
  readonly enabled: boolean;
  private readonly url?: string;
  private readonly key?: string;

  constructor(@Inject(CONFIG) cfg: AppConfig) {
    this.url = cfg.MEILI_URL?.replace(/\/+$/, "");
    this.key = cfg.MEILI_MASTER_KEY;
    this.enabled = !!this.url && process.env.NODE_ENV !== "test";
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.url}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(this.key ? { authorization: `Bearer ${this.key}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Meilisearch ${method} ${path} failed (${res.status}): ${text.slice(0, 300)}`);
    return (text ? JSON.parse(text) : undefined) as T;
  }

  /** Waits for an asynchronous Meilisearch task to finish. */
  private async wait(task: { taskUid: number }, timeoutMs = 30_000): Promise<void> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const t = await this.call<{ status: string; error?: { message: string } }>("GET", `/tasks/${task.taskUid}`);
      if (t.status === "succeeded") return;
      if (t.status === "failed" || t.status === "canceled") {
        throw new Error(`Meilisearch task ${task.taskUid} ${t.status}: ${t.error?.message ?? ""}`);
      }
      if (Date.now() > until) throw new Error(`Meilisearch task ${task.taskUid} timed out`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /** Creates the index if needed and applies its settings. */
  async configure(index: string, settings: Record<string, unknown>): Promise<void> {
    await this.wait(await this.call("PATCH", `/indexes/${index}/settings`, settings));
  }

  async addDocuments(index: string, docs: object[]): Promise<void> {
    if (docs.length === 0) return;
    await this.wait(await this.call("POST", `/indexes/${index}/documents?primaryKey=id`, docs));
  }

  async deleteDocuments(index: string, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.wait(await this.call("POST", `/indexes/${index}/documents/delete-batch`, ids));
  }

  /** Every document id currently in the index. */
  async listIds(index: string): Promise<string[]> {
    const ids: string[] = [];
    for (let offset = 0; ; offset += 1000) {
      const r = await this.call<{ results: { id: string }[]; total: number }>(
        "GET",
        `/indexes/${index}/documents?fields=id&limit=1000&offset=${offset}`,
      );
      ids.push(...r.results.map((d) => d.id));
      if (offset + 1000 >= r.total) return ids;
    }
  }

  search<T>(index: string, body: MeiliSearchBody): Promise<MeiliSearchResult<T>> {
    return this.call("POST", `/indexes/${index}/search`, body);
  }
}
