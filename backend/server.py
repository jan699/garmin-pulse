"""
Garmin Pulse – Local FastAPI server for personal fitness & wellness telemetry.
Serves the Liquid Glass frontend and exposes APIs for:
- Direct Garmin Connect sync (via garminconnect) + on-demand GPS/HR/laps/strength sets
- Intervals.icu REST API sync (wellness CTL/ATL, activities, planned workouts/races)
- Garmin GDPR Export ZIP / JSON / FIT import (zero extra dependencies)
- Editable training plan, multi-race preferences, strength logs, and .ics calendar export
"""

from __future__ import annotations

import json
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, HTTPException, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

BACKEND_DIR = Path(__file__).resolve().parent
FRONTEND_DIR = BACKEND_DIR.parent / "frontend"
DATA_DIR = BACKEND_DIR / "data"
STORE_PATH = DATA_DIR / "store.json"
MAPY_CONFIG_PATH = DATA_DIR / "mapy_config.json"
ALLOWED_MAPY_SETS = {"outdoor", "basic", "winter", "aerial"}

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from garmin_importer import import_uploaded_file  # noqa: E402
import garmin_sync  # noqa: E402
import intervals_sync  # noqa: E402

DATA_DIR.mkdir(parents=True, exist_ok=True)

ALLOWED_ORIGINS = {
    "http://127.0.0.1:8787",
    "http://localhost:8787",
}

app = FastAPI(title="Garmin Pulse API", version="2.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(ALLOWED_ORIGINS),
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)


@app.middleware("http")
async def _security_and_cache_middleware(request, call_next):
    origin = request.headers.get("origin")
    if origin and origin not in ALLOWED_ORIGINS:
        return JSONResponse(
            status_code=403,
            content={"detail": "Cross-origin requests are not allowed."},
        )
    response = await call_next(request)
    if request.url.path.startswith(("/js/", "/css/")) or request.url.path == "/":
        response.headers["Cache-Control"] = "no-cache"
    return response


def _default_store() -> dict[str, Any]:
    return {
        "mode": "demo",
        "profile": {"name": "Jan Novák", "vo2Max": 54, "restingHrBaseline": 49, "hrvBaseline": [54, 72]},
        "dailySummaries": {},
        "activities": [],
        "devices": [],
        "trainingStatus": {},
        "plannedSessions": [],
        "strengthLog": [],
        "preferences": {},
        "meta": {
            "sources": [],
            "lastSyncAt": None,
            "lastImportAt": None,
            "lastIntervalsSyncAt": None,
        },
    }


def _load_store() -> dict[str, Any]:
    if not STORE_PATH.exists():
        return _default_store()
    try:
        data = json.loads(STORE_PATH.read_text(encoding="utf-8"))
        base = _default_store()
        base.update(data)
        return base
    except Exception:
        return _default_store()


def _save_store(store: dict[str, Any]) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    STORE_PATH.write_text(json.dumps(store, ensure_ascii=False, indent=2), encoding="utf-8")


def _find_matching_activity_id(existing_acts: dict[str, dict[str, Any]], incoming: dict[str, Any]) -> str | None:
    aid = str(incoming.get("id") or "")
    if aid and aid in existing_acts:
        return aid
    # Cross-source dedup (e.g. Intervals.icu vs Garmin Connect on same date + similar duration + same sport)
    inc_date = incoming.get("date")
    inc_dur = int(incoming.get("durationSec") or 0)
    inc_sport = incoming.get("sport")
    if not inc_date or inc_dur <= 0:
        return None
    for eid, ex in existing_acts.items():
        if ex.get("date") == inc_date and ex.get("sport") == inc_sport:
            ex_dur = int(ex.get("durationSec") or 0)
            if abs(ex_dur - inc_dur) <= 180:
                return eid
    return None


def _merge_into_store(
    store: dict[str, Any],
    daily_summaries: dict[str, dict[str, Any]],
    activities: list[dict[str, Any]],
    source_tag: str,
    profile: dict[str, Any] | None = None,
    devices: list[dict[str, Any]] | None = None,
    training_status: dict[str, Any] | None = None,
    planned_sessions: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    store["mode"] = "real"
    if profile:
        p = store.setdefault("profile", {})
        if profile.get("name"):
            p["name"] = profile["name"]
        if profile.get("vo2Max"):
            p["vo2Max"] = profile["vo2Max"]

    if devices:
        store["devices"] = devices
    if training_status:
        store["trainingStatus"] = training_status

    existing_days: dict[str, dict[str, Any]] = store.setdefault("dailySummaries", {})
    for d, incoming in daily_summaries.items():
        if d in existing_days:
            merged = dict(existing_days[d])
            for k, v in incoming.items():
                if v is not None and (v != 0 or k not in merged):
                    # Preserve rich Garmin sleep stages when Intervals only sends totalSec
                    if k == "sleep" and isinstance(merged.get("sleep"), dict) and source_tag == "intervals_icu":
                        continue
                    merged[k] = v
            existing_days[d] = merged
        else:
            existing_days[d] = incoming

    existing_acts: dict[str, dict[str, Any]] = {
        str(a.get("id")): a for a in store.get("activities", []) if a.get("id")
    }
    for act in activities:
        match_id = _find_matching_activity_id(existing_acts, act)
        if match_id:
            prev = existing_acts[match_id]
            merged_act = dict(prev)
            for k, v in act.items():
                if k == "id" or k == "source":
                    continue
                if v not in (None, "", [], 0):
                    # Never overwrite already-loaded rich Garmin tracks/sets with empty values
                    if k in ("track", "laps", "hrZones", "exerciseSets") and merged_act.get(k):
                        continue
                    merged_act[k] = v
            existing_acts[match_id] = merged_act
        else:
            existing_acts[str(act.get("id"))] = act

    store["activities"] = sorted(
        existing_acts.values(),
        key=lambda a: (a.get("startTime") or a.get("date") or ""),
        reverse=True,
    )

    if planned_sessions:
        existing_planned = {str(p.get("id")): p for p in store.get("plannedSessions") or [] if p.get("id")}
        for ps in planned_sessions:
            existing_planned[str(ps["id"])] = ps
        store["plannedSessions"] = sorted(existing_planned.values(), key=lambda x: x.get("date") or "")

    meta = store.setdefault(
        "meta", {"sources": [], "lastSyncAt": None, "lastImportAt": None, "lastIntervalsSyncAt": None}
    )
    sources = set(meta.get("sources") or [])
    sources.add(source_tag)
    meta["sources"] = sorted(sources)
    now_iso = datetime.now(timezone.utc).isoformat()
    if source_tag == "garmin_live":
        meta["lastSyncAt"] = now_iso
    elif source_tag == "intervals_icu":
        meta["lastIntervalsSyncAt"] = now_iso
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


class IntervalsConnectRequest(BaseModel):
    athleteId: str = "0"
    apiKey: str = ""


class PreferencesRequest(BaseModel):
    preferences: dict[str, Any]


class PlannedSessionsRequest(BaseModel):
    plannedSessions: list[dict[str, Any]]


class StrengthLogRequest(BaseModel):
    strengthLog: list[dict[str, Any]]


class MapyKeyRequest(BaseModel):
    apiKey: str = ""


class SyncTracksRequest(BaseModel):
    limit: int = 25


def _load_mapy_key() -> str:
    if not MAPY_CONFIG_PATH.exists():
        return ""
    try:
        return str(json.loads(MAPY_CONFIG_PATH.read_text(encoding="utf-8")).get("apiKey") or "").strip()
    except Exception:
        return ""


@app.get("/api/status")
def api_status() -> dict[str, Any]:
    store = _load_store()
    return {
        "ok": True,
        "mode": store.get("mode", "demo"),
        "garminconnectInstalled": garmin_sync.is_library_available(),
        "garminSessionActive": garmin_sync.has_saved_session(),
        "intervals": intervals_sync.get_config_summary(),
        "mapyConfigured": bool(_load_mapy_key()),
        "dailyCount": len(store.get("dailySummaries") or {}),
        "activityCount": len(store.get("activities") or {}),
        "deviceCount": len(store.get("devices") or []),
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
        "devices": store.get("devices") or [],
        "trainingStatus": store.get("trainingStatus") or {},
        "plannedSessions": store.get("plannedSessions") or [],
        "strengthLog": store.get("strengthLog") or [],
        "meta": store.get("meta") or {},
        "preferences": store.get("preferences") or {},
    }


@app.post("/api/preferences")
def api_save_preferences(req: PreferencesRequest) -> dict[str, Any]:
    store = _load_store()
    prefs = store.setdefault("preferences", {})
    prefs.update(req.preferences or {})
    _save_store(store)
    return {"ok": True, "preferences": prefs}


@app.post("/api/planned-sessions")
def api_save_planned_sessions(req: PlannedSessionsRequest) -> dict[str, Any]:
    store = _load_store()
    store["plannedSessions"] = sorted(req.plannedSessions or [], key=lambda x: x.get("date") or "")
    _save_store(store)
    return {"ok": True, "plannedSessions": store["plannedSessions"]}


@app.post("/api/strength-log")
def api_save_strength_log(req: StrengthLogRequest) -> dict[str, Any]:
    store = _load_store()
    store["strengthLog"] = req.strengthLog or []
    _save_store(store)
    return {"ok": True, "strengthLog": store["strengthLog"]}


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
        devices=synced.get("devices"),
        training_status=synced.get("trainingStatus"),
    )
    return {"ok": True, "stats": synced["stats"]}


@app.get("/api/garmin/activity/{activity_id}/details")
def api_garmin_activity_details(activity_id: str) -> dict[str, Any]:
    """On-demand lazy fetch & local cache of GPS track, HR zones, splits/laps, and exercise sets."""
    store = _load_store()
    acts = store.get("activities") or []
    target = next((a for a in acts if str(a.get("id")) == str(activity_id)), None)

    if target and (target.get("detailsLoaded") or target.get("track") or target.get("laps")):
        return {"ok": True, "cached": True, "activity": target}

    if not garmin_sync.has_saved_session() or str(activity_id).startswith(("demo-", "icu-")):
        return {"ok": True, "cached": True, "activity": target}

    try:
        details = garmin_sync.fetch_activity_details(str(activity_id))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if target:
        for k in ("track", "hrZones", "laps", "exerciseSets"):
            if details.get(k):
                target[k] = details[k]
        target["detailsLoaded"] = True
        _save_store(store)
        return {"ok": True, "cached": False, "activity": target}

    return {"ok": True, "cached": False, "activity": details}


@app.post("/api/garmin/sync-tracks")
def api_garmin_sync_tracks(req: SyncTracksRequest) -> dict[str, Any]:
    """Batch-fetch & cache GPS tracks for outdoor Garmin activities that lack track points."""
    if not garmin_sync.has_saved_session():
        raise HTTPException(status_code=400, detail="Nejprve se přihlas k Garmin Connect.")

    store = _load_store()
    acts = store.get("activities") or []
    outdoor_sports = {"running", "cycling", "skiing", "paddling", "hiking", "walking", "climbing", "other"}
    candidates = [
        a
        for a in acts
        if a.get("source") == "garmin_live"
        and not a.get("track")
        and not a.get("detailsLoaded")
        and ((a.get("distanceKm") or 0) > 0.2 or a.get("sport") in outdoor_sports)
    ][: max(1, min(req.limit, 40))]

    fetched = 0
    with_gps = 0
    for act in candidates:
        try:
            det = garmin_sync.fetch_activity_details(str(act["id"]))
            for k in ("track", "hrZones", "laps", "exerciseSets"):
                if det.get(k):
                    act[k] = det[k]
            act["detailsLoaded"] = True
            fetched += 1
            if any(isinstance(p.get("lat"), (int, float)) for p in (act.get("track") or [])):
                with_gps += 1
        except Exception:
            continue

    if fetched > 0:
        _save_store(store)
    return {"ok": True, "fetched": fetched, "withGps": with_gps}


@app.post("/api/mapy/config")
def api_save_mapy_key(req: MapyKeyRequest) -> dict[str, Any]:
    key = req.apiKey.strip()
    if not key:
        if MAPY_CONFIG_PATH.exists():
            MAPY_CONFIG_PATH.unlink()
        return {"ok": True, "mapyConfigured": False}
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    MAPY_CONFIG_PATH.write_text(json.dumps({"apiKey": key}, indent=2), encoding="utf-8")
    return {"ok": True, "mapyConfigured": True}


@app.get("/api/mapy-tile/{mapset}/{z}/{x}/{y}")
def api_mapy_tile(mapset: str, z: int, x: int, y: int) -> Response:
    """Local proxy for Mapy.com REST map tiles so the user's API key never reaches the browser."""
    if mapset not in ALLOWED_MAPY_SETS or not (0 <= z <= 19):
        raise HTTPException(status_code=400, detail="Neplatný mapset nebo zoom.")
    api_key = _load_mapy_key()
    if not api_key:
        raise HTTPException(status_code=404, detail="Mapy.com API klíč není nastaven.")
    url = f"https://api.mapy.com/v1/maptiles/{mapset}/256/{z}/{x}/{y}?apikey={api_key}"
    req = urllib.request.Request(url, headers={"User-Agent": "GarminPulse/2.0"})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            tile_bytes = resp.read()
            ctype = resp.headers.get("Content-Type", "image/png")
            return Response(
                content=tile_bytes,
                media_type=ctype,
                headers={"Cache-Control": "public, max-age=86400"},
            )
    except urllib.error.HTTPError as exc:
        raise HTTPException(status_code=exc.code, detail=f"Mapy.com tile error ({exc.code})") from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/intervals/connect")
def api_intervals_connect(req: IntervalsConnectRequest) -> dict[str, Any]:
    return intervals_sync.connect_intervals(req.athleteId, req.apiKey)


@app.post("/api/intervals/logout")
def api_intervals_logout() -> dict[str, Any]:
    intervals_sync.clear_config()
    return {"ok": True}


@app.post("/api/intervals/sync")
def api_intervals_sync(req: SyncRequest) -> dict[str, Any]:
    try:
        synced = intervals_sync.sync_intervals(days=req.days)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    store = _load_store()
    _merge_into_store(
        store,
        synced["dailySummaries"],
        synced["activities"],
        source_tag="intervals_icu",
        planned_sessions=synced.get("plannedSessions"),
    )
    if synced.get("races"):
        prefs = store.setdefault("preferences", {})
        existing_races = prefs.get("races") or []
        known_ids = {r.get("id") for r in existing_races}
        for r in synced["races"]:
            if r.get("id") not in known_ids:
                existing_races.append(r)
        prefs["races"] = existing_races
        _save_store(store)

    return {"ok": True, "stats": synced["stats"]}


@app.get("/api/calendar.ics")
def api_calendar_ics() -> Response:
    """Exports planned workouts and upcoming races as RFC 5545 iCalendar (.ics) file."""
    store = _load_store()
    planned = store.get("plannedSessions") or []
    races = (store.get("preferences") or {}).get("races") or []
    now_stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")

    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Garmin Pulse//Training OS//CS",
        "CALSCALE:GREGORIAN",
        "X-WR-CALNAME:Garmin Pulse – Tréninkový plán",
    ]

    def _ics_escape(text: str) -> str:
        return str(text or "").replace("\\", "\\\\").replace(",", "\\,").replace(";", "\\;").replace("\n", "\\n")

    for ps in planned:
        ds = str(ps.get("date") or "").replace("-", "")
        if len(ds) != 8:
            continue
        lines.extend(
            [
                "BEGIN:VEVENT",
                f"UID:{ps.get('id', ds)}@garmin-pulse.local",
                f"DTSTAMP:{now_stamp}",
                f"DTSTART;VALUE=DATE:{ds}",
                f"SUMMARY:{_ics_escape(ps.get('title') or 'Trénink')}",
                f"DESCRIPTION:{_ics_escape((ps.get('durationMin') and str(ps.get('durationMin')) + ' min · ' or '') + (ps.get('targetZone') or '') + ' ' + (ps.get('notes') or ''))}",
                "END:VEVENT",
            ]
        )

    for rc in races:
        ds = str(rc.get("date") or "").replace("-", "")
        if len(ds) != 8:
            continue
        lines.extend(
            [
                "BEGIN:VEVENT",
                f"UID:race-{rc.get('id', ds)}@garmin-pulse.local",
                f"DTSTAMP:{now_stamp}",
                f"DTSTART;VALUE=DATE:{ds}",
                f"SUMMARY:🏁 {_ics_escape(rc.get('name') or 'Závod')} ({_ics_escape(rc.get('targetTime') or '')})",
                f"DESCRIPTION:{_ics_escape('Cíl: ' + str(rc.get('targetTime') or '') + ' · Tempo: ' + str(rc.get('targetPace') or ''))}",
                "END:VEVENT",
            ]
        )

    lines.append("END:VCALENDAR")
    ics_body = "\r\n".join(lines) + "\r\n"
    return Response(
        content=ics_body,
        media_type="text/calendar; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="garmin-pulse-plan.ics"'},
    )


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
