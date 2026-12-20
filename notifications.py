"""Уведомления об изменениях расписания в Telegram.

Пользователь сохраняет группу через сайт (user_groups). Когда парсер видит
изменения для его группы/дня, он присылает сообщение в чат с ботом.
Отключить уведомления можно на сайте (таблица notification_settings).
"""

import os
import requests
from dotenv import load_dotenv

DAYS = ["ПН", "ВТ", "СР", "ЧТ", "ПТ", "СБ"]


def ensure_tables(conn):
    """Создаёт таблицу настроек уведомлений (идемпотентно)."""
    conn.execute("""
        CREATE TABLE IF NOT EXISTS notification_settings (
            user_id INTEGER PRIMARY KEY,
            enabled INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL
        )
    """)
    conn.commit()


def get_notification_enabled(conn, user_id):
    """Уведомления включены по умолчанию, пока пользователь не выключил их."""
    row = conn.execute(
        "SELECT enabled FROM notification_settings WHERE user_id = ?",
        (user_id,),
    ).fetchone()
    if row is None:
        return True
    return bool(row[0])


def set_notification_enabled(conn, user_id, enabled):
    conn.execute("""
        INSERT INTO notification_settings (user_id, enabled, updated_at)
        VALUES (?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(user_id) DO UPDATE SET
            enabled = excluded.enabled,
            updated_at = CURRENT_TIMESTAMP
    """, (user_id, 1 if enabled else 0))
    conn.commit()


def _get_bot_token():
    load_dotenv('/opt/schedule/monitor.env')
    return os.getenv('MONITOR_BOT_TOKEN')


def _fetch_pair_rows(conn, table, group_name, day_of_week):
    """Возвращает dict {pair: (subject, room)} из schedule или schedule_snapshot."""
    rows = conn.execute(f"""
        SELECT pair_number, subject, room
        FROM {table}
        WHERE group_name = ? AND day_of_week = ?
        ORDER BY pair_number ASC
    """, (group_name, day_of_week)).fetchall()
    return {row[0]: (row[1] or '', row[2] or '') for row in rows}


def _format_lesson(subject, room):
    subject = subject or '—'
    room = room or ''
    return f"{subject} (каб. {room})" if room else subject


def build_diff_lines(old_map, new_map):
    """Строит человекочитаемые строки изменений между старой и новой версией дня."""
    lines = []
    pairs = sorted(set(old_map) | set(new_map))
    for pair in pairs:
        old = old_map.get(pair)
        new = new_map.get(pair)
        if old is None and new is not None:
            lines.append(f"• {pair} пара: добавлена {_format_lesson(*new)}")
        elif old is not None and new is None:
            lines.append(f"• {pair} пара: убрана {_format_lesson(*old)}")
        elif old != new:
            old_subject, old_room = old
            new_subject, new_room = new
            if old_subject != new_subject:
                text = f"• {pair} пара: {old_subject or '—'} → {new_subject or '—'}"
                if old_room != new_room:
                    text += f" (каб. {old_room or '—'} → {new_room or '—'})"
                lines.append(text)
            elif old_room != new_room:
                lines.append(f"• {pair} пара: каб. {old_room or '—'} → {new_room or '—'}")
    return lines


def _build_group_message(conn, group_name, days):
    """Текст уведомления для одной группы со всеми изменившимися днями."""
    lines = [f"🔔 Расписание изменилось · {group_name}"]
    for day in DAYS:
        if day not in days:
            continue
        old_map = _fetch_pair_rows(conn, "schedule_snapshot", group_name, day)
        new_map = _fetch_pair_rows(conn, "schedule", group_name, day)
        diff_lines = build_diff_lines(old_map, new_map)
        if diff_lines:
            lines.append("")
            lines.append(f"{day}:")
            lines.extend(diff_lines)
    if len(lines) == 1:
        return None
    lines.append("")
    lines.append("Отключить уведомления можно на сайте.")
    message = "\n".join(lines)
    # Telegram ограничивает длину сообщения 4096 символами
    if len(message) > 3900:
        message = message[:3880].rstrip() + "\n…"
    return message


def _send_message(bot_token, chat_id, text):
    try:
        requests.post(
            f"https://api.telegram.org/bot{bot_token}/sendMessage",
            json={"chat_id": chat_id, "text": text},
            timeout=10,
        )
    except Exception as e:
        print(f"notify sendMessage err user={chat_id}: {e}")


def notify_changed_pairs(conn, changed_pairs, bot_token=None):
    """Рассылает уведомления пользователям об изменившихся днях.

    Возвращает количество отправленных сообщений.
    Вызывать ПОСЛЕ коммита нового расписания: schedule — новая версия,
    schedule_snapshot — старая версия изменившихся дней.
    """
    if not changed_pairs:
        return 0

    token = bot_token if bot_token is not None else _get_bot_token()
    if not token:
        print("notify: MONITOR_BOT_TOKEN не задан — уведомления пропущены")
        return 0

    # group_name -> set(day_of_week)
    changed_by_group = {}
    for group_name, day_of_week in changed_pairs:
        changed_by_group.setdefault(group_name, set()).add(day_of_week)

    sent = 0
    for group_name, days in changed_by_group.items():
        rows = conn.execute("""
            SELECT ug.user_id
            FROM user_groups ug
            LEFT JOIN notification_settings ns ON ns.user_id = ug.user_id
            WHERE ug.group_name = ?
              AND COALESCE(ns.enabled, 1) = 1
        """, (group_name,)).fetchall()
        if not rows:
            continue

        message = _build_group_message(conn, group_name, days)
        if not message:
            continue

        for row in rows:
            user_id = row[0]
            _send_message(token, user_id, message)
            sent += 1

    return sent
