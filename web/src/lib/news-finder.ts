import type PocketBase from "pocketbase";
import type { RecordModel } from "pocketbase";

// Инструмент «Поиск новостей с ИИ» (вкладка в /admin). Сами маршруты поиска и
// рерайта живут на стороне PocketBase (/api/news-finder/*, см.
// pocketbase/pb_hooks/news_finder.pb.js) и проксируются в сервис news-finder.
// Служебные коллекции (news_topics, news_sources, news_candidates) админ читает
// и правит обычным клиентом — их правила доступа разрешают роль admin.

export interface NewsTopic {
  id: string;
  name: string;
  queryRu: string;
  queryEn: string;
  keywords: string;
  sort: number;
  enabled: boolean;
}

export interface NewsSource {
  id: string;
  name: string;
  url: string;
  lang: "ru" | "en";
  topics: string;
  enabled: boolean;
  lastOkAt: string;
  lastError: string;
}

export interface NewsCandidate {
  id: string;
  url: string;
  titleOrig: string;
  titleRu: string;
  summaryRu: string;
  sourceName: string;
  lang: "ru" | "en";
  publishedAt: string;
  topic: string;
  score: number;
  status: string;
}

export interface NewsRewrite {
  id: string;
  title: string;
  announce: string;
  body: string;
  photoKeywordsEn: string[];
  partialSource: boolean;
  sourceUrl: string;
  sourceName: string;
}

export interface NewsSearchStats {
  sources: number;
  failed: number;
  found: number;
}

export interface NewsSearchResult {
  items: NewsCandidate[];
  stats: NewsSearchStats;
  warning?: string;
}

/** Черновик для редактора новостей — результат рерайта. */
export interface NewsPrefill {
  title: string;
  announce: string;
  body: string;
}

function mapTopic(r: RecordModel): NewsTopic {
  return {
    id: r.id,
    name: String(r.name ?? ""),
    queryRu: String(r.query_ru ?? ""),
    queryEn: String(r.query_en ?? ""),
    keywords: String(r.keywords ?? ""),
    sort: Number(r.sort ?? 0),
    enabled: Boolean(r.enabled),
  };
}

function mapSource(r: RecordModel): NewsSource {
  return {
    id: r.id,
    name: String(r.name ?? ""),
    url: String(r.url ?? ""),
    lang: (r.lang === "en" ? "en" : "ru") as "ru" | "en",
    topics: String(r.topics ?? ""),
    enabled: Boolean(r.enabled),
    lastOkAt: String(r.last_ok_at ?? ""),
    lastError: String(r.last_error ?? ""),
  };
}

function mapCandidate(raw: Record<string, unknown>): NewsCandidate {
  return {
    id: String(raw.id ?? ""),
    url: String(raw.url ?? ""),
    titleOrig: String(raw.title_orig ?? ""),
    titleRu: String(raw.title_ru ?? ""),
    summaryRu: String(raw.summary_ru ?? ""),
    sourceName: String(raw.source_name ?? ""),
    lang: (raw.lang === "en" ? "en" : "ru") as "ru" | "en",
    publishedAt: String(raw.published_at ?? ""),
    topic: String(raw.topic ?? ""),
    score: Number(raw.score ?? 0),
    status: String(raw.status ?? "new"),
  };
}

// PocketBase бросает ClientResponseError: понятный текст лежит в response
// (detail — от FastAPI-сервиса, message — от самого PocketBase).
export function newsFinderError(err: unknown): string {
  const e = err as { response?: { detail?: unknown; message?: unknown }; message?: string };
  const detail = e?.response?.detail ?? e?.response?.message;
  if (typeof detail === "string" && detail) return detail;
  if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg);
  return e?.message || "Не удалось выполнить запрос.";
}

// ---------- справочники (прямой доступ админа) ----------

export async function fetchNewsTopics(pb: PocketBase): Promise<NewsTopic[]> {
  const records = await pb.collection("news_topics").getFullList({ sort: "sort,name", requestKey: null });
  return records.map(mapTopic);
}

export async function fetchNewsSources(pb: PocketBase): Promise<NewsSource[]> {
  const records = await pb.collection("news_sources").getFullList({ sort: "name", requestKey: null });
  return records.map(mapSource);
}

export async function saveNewsTopic(
  pb: PocketBase,
  id: string | null,
  data: { name: string; queryRu: string; queryEn: string; keywords: string; sort: number; enabled: boolean }
): Promise<void> {
  const body = {
    name: data.name.trim(),
    query_ru: data.queryRu.trim(),
    query_en: data.queryEn.trim(),
    keywords: data.keywords.trim(),
    sort: data.sort,
    enabled: data.enabled,
  };
  if (id) await pb.collection("news_topics").update(id, body);
  else await pb.collection("news_topics").create(body);
}

export async function deleteNewsTopic(pb: PocketBase, id: string): Promise<void> {
  await pb.collection("news_topics").delete(id);
}

export async function saveNewsSource(
  pb: PocketBase,
  id: string | null,
  data: { name: string; url: string; lang: "ru" | "en"; topics: string; enabled: boolean }
): Promise<void> {
  const body = {
    name: data.name.trim(),
    url: data.url.trim(),
    lang: data.lang,
    topics: data.topics.trim(),
    enabled: data.enabled,
  };
  if (id) await pb.collection("news_sources").update(id, body);
  else await pb.collection("news_sources").create(body);
}

export async function deleteNewsSource(pb: PocketBase, id: string): Promise<void> {
  await pb.collection("news_sources").delete(id);
}

// ---------- поиск / рерайт / отклонение (через сервис) ----------

export async function runNewsSearch(
  pb: PocketBase,
  payload: { topic_id?: string; custom_query?: string; langs: string[]; days: number }
): Promise<NewsSearchResult> {
  const raw = await pb.send<{ items?: Record<string, unknown>[]; stats?: NewsSearchStats; warning?: string }>(
    "/api/news-finder/search",
    { method: "POST", body: payload }
  );
  return {
    items: (raw.items ?? []).map(mapCandidate),
    stats: raw.stats ?? { sources: 0, failed: 0, found: 0 },
    warning: raw.warning,
  };
}

export async function runNewsRewrite(pb: PocketBase, candidateId: string, force = false): Promise<NewsRewrite> {
  const raw = await pb.send<Record<string, unknown>>("/api/news-finder/rewrite", {
    method: "POST",
    body: { candidate_id: candidateId, force },
  });
  return {
    id: String(raw.id ?? candidateId),
    title: String(raw.title ?? ""),
    announce: String(raw.announce ?? ""),
    body: String(raw.body ?? ""),
    photoKeywordsEn: Array.isArray(raw.photo_keywords_en) ? (raw.photo_keywords_en as string[]) : [],
    partialSource: Boolean(raw.partial_source),
    sourceUrl: String(raw.source_url ?? ""),
    sourceName: String(raw.source_name ?? ""),
  };
}

export async function rejectNewsCandidate(pb: PocketBase, candidateId: string): Promise<void> {
  await pb.send("/api/news-finder/reject", { method: "POST", body: { candidate_id: candidateId } });
}

export async function newsFinderHealth(
  pb: PocketBase
): Promise<{ ok: boolean; gigachat: boolean; gigachat_error?: string; pocketbase?: boolean }> {
  return pb.send("/api/news-finder/health", { method: "GET" });
}
