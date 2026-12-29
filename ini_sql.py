import sqlite3
import snapshot
import notifications
import holidays
from database import DATABASE

def ini_db():
    # создаем и подключаемся к бд
    with sqlite3.connect(DATABASE) as conn:
        # создаем курсор
        cursor = conn.cursor()

        # вставляем НОВУЮ ГРУППУ
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS groups (
                group_name TEXT PRIMARY KEY,
                file_path TEXT NOT NULL
            )
        """)

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS distance_cabinets (
                subject TEXT PRIMARY KEY,
                room_number TEXT NOT NULL
            )
        """)

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS distance_cabinets_raw (
                subject TEXT PRIMARY KEY,
                room_number TEXT NOT NULL
            )
        """)

        # основное бд йоу
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS schedule (
                run_id INTEGER,
                group_name TEXT NOT NULL,
                pair_number INTEGER NOT NULL,
                day_of_week TEXT NOT NULL,
                subject TEXT,
                room TEXT,
                UNIQUE(group_name, day_of_week, pair_number)
            );
        """)

        # бд клон, для старого расписания
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS schedule_snapshot (
                group_name TEXT NOT NULL,
                pair_number INTEGER NOT NULL,
                day_of_week TEXT NOT NULL,
                subject TEXT,
                room TEXT,
                UNIQUE(group_name, day_of_week, pair_number)
            );
        """)

        # id INTEGER PRIMARY KEY AUTOINCREMENT - означает, что бд будет сама придумывать уникальный id
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS parser_runs ( 
                id INTEGER PRIMARY KEY AUTOINCREMENT, 
                start_time TEXT NOT NULL,
                end_time TEXT,
                status TEXT NOT NULL
            );
        """)

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS pair_times (
                day_type TEXT NOT NULL,
                pair_number INTEGER NOT NULL,
                start_time TEXT NOT NULL,
                end_time TEXT NOT NULL,
                UNIQUE(day_type, pair_number, start_time, end_time)
            );
        """)

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS teachers (
                specialty   TEXT NOT NULL, 
                subject     TEXT NOT NULL,
                teacher_name TEXT NOT NULL,
                position    TEXT,
                UNIQUE(specialty, subject, teacher_name)
            );
        """)

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS user_groups (
                user_id INTEGER PRIMARY KEY,
                group_name TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
        """)

        conn.commit()

        # Таблицы для прошлой версии расписания и временного парсинга
        snapshot.ensure_tables(conn)
        # Таблица настроек уведомлений об изменениях
        notifications.ensure_tables(conn)
        # Таблица состояния каникул
        holidays.ensure_tables(conn)