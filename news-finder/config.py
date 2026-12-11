"""Настройки сервиса news-finder. Читаются из .env (см. .env.example)."""

import os

from dotenv import load_dotenv

load_dotenv()

# --- GigaChat ---
GIGACHAT_AUTH_KEY = os.getenv("GIGACHAT_AUTH_KEY", "")
GIGACHAT_SCOPE = os.getenv("GIGACHAT_SCOPE", "GIGACHAT_API_PERS")
# Список доступных моделей аккаунта: GET {GIGACHAT_BASE_URL}/models.
# «GigaChat-Pro» из старых инструкций там больше нет (404 No such model),
# актуальные — линейка GigaChat-3 (Lightning/Pro/Ultra) и GigaChat-2.
GIGACHAT_MODEL = os.getenv("GIGACHAT_MODEL", "GigaChat-3-Pro")
# OAuth остаётся на ngw.devices.sberbank.ru, а сам чат Сбер переводит на
# api.giga.chat (старый gigachat.devices.sberbank.ru работает до 24.12.2026).
# Оба адреса вынесены в переменные, чтобы не переписывать код при смене.
GIGACHAT_AUTH_URL = os.getenv("GIGACHAT_AUTH_URL", "https://ngw.devices.sberbank.ru:9443/api/v2/oauth")
GIGACHAT_BASE_URL = os.getenv("GIGACHAT_BASE_URL", "https://api.giga.chat/v1")

# --- PocketBase ---
# 8093 — порт Naidii-инстанса (см. systemctl cat pb-naidii.service)
PB_URL = os.getenv("PB_URL", "http://127.0.0.1:8093")
PB_SUPERUSER_EMAIL = os.getenv("PB_SUPERUSER_EMAIL", "")
PB_SUPERUSER_PASSWORD = os.getenv("PB_SUPERUSER_PASSWORD", "")

# --- общий секрет с хуком PocketBase (pb_hooks/news_finder.pb.js) ---
INTERNAL_SECRET = os.getenv("INTERNAL_SECRET", "")

# --- поведение поиска ---
# таймаут на один RSS/статью: упавший источник не должен вешать весь поиск
SOURCE_TIMEOUT = float(os.getenv("SOURCE_TIMEOUT", "12"))
# сколько кандидатов максимум отправляем в GigaChat на оценку
MAX_CANDIDATES = int(os.getenv("MAX_CANDIDATES", "60"))
# сколько показываем в интерфейсе
RETURN_LIMIT = int(os.getenv("RETURN_LIMIT", "30"))
# таймаут на запрос в GigaChat (рерайт длинного текста идёт долго)
LLM_TIMEOUT = float(os.getenv("LLM_TIMEOUT", "180"))
