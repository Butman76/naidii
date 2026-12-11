"use client";

import { useCallback, useEffect, useState } from "react";
import { pbClient } from "@/lib/auth-client";
import { formatNewsDate } from "@/lib/news";
import {
  deleteNewsSource,
  deleteNewsTopic,
  fetchNewsSources,
  fetchNewsTopics,
  newsFinderError,
  newsFinderHealth,
  rejectNewsCandidate,
  runNewsRewrite,
  runNewsSearch,
  saveNewsSource,
  saveNewsTopic,
  type NewsCandidate,
  type NewsPrefill,
  type NewsRewrite,
  type NewsSearchStats,
  type NewsSource,
  type NewsTopic,
} from "@/lib/news-finder";

// Вкладка «Поиск новостей» в /admin (только admin). Собирает свежие материалы
// по теме из RSS и Google News, GigaChat переводит и оценивает их, а кнопка
// «Переделать в новость» готовит из выбранного материала заголовок, анонс и
// текст. «Открыть в редакторе» переносит это в обычный редактор новостей —
// публикует админ своей кнопкой, автоматически ничего не сохраняется.

const inputClass = "adm-field w-full px-3 py-2 text-sm text-zinc-900 outline-none";

const KEY_BLUE = { "--c1": "#3b82f6", "--c2": "#06b6d4", "--cd": "#1e3a8a", "--cs": "rgba(59,130,246,0.7)" };
const KEY_PINK = { "--c1": "#d946ef", "--c2": "#8b5cf6", "--cd": "#581c87", "--cs": "rgba(217,70,239,0.7)" };
const KEY_SLATE = { "--c1": "#64748b", "--c2": "#94a3b8", "--cd": "#334155", "--cs": "rgba(100,116,139,0.6)" };
const KEY_RED = { "--c1": "#ef4444", "--c2": "#f43f5e", "--cd": "#7f1d1d", "--cs": "rgba(239,68,68,0.7)" };

function Key({ colors, onClick, children, disabled, className = "" }: {
  colors: Record<string, string>; onClick: () => void; children: React.ReactNode; disabled?: boolean; className?: string;
}) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={`adm-key adm-key--sm ${className}`} style={colors as React.CSSProperties}>
      {children}
    </button>
  );
}

export default function NewsFinderTab({ onOpenInEditor }: { onOpenInEditor: (prefill: NewsPrefill) => void }) {
  const [topics, setTopics] = useState<NewsTopic[]>([]);
  const [sources, setSources] = useState<NewsSource[]>([]);
  const [topicId, setTopicId] = useState("");
  const [customQuery, setCustomQuery] = useState("");
  const [langRu, setLangRu] = useState(true);
  const [langEn, setLangEn] = useState(true);
  const [days, setDays] = useState(3);

  const [searching, setSearching] = useState(false);
  const [items, setItems] = useState<NewsCandidate[] | null>(null);
  const [stats, setStats] = useState<NewsSearchStats | null>(null);
  const [warning, setWarning] = useState("");
  const [error, setError] = useState("");

  const [busyId, setBusyId] = useState<string | null>(null);
  const [rewrite, setRewrite] = useState<NewsRewrite | null>(null);
  const [health, setHealth] = useState<string>("");
  const [openRefs, setOpenRefs] = useState(false);

  const loadRefs = useCallback(async () => {
    try {
      const [t, s] = await Promise.all([fetchNewsTopics(pbClient), fetchNewsSources(pbClient)]);
      setTopics(t.filter((x) => x.enabled));
      setSources(s);
      if (!topicId && t.length) setTopicId(t[0].id);
    } catch (err) {
      setError(newsFinderError(err));
    }
  }, [topicId]);

  useEffect(() => {
    void loadRefs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function checkHealth() {
    setHealth("Проверяем…");
    try {
      const res = await newsFinderHealth(pbClient);
      setHealth(res.gigachat ? "GigaChat: токен получен, всё готово." : `GigaChat: ${res.gigachat_error || "нет токена"}`);
    } catch (err) {
      setHealth("Сервис недоступен: " + newsFinderError(err));
    }
  }

  async function search() {
    if (!topicId && !customQuery.trim()) {
      setError("Выберите тему или введите свой запрос.");
      return;
    }
    const langs = [langRu ? "ru" : "", langEn ? "en" : ""].filter(Boolean);
    if (langs.length === 0) {
      setError("Отметьте хотя бы один язык.");
      return;
    }
    setSearching(true);
    setError("");
    setWarning("");
    setRewrite(null);
    try {
      const res = await runNewsSearch(pbClient, {
        ...(customQuery.trim() ? { custom_query: customQuery.trim() } : { topic_id: topicId }),
        langs,
        days,
      });
      setItems(res.items);
      setStats(res.stats);
      setWarning(res.warning || "");
    } catch (err) {
      setError(newsFinderError(err));
      setItems([]);
    } finally {
      setSearching(false);
    }
  }

  async function rewriteCandidate(candidate: NewsCandidate, force: boolean) {
    setBusyId(candidate.id);
    setError("");
    try {
      const res = await runNewsRewrite(pbClient, candidate.id, force);
      setRewrite(res);
    } catch (err) {
      setError(newsFinderError(err));
    } finally {
      setBusyId(null);
    }
  }

  async function reject(candidate: NewsCandidate) {
    setBusyId(candidate.id);
    setError("");
    try {
      await rejectNewsCandidate(pbClient, candidate.id);
      setItems((list) => (list ? list.filter((c) => c.id !== candidate.id) : list));
      if (rewrite?.id === candidate.id) setRewrite(null);
    } catch (err) {
      setError(newsFinderError(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="p-4 font-sans">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-600">
          Поиск свежих новостей с ИИ: RSS-источники и Google News, перевод и оценка через GigaChat.
        </p>
        <Key colors={KEY_SLATE} onClick={() => void checkHealth()}>проверить сервис</Key>
      </div>
      {health && <p className="mt-2 text-xs text-zinc-500">{health}</p>}

      {/* --- панель поиска --- */}
      <div className="adm-card mt-3 p-4">
        <div className="grid gap-3 md:grid-cols-2">
          <label>
            <span className="adm-lbl">Тема</span>
            <select value={topicId} onChange={(e) => setTopicId(e.target.value)} disabled={Boolean(customQuery.trim())} className={inputClass}>
              <option value="">— выберите тему —</option>
              {topics.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </label>
          <label>
            <span className="adm-lbl">Свой запрос (перекрывает тему)</span>
            <input value={customQuery} onChange={(e) => setCustomQuery(e.target.value)} placeholder="например: роботы на складах" className={inputClass} />
          </label>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-5">
          <div className="flex items-center gap-3 text-sm">
            <span className="adm-lbl !mb-0">Языки:</span>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={langRu} onChange={(e) => setLangRu(e.target.checked)} /> RU</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={langEn} onChange={(e) => setLangEn(e.target.checked)} /> EN</label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <span className="adm-lbl !mb-0">Период:</span>
            <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="adm-field px-2 py-1.5 text-sm">
              <option value={1}>за 1 день</option>
              <option value={3}>за 3 дня</option>
              <option value={7}>за 7 дней</option>
            </select>
          </label>
          <Key colors={KEY_BLUE} onClick={() => void search()} disabled={searching} className="!rounded-full !px-6 !py-2">
            <span className="adm-ico" aria-hidden="true">{searching ? "⏳" : "🔎"}</span>
            {searching ? "Ищем…" : "Найти"}
          </Key>
        </div>

        {stats && (
          <p className="mt-3 text-xs text-zinc-500">
            Источников: {stats.sources} · с ошибкой: {stats.failed} · найдено: {stats.found}
          </p>
        )}
      </div>

      {error && <p className="mt-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
      {warning && <p className="mt-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">{warning}</p>}

      {/* --- превью рерайта --- */}
      {rewrite ? (
        <div className="adm-card mt-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-zinc-900">Готовый материал</h3>
            <div className="flex flex-wrap gap-2">
              <Key colors={KEY_BLUE} onClick={() => onOpenInEditor({ title: rewrite.title, announce: rewrite.announce, body: rewrite.body })}>→ Открыть в редакторе</Key>
              <Key colors={KEY_SLATE} onClick={() => void rewriteCandidate({ id: rewrite.id } as NewsCandidate, true)} disabled={busyId === rewrite.id}>
                {busyId === rewrite.id ? "Переписываем…" : "Переписать заново"}
              </Key>
              <Key colors={KEY_SLATE} onClick={() => setRewrite(null)}>← к списку</Key>
            </div>
          </div>
          {rewrite.partialSource && (
            <p className="mt-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Полный текст статьи получить не удалось — использовано только описание из ленты. Проверьте факты при публикации.
            </p>
          )}
          {rewrite.sourceUrl && (
            <p className="mt-2 text-xs text-zinc-500">
              Источник:{" "}
              <a href={rewrite.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">
                {rewrite.sourceName || rewrite.sourceUrl}
              </a>
            </p>
          )}
          <div className="mt-3 space-y-3 text-sm">
            <div>
              <span className="adm-lbl">Заголовок</span>
              <p className="rounded border border-zinc-200 bg-zinc-50 px-3 py-2 font-medium text-zinc-900">{rewrite.title}</p>
            </div>
            <div>
              <span className="adm-lbl">Анонс</span>
              <p className="rounded border border-zinc-200 bg-zinc-50 px-3 py-2 text-zinc-800">{rewrite.announce}</p>
            </div>
            <div>
              <span className="adm-lbl">Текст (Markdown)</span>
              <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded border border-zinc-200 bg-zinc-50 px-3 py-2 font-sans text-zinc-800">{rewrite.body}</pre>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* --- результаты --- */}
          {items === null && <p className="mt-6 text-center text-sm text-zinc-400">Задайте тему и нажмите «Найти».</p>}
          {items?.length === 0 && !searching && <p className="mt-6 text-center text-sm text-zinc-400">Ничего не найдено. Попробуйте другую тему, период или язык.</p>}
          <div className="mt-4 flex flex-col gap-3">
            {items?.map((c) => (
              <article key={c.id} className="adm-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`rounded-full px-2 py-0.5 font-semibold text-white ${c.lang === "en" ? "bg-indigo-600" : "bg-emerald-600"}`}>
                        {c.lang.toUpperCase()}
                      </span>
                      {c.score > 0 && <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-zinc-600">релевантность {c.score}/10</span>}
                      {c.sourceName && <span className="text-zinc-500">{c.sourceName}</span>}
                      {c.publishedAt && <span className="text-zinc-400">{formatNewsDate(c.publishedAt)}</span>}
                    </div>
                    <h3 className="mt-1.5 text-sm font-bold leading-snug text-zinc-900">{c.titleRu || c.titleOrig}</h3>
                    {c.titleRu && c.titleOrig && c.titleRu !== c.titleOrig && (
                      <p className="mt-0.5 text-xs text-zinc-400">{c.titleOrig}</p>
                    )}
                    {c.summaryRu && <p className="mt-1.5 text-xs text-zinc-600">{c.summaryRu}</p>}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <a href={c.url} target="_blank" rel="noopener noreferrer" className="adm-key adm-key--sm" style={KEY_SLATE as React.CSSProperties}>
                      <span className="adm-ico" aria-hidden="true">↗</span> оригинал
                    </a>
                    <Key colors={KEY_PINK} onClick={() => void rewriteCandidate(c, false)} disabled={busyId === c.id}>
                      <span className="adm-ico" aria-hidden="true">🪄</span>
                      {busyId === c.id ? "Готовим…" : "Переделать в новость"}
                    </Key>
                    <Key colors={KEY_RED} onClick={() => void reject(c)} disabled={busyId === c.id} className="adm-key--danger">
                      отклонить
                    </Key>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </>
      )}

      {/* --- источники и темы --- */}
      <div className="mt-6">
        <button type="button" onClick={() => setOpenRefs((v) => !v)} className="text-xs font-medium text-zinc-500 underline decoration-dotted hover:text-zinc-900">
          {openRefs ? "▾" : "▸"} Источники и темы
        </button>
        {openRefs && <RefsPanel topics={topics} sources={sources} reload={loadRefs} setError={setError} />}
      </div>
    </div>
  );
}

// ---------- управление источниками и темами ----------

function RefsPanel({
  topics,
  sources,
  reload,
  setError,
}: {
  topics: NewsTopic[];
  sources: NewsSource[];
  reload: () => Promise<void>;
  setError: (s: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [newTopic, setNewTopic] = useState({ name: "", queryRu: "", queryEn: "", keywords: "" });
  const [newSource, setNewSource] = useState<{ name: string; url: string; lang: "ru" | "en"; topics: string }>({ name: "", url: "", lang: "ru", topics: "*" });

  async function guard(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      await reload();
    } catch (err) {
      setError(newsFinderError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 grid gap-4 lg:grid-cols-2">
      <div className="adm-card p-3">
        <h4 className="text-xs font-bold uppercase tracking-wide text-zinc-500">Темы</h4>
        <div className="mt-2 flex flex-col gap-1.5">
          {topics.map((t) => (
            <div key={t.id} className="flex items-center justify-between gap-2 rounded border border-zinc-200 px-2 py-1.5 text-xs">
              <span className="min-w-0 flex-1 truncate" title={`${t.queryRu} / ${t.queryEn}`}>{t.name}</span>
              <button type="button" disabled={busy} onClick={() => void guard(() => deleteNewsTopic(pbClient, t.id))} className="text-red-600 underline disabled:opacity-40">
                удалить
              </button>
            </div>
          ))}
          {topics.length === 0 && <p className="text-xs text-zinc-400">Тем пока нет.</p>}
        </div>
        <div className="mt-3 space-y-2 border-t border-dashed border-zinc-200 pt-3">
          <input value={newTopic.name} onChange={(e) => setNewTopic({ ...newTopic, name: e.target.value })} placeholder="Название темы" className={inputClass} />
          <input value={newTopic.queryRu} onChange={(e) => setNewTopic({ ...newTopic, queryRu: e.target.value })} placeholder="Запрос RU (Google News)" className={inputClass} />
          <input value={newTopic.queryEn} onChange={(e) => setNewTopic({ ...newTopic, queryEn: e.target.value })} placeholder="Запрос EN (Google News)" className={inputClass} />
          <input value={newTopic.keywords} onChange={(e) => setNewTopic({ ...newTopic, keywords: e.target.value })} placeholder="Ключевые слова через запятую" className={inputClass} />
          <Key
            colors={KEY_BLUE}
            disabled={busy || !newTopic.name.trim()}
            onClick={() =>
              void guard(async () => {
                await saveNewsTopic(pbClient, null, { ...newTopic, sort: 100, enabled: true });
                setNewTopic({ name: "", queryRu: "", queryEn: "", keywords: "" });
              })
            }
          >
            + добавить тему
          </Key>
        </div>
      </div>

      <div className="adm-card p-3">
        <h4 className="text-xs font-bold uppercase tracking-wide text-zinc-500">Источники (RSS)</h4>
        <div className="mt-2 max-h-72 overflow-auto">
          <table className="w-full border-collapse text-xs">
            <tbody>
              {sources.map((s) => (
                <tr key={s.id} className="border-b border-zinc-100 last:border-0">
                  <td className="py-1.5 pr-2 align-top">
                    <div className="font-medium text-zinc-800">{s.name}</div>
                    <div className="truncate text-zinc-400" title={s.url}>{s.url}</div>
                    {s.lastError && <div className="text-red-600" title={s.lastError}>ошибка: {s.lastError.slice(0, 80)}</div>}
                  </td>
                  <td className="w-16 py-1.5 text-center align-top">{s.lang}</td>
                  <td className="w-20 py-1.5 align-top">
                    <label className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={s.enabled}
                        disabled={busy}
                        onChange={(e) => void guard(() => saveNewsSource(pbClient, s.id, { ...s, enabled: e.target.checked }))}
                      />
                      вкл
                    </label>
                    <button type="button" disabled={busy} onClick={() => void guard(() => deleteNewsSource(pbClient, s.id))} className="text-red-600 underline disabled:opacity-40">
                      удалить
                    </button>
                  </td>
                </tr>
              ))}
              {sources.length === 0 && (
                <tr><td className="text-zinc-400">Источников пока нет.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="mt-3 space-y-2 border-t border-dashed border-zinc-200 pt-3">
          <input value={newSource.name} onChange={(e) => setNewSource({ ...newSource, name: e.target.value })} placeholder="Название источника" className={inputClass} />
          <input value={newSource.url} onChange={(e) => setNewSource({ ...newSource, url: e.target.value })} placeholder="https://…/rss" className={inputClass} />
          <div className="flex gap-2">
            <select value={newSource.lang} onChange={(e) => setNewSource({ ...newSource, lang: e.target.value as "ru" | "en" })} className="adm-field px-2 py-2 text-sm">
              <option value="ru">ru</option>
              <option value="en">en</option>
            </select>
            <input value={newSource.topics} onChange={(e) => setNewSource({ ...newSource, topics: e.target.value })} placeholder="темы: * или через запятую" className={inputClass} />
          </div>
          <Key
            colors={KEY_BLUE}
            disabled={busy || !newSource.name.trim() || !newSource.url.trim()}
            onClick={() =>
              void guard(async () => {
                await saveNewsSource(pbClient, null, { ...newSource, enabled: true });
                setNewSource({ name: "", url: "", lang: "ru", topics: "*" });
              })
            }
          >
            + добавить источник
          </Key>
        </div>
      </div>
    </div>
  );
}
