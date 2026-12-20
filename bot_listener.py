# /opt/schedule/bot_listener.py
import os
import time
import sqlite3
import requests
from dotenv import load_dotenv
from send_widget import generate_widget_html
from datetime import datetime, timedelta
import threading

load_dotenv('/opt/schedule/monitor.env')
BOT_TOKEN = os.getenv('MONITOR_BOT_TOKEN')
API = f"https://api.telegram.org/bot{BOT_TOKEN}"
DB = '/opt/schedule/data/schedule.db'
WEBAPP_URL = 'https://vibebunker.ru'  # твой сайт для web_app кнопки

# Текст кнопки, которая будет висеть внизу постоянно
WIDGET_BUTTON_TEXT = "📅 Расписание"
# Виджеты в Telegram не работают — кнопку и отправку убрали на дальнюю полку.
# Когда фича вернётся, достаточно поставить True (код отправки остался ниже).
WIDGET_ENABLED = False


_cache = {"lessons": {}, "times": {}, "ts": 0}
_CACHE_TTL = 60  # секунд

def get_cached_data():
    now = time.time()
    if now - _cache["ts"] < _CACHE_TTL:
        return _cache
    conn = sqlite3.connect(DB)
    conn.row_factory = sqlite3.Row
    try:
        # один раз тянем ВСЁ расписание и все times
        lessons_rows = conn.execute(
            "SELECT group_name, day_of_week, pair_number, subject, room "
            "FROM schedule ORDER BY pair_number ASC"
        ).fetchall()
        times_rows = conn.execute(
            "SELECT day_type, pair_number, start_time, end_time FROM pair_times"
        ).fetchall()
    finally:
        conn.close()

    lessons = {}
    for r in lessons_rows:
        lessons.setdefault((r["group_name"], r["day_of_week"]), []).append({
            "pair": r["pair_number"], "subject": r["subject"], "room": r["room"]
        })
    times = {}
    for r in times_rows:
        times.setdefault(r["day_type"], {}).setdefault(r["pair_number"], []).append({
            "start": r["start_time"], "end": r["end_time"]
        })
    _cache["lessons"] = lessons
    _cache["times"] = times
    _cache["ts"] = now
    return _cache


def get_group(user_id):
    """Достаёт группу пользователя из user_groups (или None)."""
    conn = sqlite3.connect(DB)
    try:
        row = conn.execute(
            "SELECT group_name FROM user_groups WHERE user_id = ?",
            (user_id,)
        ).fetchone()
        return row[0] if row else None
    finally:
        conn.close()


def _send_message_worker(chat_id, text, reply_markup):
    payload = {"chat_id": chat_id, "text": text}
    if reply_markup:
        payload["reply_markup"] = reply_markup
    try:
        requests.post(f"{API}/sendMessage", json=payload, timeout=10)
    except Exception as e:
        print(f"sendMessage err: {e}")


def send_message(chat_id, text, reply_markup=None):
    """Fire-and-forget. Не блокирует главный цикл."""
    _async(_send_message_worker, chat_id, text, reply_markup)

def _async(fn, *args, **kwargs):
    """Запускает fn(*args, **kwargs) в отдельном потоке. Не ждёт результата."""
    threading.Thread(target=fn, args=args, kwargs=kwargs, daemon=True).start()


def _send_widget_worker(chat_id, group):
    """Всё то же, что раньше делал send_widget, но крутится в отдельном потоке.
    Обработку ошибок делает сам — снаружи просить не надо."""
    try:
        html = generate_widget_html(group)
        r = requests.post(f"{API}/sendWidget", json={
            "chat_id": chat_id,
            "html": html,
            "width": 0,
            "height": 0,
            "caption": f"📅 Расписание {group}",
        }, timeout=15)
        data = r.json()
        if not data.get("ok", False):
            print(f"sendWidget fail: {data}")
            # раз не получилось — сообщим пользователю прямо отсюда
            _send_message_worker(
                chat_id,
                "Не удалось отправить виджет. Попробуй ещё раз.",
                None,
            )
    except Exception as e:
        print(f"sendWidget err: {e}")
        try:
            _send_message_worker(chat_id, "Ошибка отправки виджета.", None)
        except Exception:
            pass


def send_widget(chat_id, group):
    """Запускает отправку в фоне. Возвращает True сразу (не ждёт результата)."""
    _async(_send_widget_worker, chat_id, group)
    return True


def _answer_callback_worker(cb_id, text):
    try:
        requests.post(f"{API}/answerCallbackQuery", json={
            "callback_query_id": cb_id,
            "text": text
        }, timeout=10)
    except Exception as e:
        print(f"answerCallbackQuery err: {e}")


def answer_callback(cb_id, text):
    _async(_answer_callback_worker, cb_id, text)


def handle_start(chat_id, user_id):
    """Обработка /start: приветствие + постоянная кнопка внизу (или web_app на сайт)."""
    group = get_group(user_id)

    if group:
        if WIDGET_ENABLED:
            # Группа ЕСТЬ → нормальная клавиатура с «📅 Расписание»
            keyboard = {
                "keyboard": [[{"text": WIDGET_BUTTON_TEXT}]],
                "resize_keyboard": True,
                "is_persistent": True,
            }
            send_message(
                chat_id,
                f"👋 Привет! Твоя группа — {group}.\n"
                f"Жми кнопку внизу — пришлю расписание.",
                keyboard,
            )
        else:
            # Кнопка виджета на полке — открываем расписание на сайте,
            # заодно убираем старую reply-клавиатуру из чата.
            send_message(
                chat_id,
                f"👋 Привет! Твоя группа — {group}.\n"
                f"Расписание можно открыть на сайте: {WEBAPP_URL}",
                {"remove_keyboard": True},
            )
    else:
        # Группы НЕТ → две кнопки: «Открыть сайт» (inline web_app) + «🔄 Проверить группу» (reply)
        inline_keyboard = {
            "inline_keyboard": [[
                {"text": "Открыть сайт", "web_app": {"url": WEBAPP_URL}}
            ]]
        }
        # Сначала inline с web_app на сайт
        send_message(
            chat_id,
            "Сначала открой сайт — я запомню твою группу.\n"
            "Как выберешь группу — вернись сюда и нажми 🔄 Проверить группу.",
            inline_keyboard,
        )
        # Затем reply-клавиатура с «🔄 Проверить группу» (останется внизу)
        reply_keyboard = {
            "keyboard": [[{"text": "🔄 Проверить группу"}]],
            "resize_keyboard": True,
            "is_persistent": True,
        }
        send_message(
            chat_id,
            "Когда выберешь группу на сайте — жми кнопку внизу.",
            reply_keyboard,
        )

def handle_check_group(chat_id, user_id):
    group = get_group(user_id)
    if group:
        if WIDGET_ENABLED:
            # Группа появилась — шлём нормальную клавиатуру с «📅 Расписание»
            keyboard = {
                "keyboard": [[{"text": WIDGET_BUTTON_TEXT}]],
                "resize_keyboard": True,
                "is_persistent": True,
            }
            send_message(
                chat_id,
                f"✅ Вижу группу {group}. Жми кнопку внизу — пришлю расписание.",
                keyboard,
            )
        else:
            send_message(
                chat_id,
                f"✅ Вижу группу {group}.\n"
                f"Расписание можно открыть на сайте: {WEBAPP_URL}",
                {"remove_keyboard": True},
            )
    else:
        send_message(
            chat_id,
            "Пока не вижу группу. Открой сайт, выбери группу — и жми 🔄 снова.",
        )

def handle_widget_request(chat_id, user_id):
    group = get_group(user_id)
    if group:
        send_widget(chat_id, group)      # ← убрали проверку ok, обработка внутри
    else:
        send_message(chat_id, "Сначала открой сайт, чтобы я запомнил группу.")


def handle_widget_disabled(chat_id):
    send_message(
        chat_id,
        f"Кнопка отправки расписания в чат временно недоступна.\n"
        f"Открой расписание на сайте: {WEBAPP_URL}",
        {"remove_keyboard": True},
    )


def handle_callback(cb):
    """Обработка нажатия на inline-кнопку '📅 Прислать расписание' (старая из истории)."""
    user_id = cb["from"]["id"]
    chat_id = cb["message"]["chat"]["id"]
    cb_id = cb["id"]

    if cb.get("data") == "send_schedule":
        if not WIDGET_ENABLED:
            answer_callback(cb_id, "Открой расписание на сайте")
            handle_widget_disabled(chat_id)
            return
        group = get_group(user_id)
        if group:
            send_widget(chat_id, group)
            answer_callback(cb_id, "Отправляю...")   # ← "Отправляю" всегда, ошибка придёт отдельным сообщением
        else:
            answer_callback(cb_id, "Группа не найдена. Открой сайт.")

# ============================================================
# INLINE MODE
# ============================================================
DAYS_RU = ['ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ', 'ВС']


def get_day_type(day):
    if day == 'ПН':
        return 'monday'
    if day == 'СБ':
        return 'saturday'
    return 'weekday'


def _get_pair_times(day_type):
    """Список таймслотов на день. Дубликаты убираем (как в send_widget)."""
    conn = sqlite3.connect(DB)
    conn.row_factory = sqlite3.Row
    try:
        rows = conn.execute(
            "SELECT pair_number, start_time, end_time FROM pair_times "
            "WHERE day_type = ? ORDER BY pair_number ASC",
            (day_type,)
        ).fetchall()
    finally:
        conn.close()

    times = {}
    for r in rows:
        pn = r["pair_number"]
        if pn not in times:
            times[pn] = []
        entry = {"start": r["start_time"], "end": r["end_time"]}
        if entry not in times[pn]:
            times[pn].append(entry)
    return times


def _get_lessons(group, day):
    conn = sqlite3.connect(DB)
    conn.row_factory = sqlite3.Row
    try:
        rows = conn.execute(
            "SELECT pair_number AS pair, subject, room FROM schedule "
            "WHERE group_name = ? AND day_of_week = ? ORDER BY pair_number ASC",
            (group, day)
        ).fetchall()
    finally:
        conn.close()
    return [dict(r) for r in rows]


def _format_schedule(group, day, date_str, lessons, times):
    if not lessons:
        return f"<b>📅 {day}, {date_str} · {group}</b>\n\n🎉 Пар нет!"
    lines = [f"<b>📅 {day}, {date_str} · {group}</b>\n"]
    for l in lessons:
        pair = l["pair"]
        subject = l["subject"] or "—"
        room = l["room"] or "—"
        t = times.get(pair, [])
        time_str = f"{t[0]['start']}–{t[-1]['end']}" if t else "—"
        lines.append(f"<b>{pair}.</b> {subject}\n    🕐 {time_str}  ·  🚪 {room}")
    return "\n".join(lines)


def _resolve_target(raw, today):
    """
    Возвращает (target_date, mode_label) или (None, None).
    Правила:
      ""  → сегодня
      ">" → завтра
      "<" → вчера
      1..7 → день недели (1=ПН, 7=ВС). Если этот день в текущей неделе
             уже прошёл — берём следующую неделю.
    """
    raw = (raw or "").strip()

    if raw == "":
        return today, "Сегодня"
    if raw == ">":
        return today + timedelta(days=1), "Завтра"
    if raw == "<":
        return today - timedelta(days=1), "Вчера"

    if raw.isdigit() and 1 <= int(raw) <= 7:
        req_wd = int(raw) - 1          # 0=ПН ... 6=ВС
        today_wd = today.weekday()
        monday = today - timedelta(days=today_wd)
        if req_wd >= today_wd:
            target = monday + timedelta(days=req_wd)
        else:
            target = monday + timedelta(days=req_wd + 7)
        return target, DAYS_RU[req_wd]

    return None, None


def _answer_inline_worker(iq_id, results, cache_time):
    try:
        requests.post(f"{API}/answerInlineQuery", json={
            "inline_query_id": iq_id,
            "results": results,
            "cache_time": cache_time,
            "is_personal": True,
        }, timeout=10)
    except Exception as e:
        print(f"answerInlineQuery err: {e}")


def answer_inline_query(iq_id, results, cache_time=10):
    _async(_answer_inline_worker, iq_id, results, cache_time)


def _help_result():
    return {
        "type": "article",
        "id": "help",
        "title": "❓ Как пользоваться",
        "description": "пусто — сегодня · > — завтра · < — вчера · 1..7 — день",
        "input_message_content": {
            "message_text": (
                "📖 <b>Команды инлайн-бота:</b>\n"
                "• <code>@бот</code> — сегодня\n"
                "• <code>@бот &gt;</code> — завтра\n"
                "• <code>@бот &lt;</code> — вчера\n"
                "• <code>@бот 1..7</code> — день недели (1=ПН, 7=ВС)"
            ),
            "parse_mode": "HTML",
            "disable_web_page_preview": True,
        },
    }


def handle_inline(query):
    print(f"[INLINE] user={query['from']['id']} q={query.get('query','')!r}")
    iq_id = query["id"]
    user_id = query["from"]["id"]
    raw = query.get("query", "")
    group = get_group(user_id)

    # Нет группы — показываем ссылку на сайт
    if not group:
        results = [{
            "type": "article",
            "id": "no_group",
            "title": "Сначала выбери группу",
            "description": "Открой сайт и выбери свою группу",
            "input_message_content": {
                "message_text": (
                    "🔗 Открой сайт и выбери свою группу:\n"
                    f"{WEBAPP_URL}"
                ),
                "disable_web_page_preview": False,
            },
            "reply_markup": {
                "inline_keyboard": [[
                    {"text": "Открыть сайт", "url": WEBAPP_URL}
                ]]
            },
        }, _help_result()]
        answer_inline_query(iq_id, results)
        return

    today = datetime.now()
    target, mode_label = _resolve_target(raw, today)

    # Непонятный запрос — только справка
    if target is None:
        answer_inline_query(iq_id, [_help_result()])
        return

    day_label = DAYS_RU[target.weekday()]
    date_str = target.strftime("%d.%m")
    day_type = get_day_type(day_label)
    cache = get_cached_data()
    times = cache["times"].get(day_type, {})
    lessons = cache["lessons"].get((group, day_label), [])
    text = _format_schedule(group, day_label, date_str, lessons, times)

    title = f"{mode_label} · {date_str} ({day_label})"
    desc = f"{group} · {len(lessons)} пар" if lessons else f"{group} · пар нет"

    results = [
        {
            "type": "article",
            "id": f"sched_{user_id}_{target.strftime('%Y%m%d')}",
            "title": title,
            "description": desc,
            "input_message_content": {
                "message_text": text,
                "parse_mode": "HTML",
                "disable_web_page_preview": True,
            },
        },
        _help_result(),
    ]
    answer_inline_query(iq_id, results)

def main():
    offset = 0
    print("bot_listener started")

    while True:
        try:
            r = requests.get(
                f"{API}/getUpdates",
                params={"offset": offset, "timeout": 30},
                timeout=35,
            ).json()

            for upd in r.get("result", []):
                t = time.perf_counter()
                offset = upd["update_id"] + 1

                # ---- Обычные сообщения ----
                msg = upd.get("message")
                if msg:
                    text = msg.get("text", "")
                    chat_id = msg["chat"]["id"]
                    user_id = msg["from"]["id"]

                    if text == "/start":
                        handle_start(chat_id, user_id)
                    elif text == "🔄 Проверить группу":
                        handle_check_group(chat_id, user_id)
                    elif text == WIDGET_BUTTON_TEXT or text == "/widget":
                        if WIDGET_ENABLED:
                            handle_widget_request(chat_id, user_id)
                        else:
                            handle_widget_disabled(chat_id)

                # ---- Нажатия на inline-кнопки ----
                cb = upd.get("callback_query")
                if cb:
                    handle_callback(cb)
                # ---- Инлайн-режим ----
                iq = upd.get("inline_query")
                if iq:
                    handle_inline(iq)      
                print(f"[UPD] {upd.get('update_id')} took {int((time.perf_counter()-t)*1000)}ms")          

        except Exception:
            import traceback
            traceback.print_exc()
            time.sleep(1)


if __name__ == "__main__":
    main()