"""Хранение предыдущей версии расписания.

Раньше main.py при КАЖДОМ запуске парсера перезаписывал schedule_snapshot
текущим расписанием. Из-за этого после любого повторного запуска без изменений
"прошлая версия" становилась равна "текущей", и кнопка "Показать предыдущую
версию" пропадала.

Теперь снапшот обновляется только для тех пар (группа, день), где расписание
действительно изменилось. Повторные запуски парсера без изменений его не трогают.
"""


def ensure_tables(conn):
    """Создаёт служебные таблицы и переносит старые снапшоты в новый формат."""
    cursor = conn.cursor()

    # Метаданные: для каких (группа, день) есть сохранённая прошлая версия.
    # Отдельная таблица нужна, чтобы отличать "прошлой версии нет" от
    # "прошлая версия была пустой" (например, пары убрали).
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS schedule_snapshot_meta (
            group_name TEXT NOT NULL,
            day_of_week TEXT NOT NULL,
            captured_at TEXT,
            run_id INTEGER,
            PRIMARY KEY (group_name, day_of_week)
        )
    """)

    # Временная таблица, куда парсер складывает новое расписание.
    # Текущее schedule не трогаем, пока новое не распарсится целиком.
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS schedule_staging (
            run_id INTEGER,
            group_name TEXT NOT NULL,
            pair_number INTEGER NOT NULL,
            day_of_week TEXT NOT NULL,
            subject TEXT,
            room TEXT,
            UNIQUE(group_name, day_of_week, pair_number)
        )
    """)

    # Миграция: в старой БД снапшот уже есть, а метаданных нет.
    # Считаем, что прошлая версия существует для каждого дня из снапшота.
    cursor.execute("""
        INSERT OR IGNORE INTO schedule_snapshot_meta (group_name, day_of_week, captured_at, run_id)
        SELECT group_name, day_of_week, NULL, NULL
        FROM schedule_snapshot
        GROUP BY group_name, day_of_week
    """)

    conn.commit()


def clear_staging(conn):
    """Очищает временную таблицу перед новым запуском парсера."""
    conn.execute("DELETE FROM schedule_staging")
    conn.commit()


def get_changed_pairs(conn):
    """Возвращает список (group_name, day_of_week), где новое расписание отличается от текущего.

    Сравниваем в обе стороны, чтобы ловить и изменения/добавления, и удаления пар.
    """
    cursor = conn.cursor()
    cursor.execute("""
        SELECT group_name, day_of_week FROM (
            SELECT group_name, day_of_week, pair_number, subject, room
            FROM schedule
            EXCEPT
            SELECT group_name, day_of_week, pair_number, subject, room
            FROM schedule_staging
        )
        UNION
        SELECT group_name, day_of_week FROM (
            SELECT group_name, day_of_week, pair_number, subject, room
            FROM schedule_staging
            EXCEPT
            SELECT group_name, day_of_week, pair_number, subject, room
            FROM schedule
        )
        ORDER BY group_name, day_of_week
    """)
    return [tuple(row) for row in cursor.fetchall()]


def apply_new_schedule(conn, changed_pairs, run_id):
    """Сохраняет старую версию изменившихся дней и заменяет schedule на staging.

    Важно: НЕ делает commit — вызывающий код коммитит всё одной транзакцией
    (вместе со статусом запуска парсера).
    """
    cursor = conn.cursor()

    for group_name, day_of_week in changed_pairs:
        cursor.execute("""
            SELECT COUNT(*) FROM schedule
            WHERE group_name = ? AND day_of_week = ?
        """, (group_name, day_of_week))
        old_count = cursor.fetchone()[0]

        cursor.execute("""
            SELECT 1 FROM schedule_snapshot_meta
            WHERE group_name = ? AND day_of_week = ?
        """, (group_name, day_of_week))
        has_meta = cursor.fetchone() is not None

        # День появился впервые (раньше пар не было и прошлой версии нет) —
        # показывать нечего, поэтому снапшот не создаём.
        if old_count == 0 and not has_meta:
            continue

        # Прошлая версия = то, что сейчас лежит в schedule
        cursor.execute("""
            DELETE FROM schedule_snapshot
            WHERE group_name = ? AND day_of_week = ?
        """, (group_name, day_of_week))

        cursor.execute("""
            INSERT INTO schedule_snapshot (group_name, pair_number, day_of_week, subject, room)
            SELECT group_name, pair_number, day_of_week, subject, room
            FROM schedule
            WHERE group_name = ? AND day_of_week = ?
        """, (group_name, day_of_week))

        cursor.execute("""
            INSERT OR REPLACE INTO schedule_snapshot_meta
                (group_name, day_of_week, captured_at, run_id)
            VALUES (?, ?, CURRENT_TIMESTAMP, ?)
        """, (group_name, day_of_week, run_id))

    # Теперь можно безопасно заменить текущее расписание новым
    cursor.execute("DELETE FROM schedule")
    cursor.execute("""
        INSERT INTO schedule (run_id, group_name, pair_number, day_of_week, subject, room)
        SELECT run_id, group_name, pair_number, day_of_week, subject, room
        FROM schedule_staging
    """)
