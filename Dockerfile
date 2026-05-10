# Stage 1: build React app
FROM node:20-alpine AS web
WORKDIR /webapp
COPY webapp/package*.json ./
RUN npm ci
COPY webapp ./
RUN npm run build

# Stage 2: production image
FROM python:3.12-slim
WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY bot ./bot
COPY api ./api
COPY run.py ./
COPY --from=web /webapp/dist ./api/static

ENV DATABASE_URL=sqlite+aiosqlite:////data/workout_bot.db

CMD ["python", "run.py"]
