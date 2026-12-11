"""Минимальный клиент PocketBase под _superusers.

Сервис пишет в служебные коллекции (news_sources, news_topics,
news_candidates). Суперпользователь обходит правила доступа, поэтому
отдельные правила «под сервис» в коллекциях не нужны — они закрыты админом.
Токен переиспользуется; при 401 (протух) — один тихий повтор с перелогином.
"""

import threading

import httpx

import config

_token = {"value": ""}
_lock = threading.Lock()


class PBError(RuntimeError):
    pass


def _auth() -> str:
    if not config.PB_SUPERUSER_EMAIL or not config.PB_SUPERUSER_PASSWORD:
        raise PBError("Не заданы PB_SUPERUSER_EMAIL / PB_SUPERUSER_PASSWORD в .env.")
    with httpx.Client(timeout=config.SOURCE_TIMEOUT) as client:
        res = client.post(
            config.PB_URL + "/api/collections/_superusers/auth-with-password",
            json={"identity": config.PB_SUPERUSER_EMAIL, "password": config.PB_SUPERUSER_PASSWORD},
        )
    if res.status_code != 200:
        raise PBError(f"PocketBase auth {res.status_code}: {res.text[:200]}")
    _token["value"] = res.json()["token"]
    return _token["value"]


def _request(method: str, path: str, **kwargs):
    for attempt in (1, 2):
        with _lock:
            if not _token["value"]:
                _auth()
            token_value = _token["value"]
        headers = dict(kwargs.get("headers", {}))
        headers["Authorization"] = token_value
        rest = {k: v for k, v in kwargs.items() if k != "headers"}
        with httpx.Client(timeout=config.SOURCE_TIMEOUT) as client:
            res = client.request(method, config.PB_URL + path, headers=headers, **rest)
        # 401 — токен протух, чистим и пробуем ещё раз
        if res.status_code == 401 and attempt == 1:
            with _lock:
                _token["value"] = ""
            continue
        if res.status_code >= 400:
            raise PBError(f"PocketBase {method} {path} -> {res.status_code}: {res.text[:300]}")
        return res.json() if res.content else {}
    return {}


def list_records(collection: str, filter: str = "", sort: str = "", per_page: int = 200, fields: str = "") -> list:
    params = {"perPage": per_page}
    if filter:
        params["filter"] = filter
    if sort:
        params["sort"] = sort
    if fields:
        params["fields"] = fields
    return _request("GET", f"/api/collections/{collection}/records", params=params).get("items", [])


def get_record(collection: str, record_id: str) -> dict:
    return _request("GET", f"/api/collections/{collection}/records/{record_id}")


def create_record(collection: str, data: dict) -> dict:
    return _request("POST", f"/api/collections/{collection}/records", json=data)


def update_record(collection: str, record_id: str, data: dict) -> dict:
    return _request("PATCH", f"/api/collections/{collection}/records/{record_id}", json=data)
