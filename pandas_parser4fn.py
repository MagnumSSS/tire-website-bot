import pandas as pd


HOLIDAY_MARKER = "КАНИКУЛЫ"


def _is_holiday_cell(value):
    """True, если в ячейке написано «КАНИКУЛЫ» (в т.ч. продублированное Excel'ем)."""
    if pd.isna(value):
        return False
    return HOLIDAY_MARKER in str(value).upper().replace("Ё", "Е")


def _parse_pair_number(value):
    """Номер пары из ячейки Excel. None — если это не число (например, «КАНИКУЛЫ»)."""
    if pd.isna(value):
        return 0
    text = str(value).strip()
    if not text:
        return 0
    try:
        return int(float(text))
    except (TypeError, ValueError):
        return None


def parse_and_save_schedule(conn, group_name, day_week, file_path, run_id, table_name="schedule"):
    """Парсит один день одной группы.

    Возвращает:
      "ok"      — день распарсен (пар может не быть, если день пустой);
      "holiday" — в этот день у группы каникулы (в таблице «КАНИКУЛЫ»);
      "invalid" — не нашли якорь/группу/день, структура таблицы не та.
    """
    day_offsets = {
        "ПН": 1,
        "ВТ": 7,
        "СР": 13,
        "ЧТ": 19,
        "ПТ": 25,
        "СБ": 31,
    } # создали таблицу смещений, относительно якоря

    # Читаем ВСЕ таблицы из HTML файла
    tables = pd.read_html(file_path)

    # tables — это список DataFrame'ов
    # tables[0] — первая таблица в файле
    df = tables[0]

    # наш индекс якоря, пока -1
    ancors_row = -1
    for row_idx in range(len(df)):
        # 1. fillna('') заменяет все NaN на пустые строки ""
        # 2..astype(str) гарантирует, что всё остальное тоже станет строкой

        # Превращаем все значения строки в строки и объединяем через пробел
        row_text = ' '.join(df.iloc[row_idx].fillna('').astype(str))

        if "н/п" in row_text and "Дисциплина" in row_text and "каб" in row_text:
            ancors_row = row_idx
            print(f"🎯 Якорь найден в строке {ancors_row}!")
            break

    # Проверка на случай, если таблица вообще кривая и якоря нет
    if ancors_row == -1:
        print("❌ Ошибка: Якорь не найден. Структура таблицы сломана.")
        return "invalid"


    # строка с группами
    groups = df.iloc[ancors_row-1]


    # считаем старт сложив расположение якоря + смещение
    offset = day_offsets.get(day_week, -1)
    if offset == -1 :
        print("Неправильный день")
        return "invalid"
    start_room = ancors_row + offset

    # eq сравнивает каждый элемент со строкой group_name в итоге будет в строке будет 3 колонки с нашей группой(инфа от pandas_parser2)
    # и вот тут нужен idmax который вернет id можно сказать первого совпадения
    start_col = groups.eq(group_name).idxmax()

    if groups[start_col] != group_name:
        print("Неправильная группа")
        return "invalid"

    # Каникулы: в блоке группы на этот день вместо пар стоит «КАНИКУЛЫ».
    # Ячейка объединена на много строк/колонок, поэтому проверяем весь блок.
    for i in range(start_room, start_room+6):
        block = df.iloc[i, start_col:start_col+3]
        if any(_is_holiday_cell(v) for v in block):
            print(f"🎄 Каникулы: {group_name} в {day_week}")
            return "holiday"


    # флаг для проверки повторяющихся пар, у которых нет номера кабинета
    prev_room = None
    prev_subject = None # прошлая пара, для сравнения с нынешней

    # Только для отладки?
    #print(f"Расписание в группе {group_name} в {day_week}: ")
    cursor = conn.cursor()

    # print(f"  [DEBUG] Начинаем цикл. start_room={start_room}, start_col={start_col}")

    for i in range(start_room, start_room+6):
        data = df.iloc[i, start_col:start_col+3] # i - строка, start_col:start_col+3 - ячейка
        if pd.isna(data.iloc[1]):
            # print(f"  [skip] Строка {i}: предмет пустой")
            continue 

        pair = _parse_pair_number(data.iloc[0])
        if pair is None:
            # Не число (например, «КАНИКУЛЫ» в объединённой ячейке) — пропускаем
            continue

        # Проверка кабинета пары
        room = data.iloc[2]
        subject = data.iloc[1]  # Получаем текущий предмет

        # отдельная проверка и занос в бд номеров дистанта
        if str(room).isdigit() and int(room) > 600:
            # INSERT OR IGNORE спасет от ошибки, если предмет уже есть в БД
            cursor.execute("""
                INSERT OR REPLACE INTO distance_cabinets_raw (subject, room_number)
                VALUES (?, ?)
            """, (subject, room))

        if pd.isna(room):
            if prev_room is not None and prev_subject == subject:
                room = prev_room # Используем кабинет из предыдущей строки
            else:
                room = "..."
        else:
            prev_room = room # Запоминаем текущий кабинет для следующих строк
            prev_subject = subject # и запоминаем предмет
        # print(f"  [INSERT] pair={pair}, subject='{data.iloc[1]}', room='{room}'")

        cursor.execute(f"""
            INSERT OR REPLACE INTO {table_name}
            (group_name, day_of_week, pair_number, subject, room, run_id) 
            VALUES (?, ?, ?, ?, ?, ?)
        """, (group_name, day_week, pair, subject, room, run_id))

        # print(f"  [DEBUG] cursor.rowcount = {cursor.rowcount}")

    return "ok"

    # # DEBUG       
    # print(f"  [DEBUG] Цикл завершен. Проверяем данные в БД...")
    # cursor.execute("SELECT COUNT(*) FROM schedule WHERE group_name = ?", (group_name,))
    # count = cursor.fetchone()[0]
    # print(f"  [DEBUG] Записей в БД для {group_name}: {count}")
    


