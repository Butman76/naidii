"""Клиент GigaChat: OAuth-токен, чат и «строгий JSON».

Сертификат НУЦ Минцифры (Russian Trusted Root CA) должен быть установлен в
системное хранилище Ubuntu — проверка SSL не отключается (verify=False
запрещён). httpx по умолчанию доверяет системным сертификатам, поэтому
дополнительных настроек не нужно.
"""

import json
import re
import threading
import time
import uuid

import httpx

import config


class GigaChatError(RuntimeError):
    """Ошибка, которую показываем в интерфейсе понятным текстом."""


_token = {"value": "", "expires_at": 0.0}
_lock = threading.Lock()


def _fetch_token() -> str:
    if not config.GIGACHAT_AUTH_KEY:
        raise GigaChatError("Не задан GIGACHAT_AUTH_KEY в .env сервиса news-finder.")
    headers = {
        "Authorization": "Basic " + config.GIGACHAT_AUTH_KEY,
        "RqUID": str(uuid.uuid4()),
        "Content-Type": "application/x-www-form-urlencoded",
        "Accept": "application/json",
    }
    with httpx.Client(timeout=config.LLM_TIMEOUT) as client:
        res = client.post(config.GIGACHAT_AUTH_URL, headers=headers, data={"scope": config.GIGACHAT_SCOPE})
    if res.status_code != 200:
        raise GigaChatError(f"GigaChat OAuth {res.status_code}: {res.text[:200]}")
    data = res.json()
    _token["value"] = data["access_token"]
    # expires_at приходит в миллисекундах; обновляем за минуту до конца
    _token["expires_at"] = data.get("expires_at", 0) / 1000.0 - 60
    return _token["value"]


def token(force: bool = False) -> str:
    with _lock:
        if not force and _token["value"] and time.time() < _token["expires_at"]:
            return _token["value"]
        return _fetch_token()


def chat(messages: list, temperature: float = 0.3, max_tokens: int = 4000) -> str:
    """Один запрос к модели. Повторяет при 401 (протух токен) и при 429.

    429 «Too Many Requests» Сбер отдаёт, когда порции оценки идут подряд:
    тот же запрос через пару секунд проходит. Без повтора лимит на одной
    порции рушил всю оценку и английские новости показывались без перевода
    (проверено на бою 2026-12-11).
    """
    body = {
        "model": config.GIGACHAT_MODEL,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
    }
    url = config.GIGACHAT_BASE_URL + "/chat/completions"
    token_value = token()
    for attempt in (1, 2, 3):
        headers = {"Authorization": "Bearer " + token_value, "Content-Type": "application/json"}
        with httpx.Client(timeout=config.LLM_TIMEOUT) as client:
            res = client.post(url, headers=headers, json=body)
        if res.status_code == 401 and attempt < 3:
            token_value = token(force=True)
            continue
        if res.status_code == 429 and attempt < 3:
            time.sleep(2 * attempt)
            continue
        if res.status_code != 200:
            raise GigaChatError(f"GigaChat {res.status_code}: {res.text[:200]}")
        data = res.json()
        try:
            return data["choices"][0]["message"]["content"]
        except (KeyError, IndexError):
            raise GigaChatError("GigaChat вернул неожиданный ответ без choices.")
    raise GigaChatError("GigaChat: не удалось получить ответ (лимит запросов или авторизация).")


def _strip_fences(text: str) -> str:
    text = text.strip()
    text = re.sub(r"^```[a-zA-Z]*\s*", "", text)
    text = re.sub(r"\s*```$", "", text)
    return text.strip()


def _loads(raw: str):
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        pass
    # иногда модель добавляет пояснения вокруг JSON — вырезаем первый объект/массив
    for open_ch, close_ch in (("{", "}"), ("[", "]")):
        i, j = raw.find(open_ch), raw.rfind(close_ch)
        if i != -1 and j > i:
            try:
                return json.loads(raw[i : j + 1])
            except json.JSONDecodeError:
                continue
    raise GigaChatError("Не удалось разобрать JSON от GigaChat.")


def chat_json(messages: list, temperature: float = 0.2, max_tokens: int = 4000):
    """Ответ строго как JSON. При ошибке разбора — один повтор с просьбой исправить."""
    raw = _strip_fences(chat(messages, temperature, max_tokens))
    if re.search(r"(не могу|извинит|не получится|отказыва)", raw, re.IGNORECASE) and "{" not in raw:
        raise GigaChatError("GigaChat отказался отвечать на этот запрос. Попробуйте другую новость.")
    try:
        return _loads(raw)
    except GigaChatError:
        retry_messages = messages + [
            {"role": "assistant", "content": raw[:4000]},
            {"role": "user", "content": "Ответь ТОЛЬКО валидным JSON, без пояснений и без ```."},
        ]
        raw2 = _strip_fences(chat(retry_messages, 0.0, max_tokens))
        return _loads(raw2)
