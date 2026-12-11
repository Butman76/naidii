"""Сервис news-finder: поиск новостей с ИИ для кабинета админа Naidii.

Слушает только 127.0.0.1:8095 и вызывается исключительно через прокси-маршруты
PocketBase (/api/news-finder/*, файл pb_hooks/news_finder.pb.js). Каждый запрос
обязан принести заголовок X-Internal-Secret — тот же, что задан у pb-naidii.

Что делает:
  /search  — собирает RSS + Google News по теме, чистит дубли, одним-двумя
             запросами к GigaChat оценивает релевантность и переводит заголовки,
             складывает найденное в news_candidates и возвращает список;
  /rewrite — тянет полный текст статьи, переписывает его в GigaChat и сохраняет
             результат в rewrite_json (повторно не платим);
  /reject  — помечает кандидата отклонённым (больше не попадёт в выдачу);
  /health  — проверка живости: отвечает ли GigaChat (получен ли токен).

Поиск (этап 1) работает и без ключа GigaChat: тогда кандидаты возвращаются
без оценки и перевода — этого достаточно, чтобы обкатать чтение источников.
"""

import logging
import secrets as _secrets
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from fastapi import Body, FastAPI, Header, HTTPException

import config
import gigachat
import pb
import rss

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("news-finder")

app = FastAPI(title="Naidii news-finder", docs_url=None, redoc_url=None)

# сколько кандидатов оценивает GigaChat за один запрос. Держим порцию
# небольшой: на 30 новостях ответ модели не влезал в лимит токенов и приходил
# обрезанным (проверено на бою 2026-12-11), а каждая порция — отдельный запрос.
SCORE_CHUNK = 10


def guard(x_internal_secret: str = Header(default="")) -> None:
    """Общий секрет с PocketBase. Порт слушает только localhost, это подстраховка."""
    if not config.INTERNAL_SECRET:
        raise HTTPException(status_code=500, detail="У сервиса не задан INTERNAL_SECRET.")
    if not _secrets.compare_digest(x_internal_secret or "", config.INTERNAL_SECRET):
        raise HTTPException(status_code=403, detail="forbidden")


def _pb_date(dt):
    if not dt:
        return ""
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S.000Z")


# --------------------------------------------------------------------------
# /health
# --------------------------------------------------------------------------
@app.get("/health")
def health(x_internal_secret: str = Header(default="")):
    guard(x_internal_secret)
    result = {"ok": True, "gigachat": False, "gigachat_error": ""}
    if not config.GIGACHAT_AUTH_KEY:
        result["gigachat_error"] = "Не задан GIGACHAT_AUTH_KEY."
    else:
        try:
            gigachat.token()
            result["gigachat"] = True
        except Exception as err:  # noqa: BLE001 — в интерфейс уходит текст, не падение
            result["gigachat_error"] = str(err)[:300]
    try:
        pb.list_records("news_sources", per_page=1)
        result["pocketbase"] = True
    except Exception as err:  # noqa: BLE001
        result["pocketbase"] = False
        result["ok"] = False
        result["pocketbase_error"] = str(err)[:300]
    return result


# --------------------------------------------------------------------------
# /search
# --------------------------------------------------------------------------
def _build_targets(langs, topic, custom_query):
    """Список лент для опроса: (source_id, source_name, feed_url, lang, keyword_filter)."""
    targets = []
    if custom_query:
        query_ru = query_en = custom_query
        keywords = ""
    else:
        query_ru = (topic.get("query_ru") or "").strip()
        query_en = (topic.get("query_en") or "").strip()
        keywords = (topic.get("keywords") or "").strip()
    topic_name = (topic or {}).get("name", "")

    sources = pb.list_records("news_sources", filter="enabled = true", sort="name", per_page=200)
    for src in sources:
        lang = src.get("lang")
        if lang not in langs:
            continue
        # topics: "*" или пусто — лента по всем темам; иначе хотя бы одна тема совпадает
        src_topics = (src.get("topics") or "").strip()
        if not custom_query and src_topics and src_topics != "*":
            names = [t.strip() for t in src_topics.split(",")]
            if topic_name and topic_name not in names:
                continue
        general_feed = not src_topics or src_topics == "*"
        targets.append(
            {
                "source_id": src["id"],
                "source_name": src.get("name") or src.get("url"),
                "url": src.get("url"),
                "lang": lang,
                # грубый фильтр по ключевым словам нужен только общим лентам
                # (Хабр, vc.ru, CNews): тематические подборки (TechCrunch AI,
                # NVIDIA AI) в нём не нуждаются — там тема уже задана лентой
                "keyword_filter": bool(keywords) and general_feed,
                "keywords": keywords,
            }
        )

    # Google News по запросу темы — подстраховка для недоступных с VPS источников
    if "ru" in langs and query_ru:
        targets.append(
            {"source_id": None, "source_name": "Google News (RU)", "url": rss.google_news_url(query_ru, "ru"), "lang": "ru", "keyword_filter": False, "keywords": ""}
        )
    if "en" in langs and query_en:
        targets.append(
            {"source_id": None, "source_name": "Google News (EN)", "url": rss.google_news_url(query_en, "en"), "lang": "en", "keyword_filter": False, "keywords": ""}
        )
    return targets


def _fetch_target(target):
    """Читает одну ленту. Возвращает (target, entries, error)."""
    try:
        entries = rss.fetch_feed(target["url"], config.SOURCE_TIMEOUT)
        return target, entries, None
    except Exception as err:  # noqa: BLE001
        return target, [], str(err)[:300]


def _keyword_ok(text, keywords):
    if not keywords:
        return True
    low = text.lower()
    for word in keywords.replace(";", ",").split(","):
        word = word.strip().lower()
        if word and word in low:
            return True
    return False


def _score_with_gigachat(items):
    """Оценка релевантности и перевод по порциям. Возвращает dict n->{...};
    пустой dict, если ни одна порция не разобралась."""
    scored = {}
    for start in range(0, len(items), SCORE_CHUNK):
        chunk = items[start : start + SCORE_CHUNK]
        lines = []
        for i, it in enumerate(chunk, 1):
            lines.append(f"{i}. lang={it['lang']} | {it['title']} | {it['summary'][:300]}")
        system = (
            "Ты редактор новостного отдела русскоязычного сайта. Оцениваешь, "
            "насколько каждая новость подходит сайту, и готовишь её карточку.\n"
            "Отвечай СТРОГО JSON-массивом без пояснений и без ```. Каждый элемент:\n"
            '{"n": <номер из списка>, "relevant": true|false, "score": <1-10>, '
            '"title_ru": "<заголовок на русском>", "summary_ru": "<1-2 предложения>"}\n'
            "Правила: relevant=true только если новость действительно относится к "
            "теме по смыслу (не по случайному слову); title_ru — ОБЯЗАТЕЛЬНО "
            "русский перевод или переформулировка до 90 символов, без кликбейта и "
            "капслока, он не должен повторять исходный английский заголовок; "
            "summary_ru — суть на русском, 1-2 предложения до 250 символов. "
            "Ничего не выдумывать, опираться только на заголовок и описание. "
            "Названия компаний и продуктов оставлять в оригинале."
        )
        user = "Список новостей:\n" + "\n".join(lines)
        try:
            data = gigachat.chat_json(
                [{"role": "system", "content": system}, {"role": "user", "content": user}],
                temperature=0.2,
                max_tokens=4000,
            )
        except Exception as err:  # noqa: BLE001 — одна кривая порция не рушит весь поиск
            log.warning("порция %s не оценилась: %s", start, err)
            continue
        if not isinstance(data, list):
            log.warning("GigaChat вернул не список (порция с %s)", start)
            continue
        for row in data:
            try:
                n = int(row.get("n"))
            except (TypeError, ValueError, AttributeError):
                continue
            scored[start + n] = row
    return scored


TRANSLATE_SYSTEM = (
    "Переведи заголовки новостей на русский язык. Отвечай СТРОГО JSON-массивом "
    'без пояснений и без ```: [{"n": <номер из списка>, "title_ru": "<перевод до 90 символов>"}]. '
    "Переводить нужно ВСЕ заголовки. Названия компаний и продуктов оставляй в "
    "оригинале, ничего не выдумывать."
)


def _translate_titles(rows):
    """Доперевод заголовков, которые GigaChat оставил на английском.

    Модель иногда переводит описание, но title_ru возвращает равным оригиналу —
    тогда карточка показывала английский заголовок (проверено на бою
    2026-12-11). Такие заголовки переводим отдельным коротким запросом.
    """
    todo = [
        r
        for r in rows
        if r["lang"] == "en" and (not r["title_ru"].strip() or r["title_ru"].strip() == r["title"].strip())
    ]
    if not todo:
        return
    lines = [f"{i}. {r['title']}" for i, r in enumerate(todo, 1)]
    user = "Список заголовков:\n" + "\n".join(lines)
    try:
        data = gigachat.chat_json(
            [{"role": "system", "content": TRANSLATE_SYSTEM}, {"role": "user", "content": user}],
            temperature=0.2,
            max_tokens=2000,
        )
    except Exception as err:  # noqa: BLE001 — перевод заголовков необязателен
        log.warning("перевод заголовков не удался: %s", err)
        return
    if not isinstance(data, list):
        return
    for item in data:
        try:
            n = int(item.get("n"))
        except (TypeError, ValueError, AttributeError):
            continue
        title_ru = (item.get("title_ru") or "").strip()
        if 1 <= n <= len(todo) and title_ru:
            todo[n - 1]["title_ru"] = title_ru


@app.post("/search")
def search(payload: dict = Body(default={}), x_internal_secret: str = Header(default="")):
    guard(x_internal_secret)

    langs = payload.get("langs") or ["ru"]
    langs = [l for l in langs if l in ("ru", "en")] or ["ru"]
    days = int(payload.get("days") or 3)
    custom_query = (payload.get("custom_query") or "").strip()
    topic_id = payload.get("topic_id") or ""

    topic = {}
    if not custom_query and topic_id:
        try:
            topic = pb.get_record("news_topics", topic_id)
        except pb.PBError as err:
            raise HTTPException(status_code=404, detail=str(err))
    if not custom_query and not topic:
        raise HTTPException(status_code=400, detail="Не выбрана тема и не задан свой запрос.")

    targets = _build_targets(langs, topic, custom_query)
    if not targets:
        return {"items": [], "stats": {"sources": 0, "failed": 0, "found": 0}, "warning": "Нет включённых источников для выбранных языков."}

    # 1-2. параллельный опрос лент
    collected = []
    failed = 0
    with ThreadPoolExecutor(max_workers=10) as pool:
        for target, entries, error in pool.map(_fetch_target, targets):
            if error:
                failed += 1
                if target["source_id"]:
                    try:
                        pb.update_record("news_sources", target["source_id"], {"last_error": error})
                    except pb.PBError:
                        pass
                log.warning("источник %s: %s", target["source_name"], error)
                continue
            if target["source_id"]:
                try:
                    pb.update_record("news_sources", target["source_id"], {"last_ok_at": _pb_date(datetime.now(timezone.utc)), "last_error": ""})
                except pb.PBError:
                    pass
            for e in entries:
                collected.append(
                    {
                        "title": e["title"],
                        "link": rss.normalize_url(e["link"]),
                        "summary": e["summary"],
                        "published": e["published"],
                        "source_name": target["source_name"],
                        "lang": target["lang"],
                        "keyword_filter": target["keyword_filter"],
                        "keywords": target["keywords"],
                    }
                )

    # 3. дата и ключевые слова
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    fresh = []
    for row in collected:
        if row["published"] and row["published"] < cutoff:
            continue
        if row["keyword_filter"] and not _keyword_ok(row["title"] + " " + row["summary"], row["keywords"]):
            continue
        fresh.append(row)

    # 4. дубли: по URL, по похожим заголовкам и по уже сохранённым кандидатам
    try:
        existing = {c["url"] for c in pb.list_records("news_candidates", fields="url", per_page=500)}
    except pb.PBError:
        existing = set()
    seen_urls = set()
    unique = []
    for row in fresh:
        if row["link"] in existing or row["link"] in seen_urls:
            continue
        if any(rss.titles_similar(row["title"], u["title"]) for u in unique):
            continue
        seen_urls.add(row["link"])
        unique.append(row)

    # 5. самые свежие
    unique.sort(key=lambda r: r["published"] or datetime.min.replace(tzinfo=timezone.utc), reverse=True)
    unique = unique[: config.MAX_CANDIDATES]

    warning = ""
    if unique:
        # 6. порции оценки в GigaChat (по SCORE_CHUNK новостей)
        try:
            scored = _score_with_gigachat(unique)
            if not scored:
                # ни одна порция не разобралась — лучше показать без оценки,
                # чем вернуть пустой список
                raise gigachat.GigaChatError("ответ GigaChat не разобран")
            ranked = []
            for i, row in enumerate(unique, 1):
                verdict = scored.get(i)
                if not verdict or not verdict.get("relevant"):
                    continue
                row = dict(row)
                row["score"] = int(verdict.get("score") or 0)
                row["title_ru"] = (verdict.get("title_ru") or "").strip() or row["title"]
                row["summary_ru"] = (verdict.get("summary_ru") or "").strip() or row["summary"][:300]
                ranked.append(row)
            ranked.sort(key=lambda r: (r["score"], r["published"] or datetime.min.replace(tzinfo=timezone.utc)), reverse=True)
            unique = ranked
            # отдельным запросом допереводим заголовки, которые модель оставила
            # на английском (иначе карточка показывает английский заголовок)
            _translate_titles(unique)
        except Exception as err:  # noqa: BLE001
            # без GigaChat поиск всё равно отдаёт найденное — с пометкой
            warning = "GigaChat недоступен, показаны новости без оценки: " + str(err)[:200]
            log.warning("оценка GigaChat не удалась: %s", err)
            for row in unique:
                row["score"] = 0
                row["title_ru"] = row["title"]
                row["summary_ru"] = (row["title"] + " " + row["summary"]).strip()[:300]

    # 7. сохраняем и возвращаем
    items = []
    for row in unique[: config.RETURN_LIMIT]:
        data = {
            "url": row["link"],
            "title_orig": row["title"][:500],
            "title_ru": row["title_ru"][:500],
            "summary_ru": row["summary_ru"][:1000],
            "source_name": (row["source_name"] or "")[:150],
            "lang": row["lang"],
            "published_at": _pb_date(row["published"]),
            "topic": (topic.get("name") or custom_query)[:150],
            "score": row["score"],
            "status": "new",
        }
        try:
            rec = pb.create_record("news_candidates", data)
        except pb.PBError as err:
            # url уникален — значит кандидат уже сохранялся, пропускаем
            log.info("кандидат уже есть: %s", row["link"])
            continue
        items.append(
            {
                "id": rec["id"],
                "url": row["link"],
                "title_orig": row["title"],
                "title_ru": row["title_ru"],
                "summary_ru": row["summary_ru"],
                "source_name": row["source_name"],
                "lang": row["lang"],
                "published_at": data["published_at"],
                "topic": data["topic"],
                "score": row["score"],
                "status": "new",
            }
        )

    stats = {"sources": len(targets), "failed": failed, "found": len(items)}
    result = {"items": items, "stats": stats}
    if warning:
        result["warning"] = warning
    return result


# --------------------------------------------------------------------------
# /rewrite
# --------------------------------------------------------------------------
REWRITE_SYSTEM = (
    "Ты редактор русскоязычного сайта о технологиях. Переписываешь чужую новость "
    "в собственную статью на русском языке.\n"
    "Жёсткие правила:\n"
    "— глубокий рерайт: своя структура и свои формулировки, нельзя переставлять "
    "слова в чужих фразах и копировать предложения;\n"
    "— ничего не выдумывать: ни факты, ни цифры, ни цитаты, ни имена; только то, "
    "что есть в источнике, при нехватке данных писать короче;\n"
    "— язык информационный, живой, без канцелярита и «воды»; политически "
    "нейтральный (для российско-украинского контекста — «СВО»);\n"
    "— заголовок до 90 символов, без кликбейта и капслока;\n"
    "— анонс 1-2 предложения до 250 символов;\n"
    "— текст 1500-3000 символов с абзацами в формате Markdown (без заголовков "
    "уровня # и без картинок);\n"
    "— в конце текста отдельной строкой: «Источник: <название сайта>»;\n"
    "— английские названия компаний и продуктов оставлять в оригинале.\n"
    "Отвечай СТРОГО JSON-объектом без пояснений и без ```:\n"
    '{"title": "...", "announce": "...", "body": "...", '
    '"photo_keywords_en": ["word", "word", "word"]}\n'
    "photo_keywords_en — 3-5 английских слов для подбора фото к материалу."
)


@app.post("/rewrite")
def rewrite(payload: dict = Body(default={}), x_internal_secret: str = Header(default="")):
    guard(x_internal_secret)

    candidate_id = (payload.get("candidate_id") or "").strip()
    force = bool(payload.get("force"))
    if not candidate_id:
        raise HTTPException(status_code=400, detail="Не передан candidate_id.")

    try:
        cand = pb.get_record("news_candidates", candidate_id)
    except pb.PBError as err:
        raise HTTPException(status_code=404, detail=str(err))

    if cand.get("rewrite_json") and not force:
        result = dict(cand["rewrite_json"])
        result["id"] = cand["id"]
        return result

    # 2. полный текст статьи; короткий/битый — берём описание кандидата
    url = cand.get("url") or ""
    text = rss.fetch_article_text(url, config.SOURCE_TIMEOUT) if url else ""
    partial = len(text) < 800
    if partial:
        text = (cand.get("title_orig") or "") + "\n\n" + (cand.get("summary_ru") or "")

    system = REWRITE_SYSTEM
    user = (
        f"Заголовок источника: {cand.get('title_orig') or ''}\n"
        f"Сайт-источник: {cand.get('source_name') or ''}\n"
        f"Ссылка на оригинал: {url}\n\n"
        f"Текст источника:\n{text[:12000]}"
    )
    try:
        data = gigachat.chat_json(
            [{"role": "system", "content": system}, {"role": "user", "content": user}],
            temperature=0.4,
            max_tokens=6000,
        )
    except gigachat.GigaChatError as err:
        raise HTTPException(status_code=502, detail=str(err))

    if not isinstance(data, dict) or not data.get("body"):
        raise HTTPException(status_code=502, detail="GigaChat вернул неожиданный формат. Попробуйте ещё раз.")

    result = {
        "title": (data.get("title") or "").strip(),
        "announce": (data.get("announce") or "").strip(),
        "body": (data.get("body") or "").strip(),
        "photo_keywords_en": data.get("photo_keywords_en") or [],
        "partial_source": partial,
        "source_url": url,
        "source_name": cand.get("source_name") or "",
    }
    try:
        pb.update_record("news_candidates", candidate_id, {"rewrite_json": result, "status": "rewritten"})
    except pb.PBError as err:
        log.warning("не удалось сохранить рерайт: %s", err)

    result = dict(result)
    result["id"] = candidate_id
    return result


# --------------------------------------------------------------------------
# /reject
# --------------------------------------------------------------------------
@app.post("/reject")
def reject(payload: dict = Body(default={}), x_internal_secret: str = Header(default="")):
    guard(x_internal_secret)
    candidate_id = (payload.get("candidate_id") or "").strip()
    if not candidate_id:
        raise HTTPException(status_code=400, detail="Не передан candidate_id.")
    try:
        pb.update_record("news_candidates", candidate_id, {"status": "rejected"})
    except pb.PBError as err:
        raise HTTPException(status_code=404, detail=str(err))
    return {"ok": True, "id": candidate_id}
