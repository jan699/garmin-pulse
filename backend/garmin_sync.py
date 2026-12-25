"""
Direct Garmin Connect sync wrapper using `garminconnect` (optional dependency).
Handles OAuth token persistence, MFA prompts, rich daily/intraday/activity sync,
connected devices, training status, and on-demand activity details (GPS, HR zones,
splits/laps, and strength exercise sets).
"""

from __future__ import annotations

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

HR_ZONE_COLORS = ["#64748B", "#38BDF8", "#34D399", "#F59E0B", "#F43F5E"]
HR_ZONE_NAMES = ["Z1 Regenerace", "Z2 Vytrvalost", "Z3 Aerobní", "Z4 Prahová", "Z5 Maximum"]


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


def _fetch_devices(client: Any) -> list[dict[str, Any]]:
    devices: list[dict[str, Any]] = []
    try:
        raw = client.get_devices() or []
        if not isinstance(raw, list):
            return devices
        for d in raw:
            if not isinstance(d, dict):
                continue
            name = d.get("productDisplayName") or d.get("displayName") or d.get("deviceTypeName")
            if not name:
                continue
            devices.append(
                {
                    "name": str(name),
                    "partNumber": str(d.get("partNumber") or ""),
                    "softwareVersion": str(d.get("currentFirmwareVersion") or ""),
                    "deviceId": str(d.get("deviceId") or ""),
                    "status": str(d.get("deviceStatus") or "ACTIVE"),
                }
            )
    except Exception:
        pass
    return devices


def _fetch_training_status(client: Any, ds: str) -> dict[str, Any]:
    out: dict[str, Any] = {}
    try:
        raw = client.get_training_status(ds) or {}
        if not isinstance(raw, dict):
            return out
        vo2_map = raw.get("mostRecentVO2Max") or {}
        generic_vo2 = vo2_map.get("generic") or {}
        if generic_vo2.get("vo2MaxPreciseValue") or generic_vo2.get("vo2MaxValue"):
            out["vo2Max"] = _safe_float(generic_vo2.get("vo2MaxPreciseValue") or generic_vo2.get("vo2MaxValue"))

        ts_map = (raw.get("mostRecentTrainingStatus") or {}).get("latestTrainingStatusData") or {}
        if isinstance(ts_map, dict) and ts_map:
            first_dev = next(iter(ts_map.values()))
            if isinstance(first_dev, dict):
                acute = first_dev.get("acuteTrainingLoadDTO") or {}
                out["acuteLoad"] = _safe_float(acute.get("dailyTrainingLoadAcute"))
                out["chronicLoad"] = _safe_float(acute.get("dailyTrainingLoadChronic"))
                out["acwr"] = _safe_float(acute.get("dailyAcuteChronicWorkloadRatio"))
                out["statusPhrase"] = first_dev.get("trainingStatusFeedbackPhrase") or ""
    except Exception:
        pass
    return out


def _parse_exercise_sets(raw: Any) -> list[dict[str, Any]]:
    sets_out: list[dict[str, Any]] = []
    if not isinstance(raw, dict):
        return sets_out
    raw_sets = raw.get("exerciseSets") or []
    if not isinstance(raw_sets, list):
        return sets_out
    for s in raw_sets:
        if not isinstance(s, dict):
            continue
        set_type = str(s.get("setType") or "ACTIVE").upper()
        if set_type == "REST":
            continue
        ex_list = s.get("exercises") or []
        top_ex = ex_list[0] if ex_list and isinstance(ex_list[0], dict) else {}
        cat = str(top_ex.get("category") or s.get("category") or "UNKNOWN")
        name = str(top_ex.get("name") or cat).replace("_", " ").title()
        reps = _safe_int(s.get("repetitionCount"), 0) or 0
        # Garmin stores weight in grams (e.g. 60000 = 60 kg) or sometimes already kg
        raw_w = _safe_float(s.get("weight"), 0.0) or 0.0
        weight_kg = round(raw_w / 1000.0, 1) if raw_w > 300 else round(raw_w, 1)
        if reps <= 0 and weight_kg <= 0 and cat == "UNKNOWN":
            continue
        sets_out.append(
            {
                "category": cat,
                "name": name,
                "reps": reps,
                "weightKg": max(0.0, weight_kg),
                "durationSec": _safe_int(s.get("duration"), 0) or 0,
            }
        )
    return sets_out


def _parse_activity_details(raw: Any) -> list[dict[str, Any]]:
    """Extract downsampled GPS + HR + Elevation track from Garmin get_activity_details()."""
    if not isinstance(raw, dict):
        return []
    descriptors = raw.get("metricDescriptors") or []
    metrics = raw.get("activityDetailMetrics") or []
    if not descriptors or not metrics:
        return []

    key_to_idx: dict[str, int] = {}
    for d in descriptors:
        if isinstance(d, dict) and d.get("key") is not None and d.get("metricsIndex") is not None:
            key_to_idx[str(d["key"])] = int(d["metricsIndex"])

    lat_idx = key_to_idx.get("directLatitude")
    lng_idx = key_to_idx.get("directLongitude")
    hr_idx = key_to_idx.get("directHeartRate")
    alt_idx = key_to_idx.get("directElevation") or key_to_idx.get("directCorrectedElevation")
    dist_idx = key_to_idx.get("sumDistance")

    step = max(1, len(metrics) // 120)
    track: list[dict[str, Any]] = []
    for row in metrics[::step]:
        vals = row.get("metrics") if isinstance(row, dict) else None
        if not isinstance(vals, list):
            continue
        pt: dict[str, Any] = {}
        if lat_idx is not None and lat_idx < len(vals) and vals[lat_idx] is not None:
            pt["lat"] = round(float(vals[lat_idx]), 5)
        if lng_idx is not None and lng_idx < len(vals) and vals[lng_idx] is not None:
            pt["lng"] = round(float(vals[lng_idx]), 5)
        if hr_idx is not None and hr_idx < len(vals) and vals[hr_idx] is not None:
            pt["hr"] = int(round(float(vals[hr_idx])))
        if alt_idx is not None and alt_idx < len(vals) and vals[alt_idx] is not None:
            pt["alt"] = int(round(float(vals[alt_idx])))
        if dist_idx is not None and dist_idx < len(vals) and vals[dist_idx] is not None:
            pt["distKm"] = round(float(vals[dist_idx]) / 1000.0, 2)
        if pt:
            track.append(pt)
    return track


def _parse_hr_zones(raw: Any) -> list[dict[str, Any]]:
    if not isinstance(raw, list) or not raw:
        return []
    secs = []
    for z in raw[:5]:
        if isinstance(z, dict):
            secs.append(_safe_float(z.get("secsInZone"), 0.0) or 0.0)
    total = sum(secs)
    if total <= 0:
        return []
    zones: list[dict[str, Any]] = []
    for i, s in enumerate(secs):
        zones.append(
            {
                "zone": HR_ZONE_NAMES[i] if i < len(HR_ZONE_NAMES) else f"Z{i + 1}",
                "pct": int(round((s / total) * 100)),
                "secs": int(round(s)),
                "color": HR_ZONE_COLORS[i] if i < len(HR_ZONE_COLORS) else "#38BDF8",
            }
        )
    return zones


def _parse_splits(raw: Any) -> list[dict[str, Any]]:
    laps_out: list[dict[str, Any]] = []
    if not isinstance(raw, dict):
        return laps_out
    lap_dtos = raw.get("lapDTOs") or []
    if not isinstance(lap_dtos, list):
        return laps_out
    for i, lap in enumerate(lap_dtos[:40], start=1):
        if not isinstance(lap, dict):
            continue
        dist_m = _safe_float(lap.get("distance"), 0.0) or 0.0
        dur_s = _safe_float(lap.get("duration"), 0.0) or 0.0
        laps_out.append(
            {
                "index": _safe_int(lap.get("lapIndex"), i) or i,
                "distanceKm": round(dist_m / 1000.0, 2),
                "durationSec": int(round(dur_s)),
                "avgHr": _safe_int(lap.get("averageHR")),
                "avgPowerW": _safe_int(lap.get("averagePower")),
            }
        )
    return laps_out


def fetch_activity_details(activity_id: str) -> dict[str, Any]:
    """On-demand fetch of GPS track, HR/elevation series, HR zones, laps, and strength sets."""
    client = _get_client()
    result: dict[str, Any] = {
        "track": [],
        "hrZones": [],
        "laps": [],
        "exerciseSets": [],
        "detailsLoaded": True,
    }
    try:
        raw_det = client.get_activity_details(activity_id)
        result["track"] = _parse_activity_details(raw_det)
    except Exception:
        pass

    try:
        raw_zones = client.get_activity_hr_in_timezones(activity_id)
        result["hrZones"] = _parse_hr_zones(raw_zones)
    except Exception:
        pass

    try:
        raw_splits = client.get_activity_splits(activity_id)
        result["laps"] = _parse_splits(raw_splits)
    except Exception:
        pass

    try:
        raw_sets = client.get_activity_exercise_sets(activity_id)
        result["exerciseSets"] = _parse_exercise_sets(raw_sets)
    except Exception:
        pass

    return result


def sync_recent_days(days: int = 14) -> dict[str, Any]:
    """Fetch recent N days (up to 180) of wellness, intraday curves, activities, devices, and strength sets."""
    client = _get_client()
    days = max(1, min(days, 180))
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

        # 3. HRV & Training Readiness
        try:
            hrv_raw = client.get_hrv_data(ds) or {}
            hrv_sum = hrv_raw.get("hrvSummary") or {}
            if hrv_sum.get("lastNightAvg"):
                day_obj["hrv"] = _safe_int(hrv_sum.get("lastNightAvg"))
                day_obj["hrvStatus"] = hrv_sum.get("status")
        except Exception:
            pass

        if offset < 30:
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

    # 5. Activities (extended window)
    activities: list[dict[str, Any]] = []
    strength_fetched = 0
    try:
        limit = min(250, max(60, days * 3))
        raw_acts = client.get_activities(0, limit) or []
        for item in raw_acts:
            start_local = str(item.get("startTimeLocal") or "")
            date_str = start_local[:10] if len(start_local) >= 10 else None
            if not date_str:
                continue
            aid = str(item.get("activityId"))
            sport = normalize_sport(item.get("activityType"))
            dist_m = _safe_float(item.get("distance"), 0.0) or 0.0
            dur_s = _safe_float(item.get("duration"), 0.0) or 0.0

            exercise_sets: list[dict[str, Any]] = []
            if sport == "strength" and strength_fetched < 12:
                try:
                    raw_sets = client.get_activity_exercise_sets(aid)
                    exercise_sets = _parse_exercise_sets(raw_sets)
                    strength_fetched += 1
                except Exception:
                    pass

            activities.append(
                {
                    "id": aid,
                    "name": item.get("activityName") or "Aktivita",
                    "sport": sport,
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
                    "exerciseSets": exercise_sets,
                }
            )
    except Exception:
        pass

    profile = _safe_profile(client)
    devices = _fetch_devices(client)
    training_status = _fetch_training_status(client, today.isoformat())
    if training_status.get("vo2Max"):
        profile["vo2Max"] = round(float(training_status["vo2Max"]), 1)

    return {
        "dailySummaries": daily_summaries,
        "activities": activities,
        "profile": profile,
        "devices": devices,
        "trainingStatus": training_status,
        "stats": {
            "dailyCount": len(daily_summaries),
            "activityCount": len(activities),
            "deviceCount": len(devices),
        },
    }
