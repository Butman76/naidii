// Общая логика маршрутов /api/news-finder/* (подключается из news_finder.pb.js
// через require). Файл без суффикса .pb.js — сам как хук не загружается.
//
// Почему отдельный модуль. Обработчики routerAdd PocketBase выполняет в
// изолированном JS-рантайме, где не видно ни переменных, ни функций, ни
// подключений, объявленных на верхнем уровне файла-хука (проверено на бою
// 2026-12-11: «ReferenceError: requireAdmin is not defined»). Поэтому общая
// логика лежит здесь и подтягивается через
// require(`${__hooks}/news_finder_lib.js`) прямо внутри каждого обработчика —
// тот же приём, что в news_blog_lib.js.

const FINDER_URL = "http://127.0.0.1:8095"

// Доступ. Только админ Naidii — запись в коллекции users с role = "admin".
// Это НЕ суперпользователь PocketBase: в Naidii вся админка работает на обычной
// коллекции users, поэтому $apis.requireSuperuserAuth() тут не подходит и
// проверка роли делается вручную.
function requireAdmin(c) {
  const auth = c.get("authRecord")
  if (!auth) return c.json(401, { message: "Требуется вход." })
  if (auth.getString("role") !== "admin") return c.json(403, { message: "Только для администратора." })
  return null
}

// forward пересылает запрос в сервис news-finder (Python/FastAPI, слушает
// только 127.0.0.1:8095) и возвращает его ответ как есть. body = null для GET.
// Общий секрет X-Internal-Secret — лишняя подстраховка поверх того, что порт
// виден только с самого VPS.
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

module.exports = { requireAdmin, forward }
