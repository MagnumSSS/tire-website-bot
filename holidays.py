"""Состояние каникул и праздничные подписи для сайта.

Парсер видит в таблицах ntmm.ru надпись «КАНИКУЛЫ» и записывает сюда
признак того, что сейчас каникулы. Сайт читает его через /api/holiday
и вместо расписания показывает одну большую плашку.
"""

from datetime import datetime


def ensure_tables(conn):
    """Создаёт таблицу состояния приложения (идемпотентно)."""
    conn.execute("""
        CREATE TABLE IF NOT EXISTS app_state (
            key TEXT PRIMARY KEY,
            value TEXT,
            updated_at TEXT
        )
    """)
    conn.commit()


def _get_value(conn, key):
    row = conn.execute(
        "SELECT value FROM app_state WHERE key = ?",
        (key,),
    ).fetchone()
    return row[0] if row else None


def is_active(conn):
    """True, если последний успешный парсинг увидел каникулы."""
    try:
        return _get_value(conn, "holiday_active") == "1"
    except Exception:
        # Таблицы ещё нет (старая БД до первого запуска нового кода)
        return False


def set_active(conn, active):
    """Запоминает признак каникул. Не делает commit — это делает вызывающий код."""
    conn.execute("""
        INSERT INTO app_state (key, value, updated_at)
        VALUES ('holiday_active', ?, CURRENT_TIMESTAMP)
        ON CONFLICT(key) DO UPDATE SET
            value = excluded.value,
            updated_at = CURRENT_TIMESTAMP
    """, ("1" if active else "0",))


def get_holiday_greeting(now=None):
    """Подбирает заголовок и подпись плашки по времени года."""
    now = now or datetime.now()
    month = now.month

    if month == 12:
        return {
            "kind": "new_year_upcoming",
            "emoji": "🎄",
            "title": "С наступающим Новым годом!",
            "subtitle": "Ура, каникулы! Пар нет — отдыхаем и набираемся праздничного настроения.",
        }
    if month == 1:
        return {
            "kind": "new_year",
            "emoji": "🎄",
            "title": "С Новым годом!",
            "subtitle": "Каникулы продолжаются — пар нет, отдыхаем и празднуем!",
        }
    if month in (6, 7, 8):
        return {
            "kind": "summer",
            "emoji": "☀️",
            "title": "Ура, летние каникулы!",
            "subtitle": "Пар нет — солнце, отдых и никаких пар!",
        }
    return {
        "kind": "other",
        "emoji": "🎉",
        "title": "Каникулы!",
        "subtitle": "Пар нет — отдыхаем и набираемся сил!",
    }


def has_schedule(conn):
    """True, если в текущем расписании уже есть хотя бы одна пара."""
    try:
        return conn.execute("SELECT 1 FROM schedule LIMIT 1").fetchone() is not None
    except Exception:
        return False


def get_public_state(conn, now=None):
    """Ответ для /api/holiday.

    Если в расписании уже появились пары, показываем расписание, даже если
    флаг каникул почему-то остался со старого запуска.
    """
    if not is_active(conn) or has_schedule(conn):
        return {"active": False}
    state = {"active": True}
    state.update(get_holiday_greeting(now))
    return state
