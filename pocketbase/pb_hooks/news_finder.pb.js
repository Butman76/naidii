/// <reference path="../pb_data/types.d.ts" />

// 2026-12-11: «Поиск новостей с ИИ» — маршруты /api/news-finder/*.
//
// Зачем прокси. Браузер не может ходить на чужие RSS-сайты (CORS) и не должен
// знать ключ GigaChat, поэтому всю работу делает сервер. Эти маршруты живут
// на уже существующем домене pb.naidii.ru и просто пересылают тело запроса в
// отдельный локальный сервис news-finder (Python/FastAPI), который слушает
// только 127.0.0.1:8095. Так новые адреса появляются без правки nginx.
//
// Общая логика (проверка админа и пересылка запроса) вынесена в соседний
// news_finder_lib.js: обработчики routerAdd PocketBase выполняет в изолированном
// JS-рантайме, где функций верхнего уровня файла-хука не видно, поэтому их
// приходится подтягивать через require() внутри каждого обработчика.
//
// Секрет задаётся переменной окружения NEWS_FINDER_SECRET у сервиса
// pb-naidii (см. unit-файл) и тем же значением в .env сервиса news-finder.

routerAdd("POST", "/api/news-finder/search", (c) => {
  const lib = require(`${__hooks}/news_finder_lib.js`)
  const deny = lib.requireAdmin(c)
  if (deny) return deny
  return lib.forward(c, "/search", $apis.requestInfo(c).data)
}, $apis.requireAuth())

routerAdd("POST", "/api/news-finder/rewrite", (c) => {
  const lib = require(`${__hooks}/news_finder_lib.js`)
  const deny = lib.requireAdmin(c)
  if (deny) return deny
  return lib.forward(c, "/rewrite", $apis.requestInfo(c).data)
}, $apis.requireAuth())

routerAdd("POST", "/api/news-finder/reject", (c) => {
  const lib = require(`${__hooks}/news_finder_lib.js`)
  const deny = lib.requireAdmin(c)
  if (deny) return deny
  return lib.forward(c, "/reject", $apis.requestInfo(c).data)
}, $apis.requireAuth())

routerAdd("GET", "/api/news-finder/health", (c) => {
  const lib = require(`${__hooks}/news_finder_lib.js`)
  const deny = lib.requireAdmin(c)
  if (deny) return deny
  return lib.forward(c, "/health", null)
}, $apis.requireAuth())
