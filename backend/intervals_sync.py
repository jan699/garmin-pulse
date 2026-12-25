"""
Intervals.icu REST API integration (zero external dependencies, pure urllib).
Connects with user's local Athlete ID & API Key (stored exclusively in backend/data/intervals_config.json)
and syncs multi-year wellness (CTL/ATL, HRV, RHR, sleep), activities, and planned workouts/races.
"""

from __future__ import annotations

import base64
import json
import urllib.error
import urllib.request
from datetime import date, timedelta
from pathlib import Path
from typing import Any

from garmin_importer import normalize_sport, _safe_float, _safe_int

CONFIG_PATH = Path(__file__).parent / "data" / "intervals_config.json"
API_BASE = "https://intervals.icu/api/v1"


def _load_config() -> dict[str, Any] | None:
    if not CONFIG_PATH.exists():
        return None
    try:
        data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        if data.get("athleteId") and data.get("apiKey"):
            return data
    except Exception:
        pass
    return None


def has_saved_config() -> bool:
    return _load_config() is not None


def get_config_summary() -> dict[str, Any]:
    cfg = _load_config()
    if not cfg:
        return {"connected": False}
    return {
        "connected": True,
        "athleteId": cfg.get("athleteId"),
        "athleteName": cfg.get("athleteName") or cfg.get("athleteId"),
    }


def clear_config() -> None:
    if CONFIG_PATH.exists():
        CONFIG_PATH.unlink()


def _api_get(path: str, api_key: str) -> Any:
    url = f"{API_BASE}{path}"
    token = base64.b64encode(f"API_KEY:{api_key}".encode("utf-8")).decode("ascii")
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Basic {token}",
            "Accept": "application/json",
            "User-Agent": "GarminPulse/2.0",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403):
            raise RuntimeError("Neplatný Intervals.icu API klíč nebo Athlete ID (HTTP 401/403).") from exc
        raise RuntimeError(f"Chyba Intervals.icu API (HTTP {exc.code}).") from exc
    except Exception as exc:
        raise RuntimeError(f"Nepodařilo se spojit s Intervals.icu: {exc}") from exc


def connect_intervals(athlete_id: str, api_key: str) -> dict[str, Any]:
    aid = athlete_id.strip() or "0"
    key = api_key.strip()
    if not key:
        return {"ok": False, "error": "Zadej prosím Intervals.icu API klíč."}

    try:
        profile = _api_get(f"/athlete/{aid}", key) or {}
        resolved_id = str(profile.get("id") or aid)
        athlete_name = str(profile.get("name") or profile.get("firstname") or resolved_id)
        CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
        CONFIG_PATH.write_text(
            json.dumps(
                {
                    "athleteId": resolved_id,
                    "apiKey": key,
                    "athleteName": athlete_name,
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
        return {
            "ok": True,
            "athleteId": resolved_id,
            "athleteName": athlete_name,
        }
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def sync_intervals(days: int = 180) -> dict[str, Any]:
    cfg = _load_config()
    if not cfg:
        raise RuntimeError("Intervals.icu není připojeno. Nejprve zadej Athlete ID a API klíč.")

    aid = cfg["athleteId"]
    key = cfg["apiKey"]
    days = max(7, min(days, 730))

    today = date.today()
    oldest = (today - timedelta(days=days)).isoformat()
    newest = today.isoformat()
    future = (today + timedelta(days=180)).isoformat()

    # 1. Wellness (real CTL, ATL, HRV, RHR, Sleep, Readiness)
    daily_summaries: dict[str, dict[str, Any]] = {}
    wellness_raw = _api_get(f"/athlete/{aid}/wellness?oldest={oldest}&newest={newest}", key) or []
    if isinstance(wellness_raw, list):
        for w in wellness_raw:
            if not isinstance(w, dict) or not w.get("id"):
                continue
            ds = str(w["id"])[:10]
            day: dict[str, Any] = {"date": ds, "source": "intervals_icu"}
            if w.get("ctl") is not None:
                day["intervalsCtl"] = round(float(w["ctl"]), 1)
            if w.get("atl") is not None:
                day["intervalsAtl"] = round(float(w["atl"]), 1)
            if w.get("restingHR") is not None:
                day["restingHr"] = _safe_int(w.get("restingHR"))
            if w.get("hrv") is not None:
                day["hrv"] = _safe_int(w.get("hrv"))
            if w.get("steps") is not None:
                day["steps"] = _safe_int(w.get("steps"), 0)
            if w.get("readiness") is not None:
                day["trainingReadiness"] = _safe_int(w.get("readiness"))
            if w.get("vo2max") is not None:
                day["vo2Max"] = _safe_float(w.get("vo2max"))
            sleep_secs = _safe_int(w.get("sleepSecs"), 0) or 0
            if sleep_secs > 0:
                day["sleep"] = {
                    "totalSec": sleep_secs,
                    "deepSec": int(sleep_secs * 0.2),
                    "lightSec": int(sleep_secs * 0.56),
                    "remSec": int(sleep_secs * 0.24),
                    "awakeSec": 0,
                    "score": _safe_int(w.get("sleepScore")),
                }
            daily_summaries[ds] = day

    # 2. Activities
    activities: list[dict[str, Any]] = []
    acts_raw = _api_get(f"/athlete/{aid}/activities?oldest={oldest}&newest={newest}", key) or []
    if isinstance(acts_raw, list):
        for a in acts_raw:
            if not isinstance(a, dict) or not a.get("start_date_local"):
                continue
            start_local = str(a["start_date_local"])
            ds = start_local[:10]
            dist_m = _safe_float(a.get("distance"), 0.0) or 0.0
            dur_s = _safe_float(a.get("moving_time") or a.get("elapsed_time"), 0.0) or 0.0
            raw_type = str(a.get("type") or "Other")
            activities.append(
                {
                    "id": f"icu-{a.get('id')}",
                    "name": str(a.get("name") or raw_type),
                    "sport": normalize_sport(raw_type),
                    "rawSport": raw_type,
                    "date": ds,
                    "startTime": start_local,
                    "distanceKm": round(dist_m / 1000.0, 2),
                    "durationSec": int(round(dur_s)),
                    "elevationGainM": _safe_int(a.get("total_elevation_gain"), 0) or 0,
                    "avgHr": _safe_int(a.get("average_heartrate")),
                    "maxHr": _safe_int(a.get("max_heartrate")),
                    "calories": _safe_int(a.get("calories"), 0) or 0,
                    "avgPowerW": _safe_int(a.get("icu_average_watts") or a.get("average_watts")),
                    "avgCadence": _safe_int(a.get("average_cadence")),
                    "avgSpeedKmh": round((dist_m / dur_s) * 3.6, 2) if dur_s > 0 else None,
                    "trainingLoad": _safe_int(a.get("icu_training_load")),
                    "location": "",
                    "source": "intervals_icu",
                    "laps": [],
                    "hrZones": [],
                    "track": [],
                }
            )

    # 3. Upcoming Planned Workouts & Races
    planned_sessions: list[dict[str, Any]] = []
    imported_races: list[dict[str, Any]] = []
    try:
        events_raw = _api_get(f"/athlete/{aid}/events?oldest={newest}&newest={future}", key) or []
        if isinstance(events_raw, list):
            for ev in events_raw:
                if not isinstance(ev, dict) or not ev.get("start_date_local"):
                    continue
                cat = str(ev.get("category") or "").upper()
                ds = str(ev["start_date_local"])[:10]
                title = str(ev.get("name") or "Trénink")
                sport = normalize_sport(ev.get("type") or "other")
                dur_min = max(15, int(round((_safe_float(ev.get("moving_time"), 2700) or 2700) / 60)))
                if cat in ("RACE_A", "RACE_B", "RACE_C"):
                    imported_races.append(
                        {
                            "id": f"icu-race-{ev.get('id')}",
                            "name": title,
                            "sport": sport,
                            "season": ds[:4],
                            "date": ds,
                            "targetTime": "Cíl závodu",
                            "targetPace": "",
                            "pb": "—",
                            "priority": cat.replace("RACE_", ""),
                            "targetCtl": 60,
                        }
                    )
                elif cat == "WORKOUT":
                    planned_sessions.append(
                        {
                            "id": f"icu-ev-{ev.get('id')}",
                            "date": ds,
                            "title": title,
                            "sport": sport,
                            "durationMin": dur_min,
                            "targetZone": "Z2–Z3",
                            "notes": str(ev.get("description") or "")[:200],
                            "source": "intervals_icu",
                        }
                    )
    except Exception:
        pass

    return {
        "dailySummaries": daily_summaries,
        "activities": activities,
        "plannedSessions": planned_sessions,
        "races": imported_races,
        "stats": {
            "dailyCount": len(daily_summaries),
            "activityCount": len(activities),
            "plannedCount": len(planned_sessions),
            "raceCount": len(imported_races),
        },
    }
