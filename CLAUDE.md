# Workout Bot — v0.1 (Telegram Mini App)

Форк `bot_test/` (v0.0). Добавлены FastAPI-бэкенд и React-фронтенд поверх той же SQLite-базы.
Бот (`aiogram`) и API (`uvicorn`) запускаются в **одном процессе** через `run.py`.

---

## Архитектура

```
Telegram ──polling──► aiogram бот (bot/)
                             │
                             ▼
                      SQLite (workout_bot.db)
                             ▲
                             │
Browser/Telegram ──HTTPS──► FastAPI (api/) ──► bot/db/queries.py
                             │
                             └──► статика React (api/static/)
```

Один процесс: `asyncio.gather(dp.start_polling(...), uvicorn.Server(...).serve(), reminder_loop(bot))`.
Одна БД: `async_session_factory` из `bot/db/base.py` используется и ботом, и API.
`app.state.bot` — экземпляр Bot прокидывается в FastAPI через `run.py`.

---

## Структура проекта

```
bot_test_0.1/
  bot/                        # aiogram-бот
    db/
      base.py                 # async_session_factory, init_db()
      models.py               # ORM: User, WorkoutSession, ExerciseEntry, BodyWeightEntry, Booking
      queries.py              # 13+ async-функций бизнес-логики
    handlers/                 # common, workout, bodyweight, stats, admin
    middlewares/db.py         # DbSessionMiddleware
    config.py                 # Settings: bot_token, database_url, admin_ids, dev_mode,
                              #   trainer_id, working_hours_start, working_hours_end (default 8–24)
    main.py                   # build_dispatcher_and_bot()
    reminders.py              # asyncio-цикл: напоминания за 24ч и 1ч до тренировки

  api/                        # FastAPI-бэкенд
    main.py                   # FastAPI app, CORS, lifespan(init_db), StaticFiles
    auth.py                   # HMAC-валидация initData + dev-bypass
    deps.py                   # get_db_session()
    schemas.py                # Pydantic-модели
    routes/
      auth.py                 # GET /api/auth/me
      sessions.py             # GET/POST /api/sessions, /{id}/exercises, /{id}/finish
      bodyweight.py           # GET/POST /api/bodyweight
      stats.py                # GET /api/stats/prs, /volume, /exercise/{name}
      bookings.py             # GET/POST/DELETE /api/bookings/*
    static/                   # собранный React (gitignore, npm run build)

  webapp/                     # React + Vite + TypeScript
    src/
      main.tsx                # точка входа, tg.ready(), applyTheme()
      App.tsx                 # BrowserRouter: / → Home, /workout/new → NewWorkout
      index.css               # дизайн-система (CSS-переменные, компоненты)
      api/
        client.ts             # api.get/post/delete с Authorization header
        types.ts              # TypeScript-типы
      lib/
        telegram.ts           # tg, getInitData(), applyTheme()
      pages/
        Home.tsx              # единственная страница: Command Center + 4 вкладки
        NewWorkout.tsx        # форма: notes → упражнения → finish
      components/
        SessionCard.tsx       # карточка тренировки
        ExerciseForm.tsx      # форма упражнения (name/sets/reps/weight)
        Chart.tsx             # обёртка recharts LineChart
    vite.config.ts            # build.outDir = ../api/static, proxy /api → :8080

  run.py                      # asyncio.gather: бот + uvicorn + reminder_loop :8080
  Dockerfile                  # multi-stage: node:20-alpine → python:3.12-slim
  fly.toml                    # Fly.io: region ams, port 8080, volume /data
  requirements.txt
  .env
```

---

## Дизайн Mini App — таб-навигация

Всё приложение живёт на одной странице (`/`). Навигация — таб-переключение: каждая вкладка
рендерит **только свой контент**; общего скролла между секциями нет. Якорей и `IntersectionObserver`
нет. `command-nav` — `position: fixed; bottom: 0`, кнопки с `onClick(() => setActiveSection(...))`.

### Структура вкладок

```
┌──────────────────────────────────┐
│  Контент активной вкладки        │  ← меняется при смене таба
├──────────────────────────────────┤
│  [Трен-ки] [Стат.] [Тело] [Book] │  ← fixed bottom nav
└──────────────────────────────────┘
```

| Вкладка | Контент |
|---|---|
| Трен-ки | Command Center (график, тайлы, шаблоны, кнопка) |
| Стат. | Последние тренировки + PR-список + прогресс + сравнение периодов |
| Тело | Вес тела: ввод, график, история |
| Запись / Тренер | Расписание (зависит от `is_admin`) |

### Command Center — плитка (вкладка «Трен-ки»)

Один режим — отображает недельный график, статистику, шаблоны и кнопку **+ Новая тренировка**.
Концепция «активной / неактивной» сессии удалена: нет live-chip, нет отдельного ACTIVE-режима.

- Недельный график (клик по дню → тренировки за этот день)
- Мини-тайлы: текущий вес, последняя тренировка с объёмом
- Ближайшая запись к тренеру (если есть бронь)
- Шаблоны тренировок («Старт» → открывает панель с предзаполненными упражнениями)
- Кнопка **+ Новая тренировка**

### Inline workout panel

`position: fixed` оверлей (`.workout-panel`), рендерится в `Home.tsx`. **Одношаговый флоу**:

- Поле заметки (необязательно) + список упражнений (локальный буфер, ✕ для удаления) + `<ExerciseForm>` + поле длительности + кнопка **Сохранить**
- Упражнения **не персистятся** до нажатия «Сохранить» — хранятся в `newExercises` с временными отрицательными id
- `finishNewWorkout()`: создаёт сессию → добавляет все упражнения через API → устанавливает длительность (PATCH) → финишит; всё в одном вызове
- `startFromTemplate()`: заполняет `newNotes` и `newExercises` из шаблона, открывает панель — без обращений к API до «Сохранить»
- Закрытие (← Назад): не делает refresh (сессия не была создана)

### Вкладка Schedule (Book)

Встроена прямо в `Home.tsx`, рендерится при `activeSection === 'schedule'`. Отдельной страницы нет.

- Горизонтальная полоса с 14 днями
- Сетка слотов: оранжевый = свободен, серый = занят, зелёный = моя запись
- Нажать на свободный → забронировать; на свой → отменить
- Список всех активных броней внизу

---

## Локальная разработка

### Запуск (всё сразу)

```powershell
cd d:\vscode\telega\bot_test_0.1
.\.venv\Scripts\python.exe run.py
```

- **Бот** — polling
- **API** — `http://localhost:8080/api/*`
- **Swagger** — `http://localhost:8080/docs`
- **React** — `http://localhost:8080` (из `api/static/`)

### Dev-режим (без Telegram)

`DEV_MODE=true` в `.env`. Клиент шлёт `Authorization: dev 1051956469`, API принимает.

**Перед деплоем убери `DEV_MODE=true`!**

### Frontend hot-reload

```powershell
# Терминал 1: backend
.\.venv\Scripts\python.exe run.py

# Терминал 2: vite
cd webapp
C:\tools\node-v22.13.1-win-x64\node.exe `
  C:\tools\node-v22.13.1-win-x64\node_modules\npm\bin\npm-cli.js run dev
```

Открывай `http://localhost:5173`.

> **Примечание:** `vite.config.ts` содержит `host: true` — Vite слушает на всех интерфейсах (IPv4 + IPv6). Без этого браузер может не подключиться.

### Сборка фронтенда

```powershell
$env:PATH = "C:\tools\node-v22.13.1-win-x64;" + $env:PATH
cd webapp
node C:\tools\node-v22.13.1-win-x64\node_modules\npm\bin\npm-cli.js run build
```

Node.js установлен портативно в `C:\tools\node-v22.13.1-win-x64\`.

---

## API

| Метод | Путь | queries.py |
|---|---|---|
| GET | `/api/auth/me` | `get_or_create_user` |
| GET | `/api/sessions?limit=&offset=&date=YYYY-MM-DD&tz_offset=N` | `get_recent_sessions` |
| POST | `/api/sessions` | `create_workout_session` |
| POST | `/api/sessions/{id}/exercises` | `add_exercise` |
| POST | `/api/sessions/{id}/finish` | `close_workout_session` |
| GET | `/api/bodyweight?limit=` | `get_bodyweight_series` |
| POST | `/api/bodyweight` | `log_bodyweight` |
| GET | `/api/stats/prs` | `get_exercise_prs` |
| GET | `/api/stats/exercise/{name}` | `get_exercise_progress` |
| GET | `/api/bookings/availability?date=YYYY-MM-DD` | `get_booked_slots_for_date` |
| POST | `/api/bookings` | `create_booking` |
| GET | `/api/bookings/my` | `get_user_bookings` |
| DELETE | `/api/bookings/{id}` | `cancel_booking` |

---

## Система бронирования

### Конфигурация (.env)

```
TRAINER_ID=123456789
WORKING_HOURS_START=5    # UTC. 5 UTC = 08:00 Москва
WORKING_HOURS_END=21     # UTC. 21 UTC = 00:00 Москва (полночь)
                         # Дефолт: 24 — слоты до 23:00 UTC
```

Формула: последний слот = `WORKING_HOURS_END - 1` (целый час).
`WORKING_HOURS_END=24` даёт слоты 0:00–23:00 UTC (весь день).
Для покрытия до полуночи Москвы (UTC+3): `WORKING_HOURS_END=21`.

### Напоминания

`bot/reminders.py` — каждые 60 сек проверяет бронирования и шлёт сообщение:
- за 24 часа (окно 23h–25h)
- за 1 час (окно 50m–70m)

Флаги `reminder_24h_sent` / `reminder_1h_sent` гарантируют ровно одну доставку.

---

## Auth

**Продакшн (`tma`):** HMAC-SHA256 валидация Telegram initData, `auth_date` не старше 24ч.

**Dev (`dev`):** только при `DEV_MODE=true` — `Authorization: dev <user_id>`.

---

## Дизайн-система

`webapp/src/index.css` — CSS-переменные:

| Переменная | Значение | Применение |
|---|---|---|
| `--bg` | `#070809` | фон страницы |
| `--bg-card` | `#101113` | карточки |
| `--bg-input` | `#191b1f` | инпуты |
| `--accent` | `#f36b21` | кнопки, активные элементы |
| `--accent2` | `#f59a3d` | веса, акценты |
| `--green` | `#35d07f` | объём, позитивные изменения |
| `--hint` | `#7d838d` | второстепенный текст |

Ключевые CSS-классы: `.command-shell`, `.command-nav` (4 колонки), `.idle-info-grid`,
`.idle-stat`, `.idle-stat--wide`, `.current-set`, `.set-meter`, `.quick-actions`,
`.quick-action--positive`, `.quick-action--finish`, `.content-section`, `.section-heading`,
`.stat-tile`, `.pr-list`, `.pr-row`, `.schedule-date-strip`, `.schedule-slot[--mine|--taken]`,
`.schedule-booking-row`.

---

## Как добавить новый эндпоинт

1. `bot/db/queries.py` — async-функция с `AsyncSession`
2. `api/schemas.py` — Pydantic request/response модель
3. `api/routes/*.py` — роут
4. `webapp/src/api/types.ts` — TypeScript-тип
5. `webapp/src/pages/Home.tsx` — вызов через `api.get/post`

---

## Зависимости

**Python** (`requirements.txt`):
- `aiogram==3.13.1`, `sqlalchemy==2.0.36`, `aiosqlite==0.20.0`
- `fastapi>=0.115.0`, `uvicorn[standard]>=0.32.0`, `pydantic-settings==2.6.1`

**Node** (`webapp/package.json`):
- `react 18`, `react-router-dom 6`, `recharts 2`, `vite`, `typescript`

---

## Деплой на Fly.io

```powershell
fly auth login
cd d:\vscode\telega\bot_test_0.1
fly launch --no-deploy
fly volumes create data --size 1 --region ams
fly secrets set BOT_TOKEN=<токен> ADMIN_IDS=<id>
fly deploy
```

После деплоя: BotFather → Menu Button → URL = `https://<app-name>.fly.dev`

---

## Тест в Telegram локально (cloudflared)

```powershell
# Терминал 1: backend
.\.venv\Scripts\python.exe run.py
# Терминал 2: vite
cd webapp && npm run dev
# Терминал 3: туннель
C:\tools\cloudflared.exe tunnel --url http://localhost:5173
```

---

## Что не входит в scope

- Социальные фичи, email/пароль, миграции схемы, push-уведомления, тесты

## Стоимость: 0 ₽/мес (Fly.io free tier)

---

## Изменения v0.2 (в процессе)

### Завершено
- **Статистика**: удалён `max_reps` из PR, удалён эндпоинт `/api/stats/volume` и его UI
- **Язык**: мини-апп переведён на русский (Home.tsx, ExerciseForm.tsx, SessionCard.tsx, reminders.py)
- **Timezone fix**: бэкенд хранит UTC без `Z`; фронтенд добавляет `Z` при парсинге через утилиту `utc()` в Home.tsx и SessionCard.tsx — без этого браузер интерпретирует время как локальное (+3ч), таймер тренировки показывал 3:00:00 вместо 0:00:00
- **Шаблоны (bugfix)**: `create_template` в queries.py использовал `session.refresh()` без `selectinload`, что вызывало `MissingGreenlet` при сериализации relationship в async-контексте; исправлено на повторный запрос с `selectinload(WorkoutTemplate.exercises)`
- **Редактирование сессий**: в SessionCard добавлено редактирование времени начала (`datetime-local` input) и длительности в минутах; бэкенд PATCH принимает `started_at` + `finished_at` и сохраняет оба; фронтенд использует ответ сервера (не optimistic update) чтобы избежать рассинхронизации
- **Список тренировок**: `visibleCount` state — по умолчанию показывается 1 тренировка, кнопки «Загрузить ещё» / «Свернуть»; загрузка из API и отображение разделены
- **Пропорциональный график недели**: высота баров строго пропорциональна длительности (без искусственных минимумов); `maxDuration = Math.max(...days, 1)`; авто-обновление после любого изменения сессии
- **Клик по колонке недели**: показывает тренировки за этот день прямо под графиком (панель с `SessionCard`, полный edit/delete); данные тянутся с сервера по дате — работает для любой недели, не только текущей
- **Bugfix `week_start_iso`**: бэкенд возвращал UTC-дату понедельника (`week_start.date()`), что для UTC+3 давало воскресенье; исправлено на `week_start_local.date()` — локальную дату
- **Убран активный/неактивный режим**: концепция незавершённой «активной» сессии удалена; тренировка заполняется офлайн (заметка + упражнения в буфере) и сохраняется сразу как завершённая; `activeSession`, `openAddSet`, `finishWorkout`, шаг `notes` в панели — всё удалено
- **Московское время**: всё приложение жёстко привязано к UTC+3 (Europe/Moscow) независимо от часового пояса устройства: `tz_offset=180` во всех API-запросах, `timeZone: 'Europe/Moscow'` во всех `toLocaleString`/`toLocaleDateString`, `toLocalInputValue` конвертирует UTC → Москва, при сохранении `started_at` из `datetime-local` добавляется суффикс `+03:00`
- **Таб-навигация (bottom nav)**: убран скролл между секциями; `command-nav` переведён в `position: fixed; bottom: 0`, якоря (`#train` и др.) и `IntersectionObserver` удалены; каждая вкладка рендерит только свой контент по `activeSection`; ссылки `<a href="#...">` заменены на `<button onClick={() => setActiveSection('...')}>` 
- **Последние тренировки → вкладка «Стат.»**: список сессий перенесён с вкладки «Трен-ки» (остался только Command Center) на вкладку «Стат.» — отображается первым, выше PR-списка и сравнения периодов

### В плане
- ~~Удаление записей веса тела (`DELETE /api/bodyweight/{id}`)~~ ✓
- ~~Шаблоны тренировок (новые модели `WorkoutTemplate` / `TemplateExercise`, API, фронтенд)~~ ✓
- ~~Сравнение двух периодов (`GET /api/stats/compare`)~~ ✓
- ~~Админ-панель тренера (управление бронями, имена клиентов на слотах)~~ ✓
- ~~Клик по колонке недельного графика → тренировки за день~~ ✓

### Админ-панель тренера (завершено)
- `GET /api/auth/me` теперь возвращает `is_admin: bool` (`MeResponse` схема)
- `bot/db/queries.py`: `get_all_users`, `get_booked_slots_with_users`, `cancel_booking_admin`
- `api/routes/admin.py` (новый файл):
  - `GET /api/admin/users` — все пользователи
  - `GET /api/admin/bookings?date=` — брони на дату с именами клиентов
  - `POST /api/admin/bookings` — создать бронь для любого пользователя (уведомляет клиента)
  - `DELETE /api/admin/bookings/{id}` — отменить любую бронь (уведомляет клиента)
  - Все эндпоинты проверяют `admin_id_set` → 403 для не-администраторов
- Фронтенд: 5-я вкладка «Тренер» в nav (видна только `is_admin == true`)
- `#admin` раздел: датовая полоса, слот-грид с именами клиентов, клик на занятый слот = отмена, клик на свободный = выбор клиента из `<select>` + «Записать», список броней дня внизу

### Сравнение периодов (завершено)
- `bot/db/queries.py`: `get_period_stats(session, user_id, start, end)` → sessions_count, total_volume, top_exercises (топ-5 по max_weight), avg_bodyweight
- `api/schemas.py`: `PeriodStats`, `PeriodTopExercise`, `PeriodCompareResponse`
- `api/routes/stats.py`: `GET /api/stats/compare?p1_start=&p1_end=&p2_start=&p2_end=`
- `webapp/src/api/types.ts`: `PeriodStats`, `PeriodTopExercise`, `PeriodCompareResponse`
- Фронтенд `#stats`: выбор 2 периодов (4 пресета: Этот/Прошлый месяц, Эта/Прошлая неделя), кнопка «Сравнить», таблица с Δ (зелёный = рост, оранжевый = снижение)

### Шаблоны тренировок (завершено)
- Модели: `WorkoutTemplate`, `TemplateExercise` в `bot/db/models.py`
- API: `GET/POST/PUT /api/templates`, `DELETE /api/templates/{id}` в `api/routes/templates.py`
- `PUT /api/templates/{id}` — редактирование (заменяет все упражнения через `update_template` в queries.py)
- Фронтенд `#train`: список шаблонов с кнопками «Старт», «✏» (редактировать), «✕» (удалить)
- «+ Создать» открывает inline-панель (2 шага: название → упражнения через ExerciseForm + ✕ у каждого упражнения)
- «✏» открывает панель сразу на шаге упражнений (`setTemplateStep('exercises')`); всё в одном `.card`-блоке с разделителями; вверху — редактируемое название шаблона; каждое упражнение — редактируемый `<input>` названия + инлайн-поля Подх./Повт./Вес кг + ✕; `ExerciseForm` поддерживает `compact` prop (без card-обёртки); при сохранении делает PUT вместо POST
- Command Center: список шаблонов — «Старт» прямо из Command Center
- `startFromTemplate()` заполняет локальный буфер упражнений и открывает панель; реальные API-запросы делаются только при нажатии «Сохранить»
- `api.put` добавлен в `webapp/src/api/client.ts`

### Недельный график — клик по дню (завершено)

**Backend:**
- `get_recent_sessions` в `queries.py` принимает опциональные `date_local: dt.date | None` и `tz_offset_min: int = 0`; при наличии `date_local` фильтрует сессии по UTC-диапазону соответствующих суток
- `GET /api/sessions` принимает `?date=YYYY-MM-DD&tz_offset=N`; при наличии `date` — `has_more` всегда `False`
- Bugfix: `week_start_iso` теперь = `week_start_local.date().isoformat()` (до: UTC-дата, что давало сдвиг на 1 день для UTC+3)

**Frontend (`Home.tsx`):**
- `selectedBarDay: number | null` (0=Пн…6=Вс) — стейт выбранной колонки
- `weekDayLocalDate(weekStartIso, weekdayIdx)` — хелпер для вычисления локальной даты дня по `week_start_iso` + смещению
- `useEffect` на `[selectedBarDay, weekStats]` — при клике фетчит `GET /api/sessions?date=...&tz_offset=...`, результат в `barDaySessions`
- Каждая колонка `week-bar-col` кликабельна: повторный клик снимает выделение; невыбранные колонки `opacity: 0.4`; выбранная метка — `color: var(--accent)`
- При переключении недели (‹/›) `selectedBarDay` сбрасывается
- Панель под графиком: показывает полные `SessionCard` с поддержкой edit/delete; `onDeleted`/`onUpdated` обновляют одновременно `sessions` и `barDaySessions`

### Редактирование сессий — SessionCard (завершено)

- `toLocalInputValue(utcStr)` — конвертация UTC → `YYYY-MM-DDTHH:MM` **в московском времени** (`sv-SE` locale + `timeZone: 'Europe/Moscow'` для точного разбора)
- `durationMin` вычисляется до `useState`, чтобы избежать temporal dead zone
- Форма редактирования: время начала + длительность в минутах в одной строке (grid 1fr auto)
- `save()`: парсит `localStartedAt` как московское время (`+ ':00+03:00'`), вычисляет `finished_at = started_at_utc + duration_min * 60000`, отправляет PATCH
- PATCH `/api/sessions/{id}` принимает `started_at`, `finished_at`, `notes` независимо
