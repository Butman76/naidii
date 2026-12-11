/// <reference path="../pb_data/types.d.ts" />

// 2026-12-11: стартовые данные для «Поиска новостей с ИИ» (миграция
// 1755000075 создаёт коллекции). Здесь темы для выпадающего списка и
// набор RSS-источников.
//
// Адреса лент — это официальные публичные RSS, но доступность именно с VPS
// всё равно проверяется при обкатке: если какой-то источник не отвечает,
// сервис пишет причину в last_error, а админ гасит его галочкой «вкл» во
// вкладке «Поиск новостей». Специально не помечаю источники enabled=false
// заранее — галочка и диагностика уже есть в интерфейсе.
//
// topics: "*" — общая лента (новости фильтруются по ключевым словам темы);
// иначе — конкретная тематическая лента, которая уже сама по теме.
//
// Откат: удаляет только добавленные здесь записи (по url и name).
migrate((app) => {
  const topicsCol = app.findCollectionByNameOrId("news_topics")
  const sourcesCol = app.findCollectionByNameOrId("news_sources")

  const topics = [
    {
      name: "ИИ",
      query_ru: "искусственный интеллект",
      query_en: "artificial intelligence",
      keywords: "искусственный интеллект, ИИ, AI, нейросеть, machine learning",
      sort: 10,
    },
    {
      name: "Автоматизация бизнеса с ИИ",
      query_ru: "автоматизация бизнеса с ИИ",
      query_en: "AI business automation",
      keywords: "автоматизация, ИИ, AI, бизнес-процесс",
      sort: 20,
    },
    {
      name: "Нейросети и генеративный ИИ",
      query_ru: "генеративный ИИ нейросети",
      query_en: "generative AI model",
      keywords: "нейросеть, генеративный ИИ, LLM, GPT, диффузионн",
      sort: 30,
    },
    {
      name: "ИИ в России",
      query_ru: "ИИ в России искусственный интеллект",
      query_en: "Russia artificial intelligence",
      keywords: "ИИ, Россия, нейросеть, искусственный интеллект",
      sort: 40,
    },
  ]
  for (const t of topics) {
    const rec = new Record(topicsCol)
    rec.set("name", t.name)
    rec.set("query_ru", t.query_ru)
    rec.set("query_en", t.query_en)
    rec.set("keywords", t.keywords)
    rec.set("sort", t.sort)
    rec.set("enabled", true)
    app.save(rec)
  }

  // topics у источника: "*" — общая лента, иначе имя темы из списка выше
  const sources = [
    { name: "Хабр — Искусственный интеллект", url: "https://habr.com/ru/rss/hubs/artificial_intelligence/articles/?fl=ru", lang: "ru", topics: "ИИ,Нейросети и генеративный ИИ" },
    { name: "vc.ru — всё", url: "https://vc.ru/rss/all", lang: "ru", topics: "*" },
    { name: "CNews — новости", url: "https://www.cnews.ru/inc/rss/news.xml", lang: "ru", topics: "*" },
    { name: "3DNews — новости", url: "https://3dnews.ru/news/rss/", lang: "ru", topics: "*" },
    { name: "TechCrunch — AI", url: "https://techcrunch.com/category/artificial-intelligence/feed/", lang: "en", topics: "ИИ,Нейросети и генеративный ИИ" },
    { name: "The Verge — AI", url: "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml", lang: "en", topics: "ИИ,Нейросети и генеративный ИИ" },
    { name: "MIT Technology Review — AI", url: "https://www.technologyreview.com/topic/artificial-intelligence/feed", lang: "en", topics: "ИИ,Нейросети и генеративный ИИ" },
    { name: "OpenAI — News", url: "https://openai.com/news/rss.xml", lang: "en", topics: "ИИ,Нейросети и генеративный ИИ" },
    { name: "Google DeepMind — Blog", url: "https://deepmind.google/blog/rss.xml", lang: "en", topics: "ИИ,Нейросети и генеративный ИИ" },
    { name: "Hugging Face — Blog", url: "https://huggingface.co/blog/feed.xml", lang: "en", topics: "ИИ,Нейросети и генеративный ИИ" },
    { name: "NVIDIA — AI", url: "https://blogs.nvidia.com/blog/tag/artificial-intelligence/feed/", lang: "en", topics: "ИИ,Нейросети и генеративный ИИ" },
  ]
  for (const s of sources) {
    const rec = new Record(sourcesCol)
    rec.set("name", s.name)
    rec.set("url", s.url)
    rec.set("lang", s.lang)
    rec.set("topics", s.topics)
    rec.set("enabled", true)
    app.save(rec)
  }
}, (app) => {
  const topicNames = ["ИИ", "Автоматизация бизнеса с ИИ", "Нейросети и генеративный ИИ", "ИИ в России"]
  const sourceUrls = [
    "https://habr.com/ru/rss/hubs/artificial_intelligence/articles/?fl=ru",
    "https://vc.ru/rss/all",
    "https://www.cnews.ru/inc/rss/news.xml",
    "https://3dnews.ru/news/rss/",
    "https://techcrunch.com/category/artificial-intelligence/feed/",
    "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml",
    "https://www.technologyreview.com/topic/artificial-intelligence/feed",
    "https://openai.com/news/rss.xml",
    "https://deepmind.google/blog/rss.xml",
    "https://huggingface.co/blog/feed.xml",
    "https://blogs.nvidia.com/blog/tag/artificial-intelligence/feed/",
  ]
  for (const name of topicNames) {
    for (const rec of app.findRecordsByFilter("news_topics", "name = {:n}", "", 0, 0, { n: name })) app.delete(rec)
  }
  for (const url of sourceUrls) {
    for (const rec of app.findRecordsByFilter("news_sources", "url = {:u}", "", 0, 0, { u: url })) app.delete(rec)
  }
})
