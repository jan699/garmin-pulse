"""
Direct Garmin Connect sync wrapper using `garminconnect` (optional dependency).
Handles OAuth token persistence, MFA prompts, and rich daily/intraday/activity sync.
"""

from __future__ import annotations

import os
from datetime import date, timedelta
from pathlib import Path
from typing import Any

from garmin_importer import extract_raw_sport, normalize_sport, _safe_float, _safe_int

TOKEN_DIR = Path(__file__).parent / "data" / "garmin_tokens"

try:
    from garminconnect import Garmin, GarminConnectAuthenticationError  # type: ignore

    HAS_GARMINCONNECT = True
except ImportError:
    Garmin = None  # type: ignore
    GarminConnectAuthenticationError = Exception  # type: ignore
    HAS_GARMINCONNECT = False

# In-memory MFA pending state (single local user)
_PENDING_MFA: dict[str, Any] = {}


def is_library_available() -> bool:
    return HAS_GARMINCONNECT


def has_saved_session() -> bool:
    return TOKEN_DIR.exists() and any(TOKEN_DIR.iterdir())


def clear_session() -> None:
    _PENDING_MFA.clear()
    if TOKEN_DIR.exists():
        for p in TOKEN_DIR.glob("*"):
            if p.is_file():
                p.unlink()


def _get_client() -> Any:
    if not HAS_GARMINCONNECT:
        raise RuntimeError(
            "Knihovna 'garminconnect' není v tomto prostředí nainstalována. "
            "Spusť: pip install -r backend/requirements.txt"
        )
    if not has_saved_session():
        raise RuntimeError("Nejsi přihlášen k Garmin Connect. Nejprve se přihlas.")
    client = Garmin()
    client.login(str(TOKEN_DIR))
    return client


def _dump_tokens(client: Any) -> None:
    """Persist OAuth tokens for both garminconnect >= 0.3.x (client.client.dump) and 0.2.x (client.garth.dump)."""
    TOKEN_DIR.mkdir(parents=True, exist_ok=True)
    native = getattr(client, "client", None)
    if native is not None and hasattr(native, "dump"):
        native.dump(str(TOKEN_DIR))
        return
    garth = getattr(client, "garth", None)
    if garth is not None and hasattr(garth, "dump"):
        garth.dump(str(TOKEN_DIR))
        return
    raise RuntimeError("Nepodařilo se uložit Garmin tokeny (neznámá verze knihovny garminconnect).")


def login_garmin(email: str, password: str, mfa_code: str | None = None) -> dict[str, Any]:
    if not HAS_GARMINCONNECT:
        return {
            "ok": False,
            "error": "Knihovna 'garminconnect' není nainstalována. Nainstaluj ji příkazem: pip install -r backend/requirements.txt",
        }

    TOKEN_DIR.mkdir(parents=True, exist_ok=True)

    try:
        # Completing MFA flow
        if mfa_code and "client" in _PENDING_MFA and "client_state" in _PENDING_MFA:
            client = _PENDING_MFA["client"]
            client.resume_login(_PENDING_MFA["client_state"], mfa_code.strip())
            _dump_tokens(client)
            _PENDING_MFA.clear()
            profile = _safe_profile(client)
            return {"ok": True, "mfaRequired": False, "profile": profile}

        # Fresh login
        client = Garmin(email=email.strip(), password=password, is_cn=False, return_on_mfa=True)
        res = client.login()
        if isinstance(res, tuple) and len(res) == 2 and res[0] == "needs_mfa":
            _PENDING_MFA["client"] = client
            _PENDING_MFA["client_state"] = res[1]
            return {
                "ok": False,
                "mfaRequired": True,
                "message": "Garmin vyžaduje dvoufázové ověření (2FA). Zadej kód z e-mailu nebo SMS.",
            }

        _dump_tokens(client)
        profile = _safe_profile(client)
        return {"ok": True, "mfaRequired": False, "profile": profile}

    except Exception as exc:
        return {"ok": False, "mfaRequired": False, "error": f"Přihlášení selhalo: {exc}"}


def _safe_profile(client: Any) -> dict[str, Any]:
    try:
        full_name = client.get_full_name()
    except Exception:
        full_name = "Garmin Uživatel"
    return {"name": full_name}


def sync_recent_days(days: int = 14) -> dict[str, Any]:
    """Fetch recent N days of wellness, intraday curves, and activities from Garmin Connect."""
    client = _get_client()
    days = max(1, min(days, 90))
    today = date.today()
    daily_summaries: dict[str, dict[str, Any]] = {}

    for offset in range(days):
        d = today - timedelta(days=offset)
        ds = d.isoformat()
        day_obj: dict[str, Any] = {"date": ds, "source": "garmin_live"}

        # 1. User summary (steps, HR, calories, stress, Body Battery, intensity minutes)
        try:
            summary = client.get_user_summary(ds) or {}
            day_obj.update(
                {
                    "steps": _safe_int(summary.get("totalSteps"), 0) or 0,
                    "stepsGoal": _safe_int(summary.get("dailyStepGoal"), 10000) or 10000,
                    "distanceKm": round((_safe_float(summary.get("totalDistanceMeters"), 0.0) or 0.0) / 1000.0, 2),
                    "activeCalories": _safe_int(summary.get("activeKilocalories"), 0) or 0,
                    "totalCalories": _safe_int(summary.get("totalKilocalories"), 0) or 0,
                    "floors": _safe_int(summary.get("floorsAscended"), 0) or 0,
                    "intensityMinutes": (_safe_int(summary.get("moderateIntensityMinutes"), 0) or 0)
                    + 2 * (_safe_int(summary.get("vigorousIntensityMinutes"), 0) or 0),
                    "restingHr": _safe_int(summary.get("restingHeartRate")),
                    "minHr": _safe_int(summary.get("minHeartRate")),
                    "maxHr": _safe_int(summary.get("maxHeartRate")),
                    "stressAvg": _safe_int(summary.get("averageStressLevel")),
                    "stressMax": _safe_int(summary.get("maxStressLevel")),
                    "bodyBatteryHigh": _safe_int(summary.get("bodyBatteryHighestValue")),
                    "bodyBatteryLow": _safe_int(summary.get("bodyBatteryLowestValue")),
                    "bodyBatteryEnd": _safe_int(summary.get("bodyBatteryMostRecentValue")),
                    "bodyBatteryCharged": _safe_int(summary.get("bodyBatteryChargedValue")),
                    "bodyBatteryDrained": _safe_int(summary.get("bodyBatteryDrainedValue")),
                }
            )
        except Exception:
            pass

        # 2. Sleep stages & score
        try:
            slp_raw = client.get_sleep_data(ds) or {}
            dto = slp_raw.get("dailySleepDTO") or {}
            deep = _safe_int(dto.get("deepSleepSeconds"), 0) or 0
            light = _safe_int(dto.get("lightSleepSeconds"), 0) or 0
            rem = _safe_int(dto.get("remSleepSeconds"), 0) or 0
            awake = _safe_int(dto.get("awakeSleepSeconds"), 0) or 0
            if deep + light + rem > 0:
                score_obj = (dto.get("sleepScores") or {}).get("overall") or {}
                day_obj["sleep"] = {
                    "totalSec": deep + light + rem,
                    "deepSec": deep,
                    "lightSec": light,
                    "remSec": rem,
                    "awakeSec": awake,
                    "score": _safe_int(score_obj.get("value")),
                    "avgSpO2": _safe_float(dto.get("averageSpO2Value")),
                    "avgRespiration": _safe_float(dto.get("averageRespirationValue")),
                }
        except Exception:
            pass

        # 3. HRV & Training Readiness (for recent days)
        try:
            hrv_raw = client.get_hrv_data(ds) or {}
            hrv_sum = hrv_raw.get("hrvSummary") or {}
            if hrv_sum.get("lastNightAvg"):
                day_obj["hrv"] = _safe_int(hrv_sum.get("lastNightAvg"))
                day_obj["hrvStatus"] = hrv_sum.get("status")
        except Exception:
            pass

        try:
            tr_raw = client.get_training_readiness(ds)
            if isinstance(tr_raw, list) and tr_raw:
                tr_raw = tr_raw[0]
            if isinstance(tr_raw, dict) and tr_raw.get("score") is not None:
                day_obj["trainingReadiness"] = _safe_int(tr_raw.get("score"))
                day_obj["readinessLevel"] = tr_raw.get("level")
        except Exception:
            pass

        # 4. Intraday Body Battery & Stress & HR curves for last 7 days
        if offset < 7:
            try:
                bb_raw = client.get_body_battery(ds)
                if isinstance(bb_raw, list) and bb_raw:
                    vals = bb_raw[0].get("bodyBatteryValuesArray") or []
                    step = max(1, len(vals) // 48)
                    day_obj["bodyBatteryCurve"] = [
                        {"ts": pt[0], "val": pt[1]} for pt in vals[::step] if len(pt) >= 2 and pt[1] is not None
                    ]
            except Exception:
                pass

            try:
                st_raw = client.get_stress_data(ds) or {}
                vals = st_raw.get("stressValuesArray") or []
                step = max(1, len(vals) // 48)
                day_obj["stressCurve"] = [
                    {"ts": pt[0], "val": pt[1]} for pt in vals[::step] if len(pt) >= 2 and pt[1] is not None and pt[1] >= 0
                ]
            except Exception:
                pass

            try:
                hr_raw = client.get_heart_rates(ds) or {}
                vals = hr_raw.get("heartRateValues") or []
                step = max(1, len(vals) // 48)
                day_obj["hrCurve"] = [
                    {"ts": pt[0], "val": pt[1]} for pt in vals[::step] if len(pt) >= 2 and pt[1] is not None
                ]
            except Exception:
                pass

        daily_summaries[ds] = day_obj

    # 5. Activities
    activities: list[dict[str, Any]] = []
    try:
        raw_acts = client.get_activities(0, min(100, days * 3)) or []
        for item in raw_acts:
            start_local = str(item.get("startTimeLocal") or "")
            date_str = start_local[:10] if len(start_local) >= 10 else None
            if not date_str:
                continue
            dist_m = _safe_float(item.get("distance"), 0.0) or 0.0
            dur_s = _safe_float(item.get("duration"), 0.0) or 0.0
            activities.append(
                {
                    "id": str(item.get("activityId")),
                    "name": item.get("activityName") or "Aktivita",
                    "sport": normalize_sport(item.get("activityType")),
                    "rawSport": extract_raw_sport(item.get("activityType")),
                    "date": date_str,
                    "startTime": start_local.replace(" ", "T"),
                    "distanceKm": round(dist_m / 1000.0, 2),
                    "durationSec": int(round(dur_s)),
                    "elevationGainM": _safe_int(item.get("elevationGain"), 0) or 0,
                    "avgHr": _safe_int(item.get("averageHR")),
                    "maxHr": _safe_int(item.get("maxHR")),
                    "calories": _safe_int(item.get("calories"), 0) or 0,
                    "avgPowerW": _safe_int(item.get("avgPower")),
                    "avgCadence": _safe_int(
                        item.get("averageRunningCadenceInStepsPerMinute") or item.get("averageBikingCadenceInRevPerMinute")
                    ),
                    "avgSpeedKmh": round((dist_m / dur_s) * 3.6, 2) if dur_s > 0 else None,
                    "aerobicTE": _safe_float(item.get("aerobicTrainingEffect")),
                    "anaerobicTE": _safe_float(item.get("anaerobicTrainingEffect")),
                    "trainingLoad": _safe_int(item.get("activityTrainingLoad")),
                    "location": item.get("locationName") or "",
                    "source": "garmin_live",
                    "laps": [],
                    "hrZones": [],
                    "track": [],
                }
            )
    except Exception:
        pass

    profile = _safe_profile(client)
    return {
        "dailySummaries": daily_summaries,
        "activities": activities,
        "profile": profile,
        "stats": {"dailyCount": len(daily_summaries), "activityCount": len(activities)},
    }
