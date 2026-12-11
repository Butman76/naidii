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
//
// Отказ бросаем исключением, а не «return e.json(...)»: e.json() возвращает
// null, поэтому признак отказа по возвращённому значению не работает
// (проверено на бою 2026-12-11 — обработчик продолжал выполняться и дописывал
// второй ответ поверх 401). Исключение гарантированно прерывает обработчик.
//
// Авторизованная запись лежит в e.requestInfo().auth — искать её через
// e.get("authRecord") нельзя, e.get работает только с локальным store запроса.
function requireAdmin(e) {
  const auth = e.requestInfo().auth
  if (!auth) throw new UnauthorizedError("Требуется вход.")
  if (String(auth.get("role")) !== "admin") throw new ForbiddenError("Только для администратора.")
}

// forward пересылает запрос в сервис news-finder (Python/FastAPI, слушает
// только 127.0.0.1:8095) и возвращает его ответ как есть. body = null для GET.
// Общий секрет X-Internal-Secret — лишняя подстраховка поверх того, что порт
// виден только с самого VPS.
function forward(e, path, body) {
  const secret = $os.getenv("NEWS_FINDER_SECRET")
  if (!secret) return e.json(500, { message: "У PocketBase не задан NEWS_FINDER_SECRET." })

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
    return e.json(502, { message: "Сервис поиска новостей недоступен: " + err })
  }

  // $http.send возвращает { statusCode, headers, raw, json, body }: json — уже
  // разобранное тело, raw — тело строкой, а body — сырые байты (массив чисел),
  // поэтому разбирать тело из res.body нельзя.
  let payload = res.json
  if (payload === null || payload === undefined) {
    payload = { message: String(res.raw || "").slice(0, 500) }
  }
  return e.json(res.statusCode || 502, payload)
}

module.exports = { requireAdmin, forward }
