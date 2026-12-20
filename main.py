import sqlite3
import pandas_parser4fn 
import parser_n1
import add_time
import snapshot
import notifications
from database import DATABASE

DAYS = ["ПН", "ВТ", "СР", "ЧТ", "ПТ", "СБ"]

parser_n1.ini_parser_groups()
add_time.init_times()

with sqlite3.connect(DATABASE) as conn:
    cursor = conn.cursor()

    # Служебные таблицы для хранения прошлой версии расписания
    snapshot.ensure_tables(conn)
    notifications.ensure_tables(conn)
    snapshot.clear_staging(conn)

    # Запись о запуске
    cursor.execute("INSERT INTO parser_runs (start_time, status) VALUES (CURRENT_TIMESTAMP, 'running')")
    run_id = cursor.lastrowid
    conn.commit()

    # Читаем группы
    cursor.execute("SELECT group_name, file_path FROM groups")
    groups = cursor.fetchall()
    print(f"Найдено {len(groups)} групп. Начинаем парсинг...")

    try:
        # 1. Парсим НОВОЕ расписание во временную таблицу.
        #    Текущее schedule не трогаем — если парсинг упадёт, старое останется.
        for group_name, file_path in groups:
            path = f"data/{file_path}"
            for day in DAYS:
                print(f"Парсим группу: {group_name} в {day}")
                pandas_parser4fn.parse_and_save_schedule(
                    conn, group_name, day, path, run_id, table_name="schedule_staging"
                )

        # 2. Проверяем результат
        cursor.execute("SELECT COUNT(*) FROM schedule_staging")
        new_count = cursor.fetchone()[0]

        if new_count == 0:
            raise RuntimeError("Новое расписание пустое — текущее оставляем без изменений")

        # 3. Для изменившихся (группа, день) сохраняем старую версию в снапшот
        changed_pairs = snapshot.get_changed_pairs(conn)
        print(f"Изменения затронули дней: {len(changed_pairs)}")

        # 4. Подменяем текущее расписание новым
        snapshot.apply_new_schedule(conn, changed_pairs, run_id)

        cursor.execute("UPDATE parser_runs SET end_time = CURRENT_TIMESTAMP, status = 'success' WHERE id = ?", (run_id,))
        conn.commit()
        print(f"\n✅ Готово! Всего записей в БД: {new_count}")

        # Уведомления шлём после коммита: расписание уже новое, а снапшот хранит старую версию
        try:
            sent = notifications.notify_changed_pairs(conn, changed_pairs)
            if changed_pairs:
                print(f"Отправлено уведомлений об изменениях: {sent}")
        except Exception as e:
            print(f"⚠️ Не удалось разослать уведомления: {e}")

    except Exception as e:
        conn.rollback()
        print(f"\n❌ Ошибка парсинга: {e}")
        print("Текущее расписание оставлено без изменений")
        cursor.execute("UPDATE parser_runs SET end_time = CURRENT_TIMESTAMP, status = 'error' WHERE id = ?", (run_id,))
        conn.commit()
