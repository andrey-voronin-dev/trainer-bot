# Trainer Bot — Telegram-бот и Mini App для персонального тренера

[![tests](https://github.com/andrey-voronin-dev/trainer-bot/actions/workflows/tests.yml/badge.svg)](https://github.com/andrey-voronin-dev/trainer-bot/actions/workflows/tests.yml)

Дневник тренировок для тренера и его клиентов внутри Telegram: запись подходов прямо в зале,
статистика и рекорды, вес, расписание и запись к тренеру.
Сделан для реальной работы: я персональный тренер и пользуюсь им со своими клиентами.

<p>
  <img src="docs/screenshots/home.png" width="200" alt="Главный экран: серия недель и неделя">
  <img src="docs/screenshots/stats.png" width="200" alt="Статистика: рекорды и рост веса">
  <img src="docs/screenshots/weight.png" width="200" alt="Вес: замеры и история">
  <img src="docs/screenshots/trainer.png" width="200" alt="Экран тренера: клиенты и их цели">
</p>

<sub>Скриншоты сняты на демо-данных, клиенты вымышленные.</sub>

## Что умеет

**Клиент**
- Записывает тренировку по подходам: вес, повторы, разминка, отдельно правая и левая сторона, пометки.
  Подходы сохраняются и без интернета, а на сервер уходят, когда связь появится.
- Видит, что делал в прошлый раз, рекорды по каждому упражнению и рост за месяц.
- Ставит цель на неделю. Табло считает серию недель подряд, в которые цель выполнена.
- Ведёт вес и смотрит график изменений.
- Записывается к тренеру на свободное время, бот напоминает о занятии.

**Тренер**
- Список клиентов: последняя тренировка, вес, выполнение цели.
- Тренирует клиента или двоих сразу и записывает подходы за всех на одном экране.
- Планы тренировок, расписание на неделю и месяц, сравнение двух периодов.
- Выгрузка данных и импорт прошлых тренировок из файла (`/export`, `/import`).

## Стек

| Часть | Технологии |
|---|---|
| Бот | Python 3.12, aiogram 3, напоминания по расписанию |
| API | FastAPI, SQLAlchemy 2 (async), SQLite, проверка подписи Telegram `initData` |
| Mini App | React 18, TypeScript, Vite, своя дизайн-система «Табло» ([docs/design.md](docs/design.md)) |
| Тесты | pytest — 131 тест, Vitest + Testing Library — 157 тестов, GitHub Actions на каждый PR |
| Деплой | Docker, Amvera / Fly.io |

## Как сделан

Проект собран с ИИ-агентами (Claude Code, Codex): код пишут агенты, моя часть работы —
продуктовая и инженерная вокруг этого:

- ставлю задачи и пишу спецификации ([docs/spec-podhody.md](docs/spec-podhody.md)) и макеты экранов
  ([docs/design/boards](docs/design/boards));
- каждая доработка идёт отдельной веткой и pull request: 16 PR, 77 коммитов;
- проверяю результат руками на телефоне, нахожу ошибки и отправляю на исправление
  (например, PR «девять ошибок из ревью»), принимаю работу;
- слежу, чтобы тесты проходили в CI, деплою.

## Структура

```
bot/       Telegram-бот: команды, напоминания, импорт/экспорт, модели БД
api/       FastAPI: REST для Mini App, авторизация через Telegram
webapp/    Mini App на React + TypeScript
tests/     тесты бота и API (pytest)
docs/      спецификации и дизайн-система
```

## Запуск локально

```bash
pip install -r requirements-dev.txt
cp .env.example .env          # BOT_TOKEN от @BotFather, ADMIN_IDS — свой Telegram ID
python run.py                 # бот + API на :8080

cd webapp && npm install && npm run dev   # Mini App на :5173
pytest && (cd webapp && npm test)         # тесты
```

Чтобы открыть Mini App в браузере без Telegram: `DEV_MODE=true` в `.env` и
`VITE_DEV_USER_ID=<id>` в `webapp/.env.local`.

---

Автор — Андрей Воронин · Telegram [@Androiiidddddd](https://t.me/Androiiidddddd)
