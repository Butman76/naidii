/// <reference path="../pb_data/types.d.ts" />

// 2026-12-11: «Поиск новостей с ИИ» — служебные коллекции для инструмента в
// /admin (вкладка «Поиск новостей»). Существующие разделы не меняются:
// news_posts не трогаем, редактор новостей используется как есть.
//
// Все три коллекции закрыты правилом admin. Важно: пустое правило в
// PocketBase означает «доступно всем», а здесь лежат рабочие данные поиска
// (источники RSS, темы, найденные кандидаты) — публичного доступа быть не
// должно. Сервис news-finder пишет сюда под _superusers и правила обходит,
// поэтому отдельных разрешений для него не требуется.
//
// news_candidates.url уникален: это защита от повторного попадания одной и
// той же новости в выдачу (нормализацию URL делает сервис).
//
// Откат: удалить три коллекции.
migrate((app) => {
  const admin = "@request.auth.role = \"admin\""

  // --- news_sources: RSS-источники ---
  const sources = new Collection({
    type: "base",
    name: "news_sources",
    indexes: ["CREATE UNIQUE INDEX idx_news_sources_url ON news_sources (url)"],
    listRule: admin,
    viewRule: admin,
    createRule: admin,
    updateRule: admin,
    deleteRule: admin,
  })
  sources.fields.add(new Field({ name: "name", type: "text", required: true, max: 150 }))
  sources.fields.add(new Field({ name: "url", type: "url", required: true }))
  sources.fields.add(new Field({ name: "lang", type: "select", required: true, maxSelect: 1, values: ["ru", "en"] }))
  sources.fields.add(new Field({ name: "topics", type: "text", max: 500 }))
  sources.fields.add(new Field({ name: "enabled", type: "bool" }))
  sources.fields.add(new Field({ name: "last_ok_at", type: "date" }))
  sources.fields.add(new Field({ name: "last_error", type: "text", max: 1000 }))
  sources.fields.add(new Field({ name: "created", type: "autodate", onCreate: true }))
  sources.fields.add(new Field({ name: "updated", type: "autodate", onCreate: true, onUpdate: true }))
  app.save(sources)

  // --- news_topics: темы для выпадающего списка ---
  const topics = new Collection({
    type: "base",
    name: "news_topics",
    listRule: admin,
    viewRule: admin,
    createRule: admin,
    updateRule: admin,
    deleteRule: admin,
  })
  topics.fields.add(new Field({ name: "name", type: "text", required: true, max: 150 }))
  topics.fields.add(new Field({ name: "query_ru", type: "text", max: 300 }))
  topics.fields.add(new Field({ name: "query_en", type: "text", max: 300 }))
  topics.fields.add(new Field({ name: "keywords", type: "text", max: 500 }))
  topics.fields.add(new Field({ name: "sort", type: "number" }))
  topics.fields.add(new Field({ name: "enabled", type: "bool" }))
  topics.fields.add(new Field({ name: "created", type: "autodate", onCreate: true }))
  topics.fields.add(new Field({ name: "updated", type: "autodate", onCreate: true, onUpdate: true }))
  app.save(topics)

  // --- news_candidates: найденные новости (история и защита от дублей) ---
  const candidates = new Collection({
    type: "base",
    name: "news_candidates",
    indexes: [
      "CREATE UNIQUE INDEX idx_news_candidates_url ON news_candidates (url)",
      "CREATE INDEX idx_news_candidates_status ON news_candidates (status)",
    ],
    listRule: admin,
    viewRule: admin,
    createRule: admin,
    updateRule: admin,
    deleteRule: admin,
  })
  candidates.fields.add(new Field({ name: "url", type: "url", required: true }))
  candidates.fields.add(new Field({ name: "title_orig", type: "text", max: 500 }))
  candidates.fields.add(new Field({ name: "title_ru", type: "text", max: 500 }))
  candidates.fields.add(new Field({ name: "summary_ru", type: "text", max: 1000 }))
  candidates.fields.add(new Field({ name: "source_name", type: "text", max: 150 }))
  candidates.fields.add(new Field({ name: "lang", type: "select", required: true, maxSelect: 1, values: ["ru", "en"] }))
  candidates.fields.add(new Field({ name: "published_at", type: "date" }))
  candidates.fields.add(new Field({ name: "topic", type: "text", max: 150 }))
  candidates.fields.add(new Field({ name: "score", type: "number" }))
  candidates.fields.add(new Field({ name: "status", type: "select", required: true, maxSelect: 1, values: ["new", "rewritten", "rejected"] }))
  candidates.fields.add(new Field({ name: "rewrite_json", type: "json", maxSize: 500000 }))
  candidates.fields.add(new Field({ name: "created", type: "autodate", onCreate: true }))
  candidates.fields.add(new Field({ name: "updated", type: "autodate", onCreate: true, onUpdate: true }))
  app.save(candidates)
}, (app) => {
  for (const name of ["news_candidates", "news_topics", "news_sources"]) {
    try {
      app.delete(app.findCollectionByNameOrId(name))
    } catch (_) {}
  }
})
