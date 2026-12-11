/// <reference path="../pb_data/types.d.ts" />

// 2026-12-11: «Поиск новостей с ИИ» — маршруты /api/news-finder/*.
//
// Зачем прокси. Браузер не может ходить на чужие RSS-сайты (CORS) и не должен
// знать ключ GigaChat, поэтому всю работу делает сервер. Эти маршруты живут
// на уже существующем домене pb.naidii.ru и просто пересылают тело запроса в
// отдельный локальный сервис news-finder (Python/FastAPI), который слушает
// только 127.0.0.1:8095. Так новые адреса появляются без правки nginx.
//
// Доступ. Только админ Naidii — запись в коллекции users с role = "admin".
// Это НЕ суперпользователь PocketBase: в Naidii вся админка работает на
// обычной коллекции users, поэтому $apis.requireSuperuserAuth() тут не
// подходит и проверка роли делается вручную. Поверх этого сервис требует
// общий секрет X-Internal-Secret, чтобы его нельзя было дёрнуть снаружи
// (порт слушает только localhost, но это лишняя подстраховка).
//
// Секрет задаётся переменной окружения NEWS_FINDER_SECRET у сервиса
// pb-naidii (см. unit-файл) и тем же значением в .env сервиса news-finder.

const FINDER_URL = "http://127.0.0.1:8095"

function requireAdmin(c) {
  const auth = c.get("authRecord")
  if (!auth) return c.json(401, { message: "Требуется вход." })
  if (auth.getString("role") !== "admin") return c.json(403, { message: "Только для администратора." })
  return null
}

// forward пересылает запрос в news-finder и возвращает его ответ как есть.
// body = null для GET.
function forward(c, path, body) {
  const secret = $os.getenv("NEWS_FINDER_SECRET")
  if (!secret) return c.json(500, { message: "У PocketBase не задан NEWS_FINDER_SECRET." })

  let res
  try {
    res = $http.send({
      url: FINDER_URL + path,
      method: body ? "POST" : "GET",
      body: body ? JSON.stringify(body) : "",
      headers: { "Content-Type": "application/json", "X-Internal-Secret": secret },
      // рерайт ходит в GigaChat и может идти долго — не обрываем раньше времени
      timeout: 200,
    })
  } catch (err) {
    return c.json(502, { message: "Сервис поиска новостей недоступен: " + err })
  }

  let payload
  try {
    payload = typeof res.json === "function" ? res.json() : JSON.parse(String(res.body))
  } catch (_) {
    payload = { message: String(res.body || "").slice(0, 500) }
  }
  return c.json(res.statusCode || 502, payload)
}

routerAdd("POST", "/api/news-finder/search", (c) => {
  const deny = requireAdmin(c)
  if (deny) return deny
  return forward(c, "/search", $apis.requestInfo(c).data)
}, $apis.requireAuth())

routerAdd("POST", "/api/news-finder/rewrite", (c) => {
  const deny = requireAdmin(c)
  if (deny) return deny
  return forward(c, "/rewrite", $apis.requestInfo(c).data)
}, $apis.requireAuth())

routerAdd("POST", "/api/news-finder/reject", (c) => {
  const deny = requireAdmin(c)
  if (deny) return deny
  return forward(c, "/reject", $apis.requestInfo(c).data)
}, $apis.requireAuth())

routerAdd("GET", "/api/news-finder/health", (c) => {
  const deny = requireAdmin(c)
  if (deny) return deny
  return forward(c, "/health", null)
}, $apis.requireAuth())
