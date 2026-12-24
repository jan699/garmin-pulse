"""
Garmin Pulse – Local FastAPI server for personal fitness & wellness telemetry.
Serves the Garmin-style frontend and exposes APIs for:
- Direct Garmin Connect sync (via garminconnect)
- Garmin GDPR Export ZIP / JSON / FIT import (zero extra dependencies)
- Local JSON store merging history + live data
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

BACKEND_DIR = Path(__file__).resolve().parent
FRONTEND_DIR = BACKEND_DIR.parent / "frontend"
DATA_DIR = BACKEND_DIR / "data"
STORE_PATH = DATA_DIR / "store.json"

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from garmin_importer import import_uploaded_file  # noqa: E402
import garmin_sync  # noqa: E402

DATA_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="Garmin Pulse API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def _load_store() -> dict[str, Any]:
    if not STORE_PATH.exists():
        return {
            "mode": "demo",
            "profile": {"name": "Jan Novák", "vo2Max": 54, "restingHrBaseline": 49, "hrvBaseline": [54, 72]},
            "dailySummaries": {},
            "activities": [],
            "meta": {
                "sources": [],
                "lastSyncAt": None,
                "lastImportAt": None,
            },
        }
    try:
        return json.loads(STORE_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {
            "mode": "demo",
            "profile": {"name": "Garmin Uživatel"},
            "dailySummaries": {},
            "activities": [],
            "meta": {"sources": [], "lastSyncAt": None, "lastImportAt": None},
        }


def _save_store(store: dict[str, Any]) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    STORE_PATH.write_text(json.dumps(store, ensure_ascii=False, indent=2), encoding="utf-8")


def _merge_into_store(
    store: dict[str, Any],
    daily_summaries: dict[str, dict[str, Any]],
    activities: list[dict[str, Any]],
    source_tag: str,
    profile: dict[str, Any] | None = None,
) -> dict[str, Any]:
    # Switch out of demo mode once real data arrives
    store["mode"] = "real"
    if profile and profile.get("name"):
        store.setdefault("profile", {})["name"] = profile["name"]

    existing_days: dict[str, dict[str, Any]] = store.setdefault("dailySummaries", {})
    for d, incoming in daily_summaries.items():
        if d in existing_days:
            merged = dict(existing_days[d])
            for k, v in incoming.items():
                if v is not None and (v != 0 or k not in merged):
                    merged[k] = v
            existing_days[d] = merged
        else:
            existing_days[d] = incoming

    existing_acts: dict[str, dict[str, Any]] = {
        str(a.get("id")): a for a in store.get("activities", []) if a.get("id")
    }
    for act in activities:
        aid = str(act.get("id"))
        if aid in existing_acts:
            # Prefer richer entry (e.g. keep track/laps if already present)
            prev = existing_acts[aid]
            merged_act = dict(prev)
            for k, v in act.items():
                if v not in (None, "", [], 0):
                    merged_act[k] = v
            existing_acts[aid] = merged_act
        else:
            existing_acts[aid] = act

    store["activities"] = sorted(
        existing_acts.values(),
        key=lambda a: (a.get("startTime") or a.get("date") or ""),
        reverse=True,
    )

    meta = store.setdefault("meta", {"sources": [], "lastSyncAt": None, "lastImportAt": None})
    sources = set(meta.get("sources") or [])
    sources.add(source_tag)
    meta["sources"] = sorted(sources)
    now_iso = datetime.now(timezone.utc).isoformat()
    if source_tag == "garmin_live":
        meta["lastSyncAt"] = now_iso
    else:
        meta["lastImportAt"] = now_iso

    _save_store(store)
    return store


class LoginRequest(BaseModel):
    email: str = ""
    password: str = ""
    mfaCode: str | None = None


class SyncRequest(BaseModel):
    days: int = 14


@app.get("/api/status")
def api_status() -> dict[str, Any]:
    store = _load_store()
    return {
        "ok": True,
        "mode": store.get("mode", "demo"),
        "garminconnectInstalled": garmin_sync.is_library_available(),
        "garminSessionActive": garmin_sync.has_saved_session(),
        "dailyCount": len(store.get("dailySummaries") or {}),
        "activityCount": len(store.get("activities") or []),
        "meta": store.get("meta") or {},
        "profile": store.get("profile") or {},
    }


@app.get("/api/data")
def api_data() -> dict[str, Any]:
    store = _load_store()
    return {
        "mode": store.get("mode", "demo"),
        "profile": store.get("profile") or {},
        "dailySummaries": store.get("dailySummaries") or {},
        "activities": store.get("activities") or [],
        "meta": store.get("meta") or {},
    }


@app.post("/api/garmin/login")
def api_garmin_login(req: LoginRequest) -> dict[str, Any]:
    return garmin_sync.login_garmin(req.email, req.password, req.mfaCode)


@app.post("/api/garmin/logout")
def api_garmin_logout() -> dict[str, Any]:
    garmin_sync.clear_session()
    return {"ok": True}


@app.post("/api/garmin/sync")
def api_garmin_sync(req: SyncRequest) -> dict[str, Any]:
    try:
        synced = garmin_sync.sync_recent_days(days=req.days)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    store = _load_store()
    _merge_into_store(
        store,
        synced["dailySummaries"],
        synced["activities"],
        source_tag="garmin_live",
        profile=synced.get("profile"),
    )
    return {"ok": True, "stats": synced["stats"]}


@app.post("/api/import")
async def api_import(files: list[UploadFile] = File(...)) -> dict[str, Any]:
    if not files:
        raise HTTPException(status_code=400, detail="Nebyl nahrán žádný soubor.")

    total_daily: dict[str, dict[str, Any]] = {}
    total_acts: list[dict[str, Any]] = []
    parsed_files = 0
    sleep_count = 0

    for up in files:
        content = await up.read()
        fname = up.filename or "upload.zip"
        try:
            res = import_uploaded_file(fname, content)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Chyba při čtení {fname}: {exc}") from exc

        total_daily.update(res["dailySummaries"])
        total_acts.extend(res["activities"])
        parsed_files += res["stats"]["parsedFiles"]
        sleep_count += res["stats"]["sleepCount"]

    if not total_daily and not total_acts:
        return JSONResponse(
            status_code=400,
            content={
                "ok": False,
                "detail": "V nahraných souborech se nepodařilo najít žádná rozpoznaná Garmin data (ZIP, JSON nebo FIT).",
            },
        )

    store = _load_store()
    _merge_into_store(store, total_daily, total_acts, source_tag="garmin_export")
    return {
        "ok": True,
        "stats": {
            "parsedFiles": parsed_files,
            "dailyCount": len(total_daily),
            "sleepCount": sleep_count,
            "activityCount": len(total_acts),
        },
    }


@app.post("/api/data/reset-demo")
def api_reset_demo() -> dict[str, Any]:
    if STORE_PATH.exists():
        STORE_PATH.unlink()
    return {"ok": True}


# Serve static frontend
if FRONTEND_DIR.exists():
    app.mount("/css", StaticFiles(directory=str(FRONTEND_DIR / "css")), name="css")
    app.mount("/js", StaticFiles(directory=str(FRONTEND_DIR / "js")), name="js")


@app.get("/")
def serve_index() -> FileResponse:
    return FileResponse(str(FRONTEND_DIR / "index.html"))


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("server:app", host="127.0.0.1", port=8787, reload=False)
