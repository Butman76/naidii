"""Чтение RSS/Google News и извлечение текста статей.

Сеть идёт через httpx, а не через feedparser напрямую: нужен честный таймаут
на источник, чтобы недоступный сайт не вешал весь поиск.
"""

import html
import re
from datetime import datetime, timezone
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

import feedparser
import httpx

UA = {"User-Agent": "Mozilla/5.0 (compatible; NaidiiNewsFinder/1.0)"}

# параметры-хвосты, которые не влияют на содержимое страницы
_TRACKING = ("utm_", "fbclid", "gclid", "yclid", "ref_", "spm", "from_", "share")
_TAGS = re.compile(r"<[^>]+>")


def normalize_url(url: str) -> str:
    """Убираем utm-метки и хвосты — так одна и та же новость не попадает дважды."""
    url = (url or "").strip()
    try:
        parts = urlparse(url)
    except ValueError:
        return url
    query = [(k, v) for k, v in parse_qsl(parts.query) if not k.lower().startswith(_TRACKING)]
    return urlunparse((parts.scheme, parts.netloc.lower(), parts.path.rstrip("/"), "", urlencode(query), ""))


def google_news_url(query: str, lang: str) -> str:
    """RSS-поиск Google News — подстраховка для источников, недоступных с VPS."""
    if lang == "en":
        params = {"q": query, "hl": "en-US", "gl": "US", "ceid": "US:en"}
    else:
        params = {"q": query, "hl": "ru", "gl": "RU", "ceid": "RU:ru"}
    return "https://news.google.com/rss/search?" + urlencode(params)


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(_TAGS.sub(" ", text or ""))).strip()


def _parse_date(entry):
    for key in ("published_parsed", "updated_parsed"):
        t = entry.get(key)
        if t:
            try:
                return datetime(*t[:6], tzinfo=timezone.utc)
            except (TypeError, ValueError):
                pass
    return None


def fetch_feed(url: str, timeout: float, limit: int = 40) -> list:
    """Записи ленты: [{title, link, summary, published}]. Бросает исключение при сбое."""
    with httpx.Client(timeout=timeout, follow_redirects=True, headers=UA) as client:
        res = client.get(url)
        res.raise_for_status()
        raw = res.content

    parsed = feedparser.parse(raw)
    entries = []
    for e in parsed.entries[:limit]:
        link = e.get("link") or ""
        if not link:
            continue
        entries.append(
            {
                "title": _clean(e.get("title", "")),
                "link": link,
                "summary": _clean(e.get("summary", "") or e.get("description", "")),
                "published": _parse_date(e),
            }
        )
    return entries


def fetch_article_text(url: str, timeout: float) -> str:
    """Основной текст статьи через trafilatura. Пустая строка — не получилось."""
    try:
        import trafilatura
    except ImportError:
        return ""
    try:
        with httpx.Client(timeout=timeout, follow_redirects=True, headers=UA) as client:
            res = client.get(url)
        if res.status_code != 200:
            return ""
        return trafilatura.extract(res.text, include_comments=False, include_tables=False) or ""
    except Exception:
        return ""


_STOP = {"the", "a", "an", "and", "of", "to", "in", "for", "on", "with", "и", "в", "на", "с", "по", "для", "за", "из", "о", "что"}


def titles_similar(a: str, b: str) -> bool:
    """Грубая проверка «это одна и та же новость» по пересечению слов заголовков."""
    wa = {w for w in re.findall(r"[a-zа-яё0-9]+", (a or "").lower()) if len(w) > 2 and w not in _STOP}
    wb = {w for w in re.findall(r"[a-zа-яё0-9]+", (b or "").lower()) if len(w) > 2 and w not in _STOP}
    if not wa or not wb:
        return False
    return len(wa & wb) / len(wa | wb) >= 0.7
