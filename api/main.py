import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from bot.db.base import init_db
from api.routes.admin import router as admin_router
from api.routes.auth import router as auth_router
from api.routes.bodyweight import router as bodyweight_router
from api.routes.clients import router as clients_router
from api.routes.bookings import router as bookings_router
from api.routes.exercises import router as exercises_router
from api.routes.goal import router as goal_router
from api.routes.live import router as live_router
from api.routes.plans import router as plans_router
from api.routes.sessions import router as sessions_router
from api.routes.stats import router as stats_router
from api.routes.templates import router as templates_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    yield


app = FastAPI(lifespan=lifespan, docs_url="/docs", redoc_url=None)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router, prefix="/api")
app.include_router(sessions_router, prefix="/api")
app.include_router(bodyweight_router, prefix="/api")
app.include_router(stats_router, prefix="/api")
app.include_router(bookings_router, prefix="/api")
app.include_router(templates_router, prefix="/api")
app.include_router(admin_router, prefix="/api")
app.include_router(exercises_router, prefix="/api")
app.include_router(live_router, prefix="/api")
app.include_router(plans_router, prefix="/api")
app.include_router(goal_router, prefix="/api")
app.include_router(clients_router, prefix="/api")

# Serve built React app if present (production / Docker)
_static_dir = os.path.join(os.path.dirname(__file__), "static")
if os.path.isdir(_static_dir):
    app.mount("/", StaticFiles(directory=_static_dir, html=True), name="static")
