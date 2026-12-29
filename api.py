from fastapi import FastAPI, Query, HTTPException
from database import get_db
from datetime import datetime, timezone
from contextlib import asynccontextmanager
import snapshot
import notifications
import holidays

from pydantic import BaseModel
from typing import List
from typing import Optional
import requests as tg_requests

from fastapi.middleware.cors import CORSMiddleware

# Функция для проверки валидности кабинета
import re
def is_valid_room(room):
    # Пропускаем "с/з", "ДП/з" и т.д.
    if not room or room in ['с/з', 'ДП/з', 'Отсутствует']:
        return False
    
    # Извлекаем числовую часть (например, "201а" → 201)
    match = re.match(r'^(\d+)', room)
    if match:
        room_number = int(match.group(1))
        return room_number <= 600  # Убираем всё, что больше 600
    return False

WEEK_DAYS = ["ПН", "ВТ", "СР", "ЧТ", "ПТ", "СБ"]

def is_second_course_group(group_name):
    """Группы 2 курса: АТ-281, К-241, ЭГ-21 и т.п."""
    return bool(re.search(r"-\s*2", group_name or ""))

def monday_without_talks(conn):
    """True, если >=90% групп 2 курса остались в понедельник без пары 0
    «Разговоры о важном» — значит, звонки в ПН сдвигать не нужно."""
    cursor = conn.cursor()
    cursor.execute("""
        SELECT group_name, pair_number, subject
        FROM schedule
        WHERE day_of_week = ?
    """, ("ПН",))
    groups_with_monday = set()
    groups_with_talks = set()
    for row in cursor.fetchall():
        group = row["group_name"]
        if not is_second_course_group(group):
            continue
        groups_with_monday.add(group)
        if row["pair_number"] == 0:
            subject = (row["subject"] or "").lower()
            if "разговор" in subject and "важн" in subject:
                groups_with_talks.add(group)
    if not groups_with_monday:
        return False
    missing = len(groups_with_monday - groups_with_talks)
    return missing / len(groups_with_monday) >= 0.9

def get_changed_days(conn, group):
    """Дни, где для группы есть сохранённый снапшот и расписание отличается от него."""
    cursor = conn.cursor()
    cursor.execute("""
        SELECT day_of_week FROM schedule_snapshot_meta
        WHERE group_name = ?
    """, (group,))
    meta_days = {row["day_of_week"] for row in cursor.fetchall()}
    if not meta_days:
        return []

    cursor.execute("""
        SELECT day_of_week, pair_number, subject, room
        FROM schedule
        WHERE group_name = ?
    """, (group,))
    current = {(r["day_of_week"], r["pair_number"], r["subject"], r["room"]) for r in cursor.fetchall()}

    cursor.execute("""
        SELECT day_of_week, pair_number, subject, room
        FROM schedule_snapshot
        WHERE group_name = ?
    """, (group,))
    snapshot_rows = {(r["day_of_week"], r["pair_number"], r["subject"], r["room"]) for r in cursor.fetchall()}

    diff_days = {row[0] for row in (current ^ snapshot_rows)}
    return [day for day in WEEK_DAYS if day in meta_days and day in diff_days]

# 0) Создаем модель ответа (как структура в Си)
class Lesson(BaseModel):
    pair: int
    subject: str
    room: str # первая структура, пара - урок - кабинет

class ScheduleResponse(BaseModel):
    group: str
    day: str
    lessons: List[Lesson] # вторая структура группа - день - первая структура

# При старте создаём служебные таблицы для версий расписания
# (идемпотентно: для старой БД перенесёт существующие снапшоты)
@asynccontextmanager
async def lifespan(app: FastAPI):
    conn = get_db()
    try:
        snapshot.ensure_tables(conn)
        notifications.ensure_tables(conn)
        holidays.ensure_tables(conn)
    finally:
        conn.close()
    yield

# 1) Создаем приложение - это наш продавец
app = FastAPI(lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Для разработки — любой домен
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# !! ВСЕ ЭТО Огромный блок, начиная с app.get заканчивая return !!
# 2) Создаем эндпоинт (маршрут) — это "полка", с которой клиент может взять товар
# 2.1) Используем модель в эндпоинте
@app.get("/api/schedule", response_model=ScheduleResponse)
# @app.get("/api/schedule") — это декоратор. Он говорит FastAPI: "Когда кто-то сделает GET-запрос по адресу /api/schedule, вызови функцию ниже". 
# GET — это метод HTTP для получения данных (как "показать" в браузере).
def get_schedule(
    group: str = Query(..., description="Название группы, например АТ-381"),
    day: str = Query(..., description="День недели, например ПН")
):  
    # 3) Пока возвращаем то, что прислал клиент
    # return {...} - функция возвращает словарь. FastAPI автоматически превратит его в JSON.
    # return {
    #     "group": group,
    #     "day": day,
    #     "message": "Пока тут заглушка"
    # } - ЭТО пока заглушка, без обращения к БД
    conn = get_db()
    cursor = conn.cursor()

    # ЗАПРОС К БД
    # AS pair потому что Pydantic ждет pair, ведь в классе Lesson прописано именно так
    cursor.execute("""
        SELECT pair_number AS pair, subject, room 
        FROM schedule 
        WHERE group_name = ? AND day_of_week = ?
        ORDER BY pair_number ASC
    """, (group, day)) # в функции передаем group, day и в зависимости от данных, отдаем нужное расписание

    rows = cursor.fetchall() # без Row был бы кортеж, а у нас словарь
    conn.close()

    if not rows:
        # Если ничего не нашли - 404
        raise HTTPException(status_code=404, detail=f"Расписание для {group} на {day} не найдено")

    return {
        "group": group,
        "day": day,
        "lessons": [dict(row) for row in rows] # Превращаем Row в dict
    }

# Расписание группы на всю неделю (для режима «Неделя»)
@app.get("/api/schedule_week")
def get_schedule_week(group: str = Query(..., description="Название группы")):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT day_of_week, pair_number AS pair, subject, room
        FROM schedule
        WHERE group_name = ?
        ORDER BY pair_number ASC
    """, (group,))
    rows = cursor.fetchall()
    changed_days = get_changed_days(conn, group)
    conn.close()

    days = {day: [] for day in ["ПН", "ВТ", "СР", "ЧТ", "ПТ", "СБ"]}
    for row in rows:
        day = row["day_of_week"]
        if day in days:
            days[day].append({
                "pair": row["pair"],
                "subject": row["subject"],
                "room": row["room"],
            })

    return {
        "group": group,
        "days": days,
        "changed_days": changed_days,
    }

# Второй эндпоинт
@app.get("/api/last_update")
def get_last_update():
    conn = get_db()
    cursor = conn.cursor()
    
    cursor.execute("""
        SELECT start_time, end_time 
        FROM parser_runs 
        WHERE status = 'success' 
        ORDER BY id DESC 
        LIMIT 1
    """)
    
    row = cursor.fetchone()
    conn.close()
    
    if not row:
        # Если таблица пустая (парсер еще ни разу не запускался)
        return {"message": "Расписание еще не обновлялось"}
        
    # 2. Форматируем ответ
    # row["start_time"] и row["end_time"] будут строками вида "2024-01-15 14:00:00"
    # Нам нужно отрезать секунды и оставить только часы и минуты (например, "14:00")
    
    # SQLite CURRENT_TIMESTAMP пишет UTC -> переводим в локальное время машины
    start = datetime.fromisoformat(row["start_time"]).replace(tzinfo=timezone.utc).astimezone()
    end = datetime.fromisoformat(row["end_time"]).replace(tzinfo=timezone.utc).astimezone()

    return {
        "updated_between": f"{start.strftime('%H:%M')} - {end.strftime('%H:%M')}",
        "start_time": start.strftime("%Y-%m-%d %H:%M:%S"),
        "end_time": end.strftime("%Y-%m-%d %H:%M:%S"),
    }

# выдача расписания по дням
@app.get("/api/pair_times")
def get_pair_times(day_type: str = Query(...)):
    """
    day_type: 'weekday' (ВТ-ПТ), 'monday' (ПН), или 'saturday' (СБ)
    """
    # это docstring (документационная строка).

    conn = get_db()
    effective_type = day_type
    monday_shifted = True
    if day_type == "monday":
        monday_shifted = not monday_without_talks(conn)
        if not monday_shifted:
            effective_type = "weekday"
    cursor = conn.cursor()

    # ЧТО ПРОСИМ (SELECT)
    # У КОГО ПРОСИМ (FROM)
    # СУЖАЕМ ПОИСК ПРОШЕНИЯ ПО УСЛОВИЮ (WHERE)
    # СОРТИРУЕМ РЕЗУЛЬТА ПО ВОЗРАСТАНИЮ (ASC)
    cursor.execute("""
        SELECT pair_number, start_time, end_time 
        FROM pair_times
        WHERE day_type = ?
        ORDER BY pair_number ASC
    """, (effective_type,))

    rows = cursor.fetchall()
    conn.close()
    times = {}
    seen = set()
    for row in rows:
        key = (row["pair_number"], row["start_time"], row["end_time"])
        if key in seen:
            continue
        seen.add(key)
        pair_num = row["pair_number"]
        if pair_num not in times:
            times[pair_num] = []
        times[pair_num].append({
            "start": row["start_time"],
            "end": row["end_time"] # обращение по ключам
        })    

    result = {
        "day_type": day_type,
        "effective_day_type": effective_type,
        "times": times
    }
    if day_type == "monday":
        result["monday_shifted"] = monday_shifted
    return result

# отдаем список групп
@app.get("/api/groups")
def get_groups():
    conn = get_db() # кастомная функция чтобы не вызывать with
    cursor = conn.cursor()

    cursor.execute("""
        SELECT group_name
        FROM groups
        ORDER BY group_name ASC
    """)

    rows = cursor.fetchall()
    conn.close()
    group_list = [row["group_name"] for row in rows]

    return {
        "groups": group_list
    }

# свободные комнаты в какой то день и в какую то пару
@app.get("/api/free_rooms")
def get_free_rooms(
    day: str = Query(..., description="Предполагаемый день"),
    pair: str = Query(..., description="Предполагаемая пара")
):
    conn = get_db()
    cursor = conn.cursor()

    # все кабинеты
    cursor.execute("""
        SELECT DISTINCT room 
        FROM schedule 
        WHERE room != 'Отсутствует'
    """)
    # как в прошлом эндпоинте используем такую стратегию
    # Выражение (expression) - row["room"] — то, что будет добавлено в новый список для каждого элемента
    all_rooms = set(row["room"] for row in cursor.fetchall())

    # теперь именно занятые пары
    cursor.execute("""
        SELECT DISTINCT room
        FROM schedule
        WHERE day_of_week = ? AND pair_number = ? AND room != 'Отсутствует'
    """, (day, pair))
    busy_rooms = set(row['room'] for row in cursor.fetchall())

    # просто вычитаем элементы из списка
    free_rooms = list(all_rooms - busy_rooms)
    # фильтруем список
    free_rooms = [room for room in free_rooms if is_valid_room(room)]
    # сортируем по возрастанию
    free_rooms.sort(key=lambda x: int(re.match(r'(\d+)', x).group(1)) if re.match(r'(\d+)', x) else 9999)
    return {
        "day": day,
        "pair": pair,
        "free_rooms": free_rooms
    }

# совмещенки
@app.get("/api/combined_classes")
def get_combined_classes(
    subject: Optional[str] = Query(None), # теперь тоже опционально
    day_week: str = Query(...),
    pair_num: Optional[str] = Query(None), # опциональный 
    room: Optional[str] = Query(None) # опциональный 
):      
    # ВАЛИДАЦИЯ: хотя бы один из subject или room должен быть передан
    if not subject and not room:
        raise HTTPException(
            status_code=400, 
            detail="Нужно указать хотя бы предмет или кабинет"
        )
    
    # ЧТО ПРОСИМ(SELECT)
    # У КОГО ПРОСИМ(FROM)
    # СУЖАЕМ ПОИСК ПО УСЛОВИЮ, теперь не просто строгое: = ?, а похожее: LIKE ?
    
    query = """
        SELECT group_name, day_of_week, pair_number, subject, room
        FROM schedule
        WHERE day_of_week = ?
    """
    params = [day_week]

    # Логика: день + выбранные фильтры.
    # Если переданы и предмет, и кабинет — сужаем поиск по обоим (AND):
    # пара должна совпадать и по предмету, и по кабинету.
    # Если передан только один — ищем только по нему.

    conditions = []

    # Добавляем условие, если параметр передан

    if subject:
        conditions.append("subject LIKE ?")
        params.append(f"%{subject}%")

    if room:
        conditions.append("room LIKE ?")
        params.append(f"%{room}%")
    
    # Объединяем условия через AND
    if conditions:
        query += " AND " + " AND ".join(conditions)
    
    # Добавляем опциональный фильтр по паре
    if pair_num is not None:
        query += " AND pair_number = ?"
        params.append(pair_num)

    query += " ORDER BY group_name, day_of_week, pair_number "
    
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute(query, params)
    rows = cursor.fetchall() # возвращает сырые sqlite3.Row, могло быть хуже
    conn.close()

    return {
        "query": subject or room,
        "groups": [dict(row) for row in rows]
    }


# api для старого расписани

@app.get("/api/schedule_snapshot")
def get_schedule_snapshot(
    group: str = Query(..., description="Название группы"),
    day: str = Query(..., description="День недели")
):
    conn = get_db()
    cursor = conn.cursor()

    # Есть ли для этой группы/дня сохранённая прошлая версия?
    cursor.execute("""
        SELECT captured_at
        FROM schedule_snapshot_meta
        WHERE group_name = ? AND day_of_week = ?
    """, (group, day))
    meta = cursor.fetchone()

    if meta is None:
        conn.close()
        raise HTTPException(status_code=404, detail="Снапшот не найден")

    cursor.execute("""
        SELECT pair_number AS pair, subject, room 
        FROM schedule_snapshot
        WHERE group_name = ? AND day_of_week = ?
        ORDER BY pair_number ASC
    """, (group, day)) # в функции передаем group, day и в зависимости от данных, отдаем нужное расписание

    rows = cursor.fetchall()
    conn.close()

    # SQLite CURRENT_TIMESTAMP пишет UTC -> переводим в локальное время
    captured_at = None
    if meta["captured_at"]:
        captured = datetime.fromisoformat(meta["captured_at"]).replace(tzinfo=timezone.utc).astimezone()
        captured_at = captured.strftime("%Y-%m-%d %H:%M:%S")

    return {
        "group": group,
        "day": day,
        "captured_at": captured_at,
        "lessons": [dict(row) for row in rows]
    }

@app.get("/api/has_changes")
def check_changes(
    group: str = Query(...),
    day: str = Query(...)
):
    conn = get_db()
    cursor = conn.cursor()

    # Если прошлой версии нет — показывать нечего
    cursor.execute("""
        SELECT 1 FROM schedule_snapshot_meta
        WHERE group_name = ? AND day_of_week = ?
    """, (group, day))
    if cursor.fetchone() is None:
        conn.close()
        return {"has_changes": False}

    # Сравниваем в ОБЕ стороны: и добавленные/изменённые, и удалённые пары
    cursor.execute("""
        SELECT
            (SELECT COUNT(*) FROM (
                SELECT pair_number, subject, room
                FROM schedule
                WHERE group_name = ? AND day_of_week = ?
                EXCEPT
                SELECT pair_number, subject, room
                FROM schedule_snapshot
                WHERE group_name = ? AND day_of_week = ?
            ))
            +
            (SELECT COUNT(*) FROM (
                SELECT pair_number, subject, room
                FROM schedule_snapshot
                WHERE group_name = ? AND day_of_week = ?
                EXCEPT
                SELECT pair_number, subject, room
                FROM schedule
                WHERE group_name = ? AND day_of_week = ?
            ))
    """, (group, day, group, day, group, day, group, day))

    diff_count = cursor.fetchone()[0]
    conn.close()

    # if diff_count > 0, значит есть отличия
    return{"has_changes": diff_count > 0}

@app.get("/api/distance")
def get_distance_number(
    # Query("group" - по умолчанию
    sort_by: str = Query("number", description="Сортировка: 'number' или 'subject'"),
    subject: Optional[str] = Query(None)
):
    conn = get_db()
    cursor = conn.cursor()

    if subject:
        cursor.execute("""
            SELECT subject, room_number
            FROM distance_cabinets
            WHERE subject = ?
        """, (subject, )) # без сортировки какой либо, но ищем предмет ЗАКОНЧИТЬ
    elif sort_by == "number":
        cursor.execute("""
            SELECT subject, room_number
            FROM distance_cabinets
            ORDER BY CAST(room_number AS INTEGER) ASC
        """)
    elif sort_by == "subject":
        cursor.execute("""
            SELECT subject, room_number
            FROM distance_cabinets
            ORDER BY subject ASC
        """)
    else:
        raise HTTPException(
            status_code=400, 
            detail="Нужно указать хотя бы сортировку или сам предмет"
        )

    rows = cursor.fetchall()
    conn.close()
    group_and_number = {}
    for row in rows:
        subj = row["subject"]
        distance_number = row["room_number"]
        group_and_number[subj] = distance_number

    return {
        "map": group_and_number
    }

# сортировка применяется сразу к двум таблицам, а не по отдельности 
@app.get("/api/distance_raw")
def get_distance_number(
    # Query("group" - по умолчанию
    sort_by: str = Query("number", description="Сортировка: 'number' или 'subject'"),
    subject: Optional[str] = Query(None)
):
    conn = get_db()
    cursor = conn.cursor()

    if subject:
        cursor.execute("""
            SELECT subject, room_number
            FROM distance_cabinets_raw
            WHERE subject = ?
        """, (subject, )) # без сортировки какой либо, но ищем предмет ЗАКОНЧИТЬ
    elif sort_by == "number":
        cursor.execute("""
            SELECT subject, room_number
            FROM distance_cabinets_raw
            ORDER BY CAST(room_number AS INTEGER) ASC
        """)
    elif sort_by == "subject":
        cursor.execute("""
            SELECT subject, room_number
            FROM distance_cabinets_raw
            ORDER BY subject ASC
        """)
    else:
        raise HTTPException(
            status_code=400, 
            detail="Нужно указать хотя бы сортировку или сам предмет"
        )

    rows = cursor.fetchall()
    conn.close()
    group_and_number = {}
    for row in rows:
        subj = row["subject"]
        distance_number = row["room_number"]
        group_and_number[subj] = distance_number

    return {
        "map": group_and_number
    }

@app.get("/api/teachers")
def get_teachers(
    specialty: str = Query(..., description="Специальность"),
    subject: Optional[str] = Query(None, description="Предмет (если нет — все предметы специальности)"),
):
    conn = get_db()
    cursor = conn.cursor()

    if subject:
        cursor.execute("""
            SELECT specialty, subject, teacher_name, position
            FROM teachers
            WHERE specialty = ? AND subject = ?
            ORDER BY teacher_name ASC
        """, (specialty, subject))
    else:
        cursor.execute("""
            SELECT specialty, subject, teacher_name, position
            FROM teachers
            WHERE specialty = ?
            ORDER BY subject ASC, teacher_name ASC
        """, (specialty,))

    rows = cursor.fetchall()
    conn.close()

    return {
        "specialty": specialty,
        "subject": subject,
        "count": len(rows),
        "teachers": [dict(row) for row in rows],
    }

@app.get("/api/teacher_specialties")
def get_teacher_specialties():
    conn = get_db()
    cursor = conn.cursor()
    
    # DISTINCT убирает дубликаты (у одной специальности много предметов)
    cursor.execute("""
        SELECT DISTINCT specialty 
        FROM teachers 
        ORDER BY specialty ASC
    """)
    
    rows = cursor.fetchall()
    conn.close()
    
    # Извлекаем только значения specialty из кортежей
    specialties = [row["specialty"] for row in rows]
    
    return {"specialties": specialties}


@app.get("/api/teacher_subjects")
def get_teacher_subjects(
    specialty: str = Query(..., description="Код специальности из первого селекта")
):
    conn = get_db()
    cursor = conn.cursor()

    cursor.execute("""
        SELECT DISTINCT subject
        FROM teachers
        WHERE specialty = ?
        ORDER BY subject ASC
    """, (specialty,))   # ← запятая, брат, запятая

    rows = cursor.fetchall()
    conn.close()

    return {
        "specialty": specialty,
        "subjects": [row["subject"] for row in rows],
    }


# ==========================================
# HTML WIDGETS ENDPOINT
# ==========================================
import os
import requests as tg_requests
from dotenv import load_dotenv

# Безопасная загрузка токена
load_dotenv('/opt/schedule/monitor.env')
BOT_TOKEN = os.getenv('MONITOR_BOT_TOKEN')
WEBAPP_URL = 'https://vibebunker.ru'

try:
    from send_widget import generate_widget_html
except ImportError as e:
    print(f"⚠️ Не удалось импортировать send_widget: {e}")
    generate_widget_html = None

@app.post("/api/send_widget")
def send_widget_endpoint(user_id: int = Query(...), group: str = Query(...)):
    if not BOT_TOKEN:
        raise HTTPException(status_code=500, detail="BOT_TOKEN не настроен")
    if not generate_widget_html:
        raise HTTPException(status_code=500, detail="Модуль генерации виджетов недоступен")
    
    try:
        html = generate_widget_html(group)
        size_kb = len(html.encode('utf-8')) / 1024
        
        if size_kb > 32:
            return {"ok": False, "error": f"Widget size {size_kb}KB exceeds 32KB limit"}
            
        resp = tg_requests.post(
            f"https://api.telegram.org/bot{BOT_TOKEN}/sendWidget",
            json={
                "chat_id": user_id, 
                "html": html, 
                "width": 0, 
                "height": 0,
                "caption": f"📅 Расписание {group}"
            },
            timeout=10
        )
        return {"ok": resp.json().get("ok", False), "detail": resp.json()}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))




@app.post("/api/register_user")
def register_user(
    user_id: int = Query(...),
    group: str = Query(...)
):
    conn = get_db()
    cursor = conn.cursor()

    # 1. Смотрим, была ли у пользователя группа раньше
    cursor.execute("SELECT group_name FROM user_groups WHERE user_id = ?", (user_id,))
    old = cursor.fetchone()
    old_group = old["group_name"] if old else None

    # 2. Сохраняем/обновляем группу
    cursor.execute("""
        INSERT OR REPLACE INTO user_groups (user_id, group_name, updated_at)
        VALUES (?, ?, CURRENT_TIMESTAMP)
    """, (user_id, group))
    conn.commit()
    conn.close()

    # 3. Шлём сообщение в чат ТОЛЬКО при первой регистрации или смене группы
    #    (иначе бот будет спамить при каждом заходе на сайт).
    #    Кнопку «📅 Расписание» убрали (виджеты не работают) — заодно скрываем
    #    старую reply-клавиатуру, если она осталась в чате.
    if BOT_TOKEN and old_group is None:
        try:
            tg_requests.post(
                f"https://api.telegram.org/bot{BOT_TOKEN}/sendMessage",
                json={
                    "chat_id": user_id,
                    "text": (
                        f"✅ Группа {group} сохранена.\n"
                        f"Расписание можно открыть на сайте: {WEBAPP_URL}\n"
                        "Уведомления об изменениях можно отключить на сайте."
                    ),
                    "reply_markup": {"remove_keyboard": True},
                },
                timeout=10,
            )
        except Exception as e:
            print(f"register_user notify err: {e}")

    return {"ok": True}


@app.get("/api/notifications")
def get_notifications(user_id: int = Query(...)):
    conn = get_db()
    try:
        enabled = notifications.get_notification_enabled(conn, user_id)
    finally:
        conn.close()
    return {"enabled": enabled}


@app.post("/api/notifications")
def set_notifications(
    user_id: int = Query(...),
    enabled: bool = Query(...),
):
    conn = get_db()
    try:
        notifications.set_notification_enabled(conn, user_id, enabled)
    finally:
        conn.close()
    return {"ok": True, "enabled": enabled}


@app.get("/api/holiday")
def get_holiday():
    """Активны ли сейчас каникулы (по данным последнего парсинга)."""
    conn = get_db()
    try:
        return holidays.get_public_state(conn)
    finally:
        conn.close()


@app.get("/api/health")
def health():
    return {"status": "ok", "timestamp": datetime.now().isoformat()}