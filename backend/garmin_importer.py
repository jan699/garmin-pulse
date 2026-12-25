"""
Garmin Data Export (GDPR ZIP, JSON, and FIT) importer and normalizer.
Works with Python standard library only; optionally uses fitparse if installed.
"""

from __future__ import annotations

import io
import json
import math
import struct
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timezone
from typing import Any


SPORT_MAP = {
    "running": "running",
    "trail_running": "running",
    "treadmill_running": "running",
    "track_running": "running",
    "street_running": "running",
    "virtual_run": "running",
    "cycling": "cycling",
    "road_biking": "cycling",
    "mountain_biking": "cycling",
    "gravel_cycling": "cycling",
    "indoor_cycling": "cycling",
    "virtual_ride": "cycling",
    "cyclocross": "cycling",
    "bmx": "cycling",
    "e_bike_fitness": "cycling",
    "e_bike_mountain": "cycling",
    "lap_swimming": "swimming",
    "open_water_swimming": "swimming",
    "swimming": "swimming",
    "strength_training": "strength",
    "fitness_equipment": "strength",
    "hiit": "strength",
    "cardio": "strength",
    "hiking": "hiking",
    "walking": "walking",
    "mountaineering": "hiking",
    "cross_country_skiing_ws": "skiing",
    "skate_skiing_ws": "skiing",
    "resort_skiing": "skiing",
    "resort_skiing_snowboarding_ws": "skiing",
    "backcountry_skiing": "skiing",
    "backcountry_skiing_snowboarding_ws": "skiing",
    "snowboarding": "skiing",
    "kayaking": "paddling",
    "kayaking_v2": "paddling",
    "whitewater_rafting_kayaking": "paddling",
    "stand_up_paddleboarding": "paddling",
    "stand_up_paddleboarding_v2": "paddling",
    "rowing": "paddling",
    "rowing_v2": "paddling",
    "indoor_rowing": "paddling",
    "bouldering": "climbing",
    "indoor_climbing": "climbing",
    "rock_climbing": "climbing",
    "yoga": "yoga",
    "pilates": "yoga",
    "breathwork": "yoga",
    "other": "other",
}


def extract_raw_sport(raw: Any) -> str:
    if isinstance(raw, dict):
        raw = raw.get("typeKey") or raw.get("sportTypeKey") or ""
    return str(raw or "").strip().lower().replace(" ", "_")


def normalize_sport(raw: Any) -> str:
    key = extract_raw_sport(raw)
    if key in SPORT_MAP:
        return SPORT_MAP[key]
    for prefix, mapped in (
        ("run", "running"),
        ("cycl", "cycling"),
        ("bik", "cycling"),
        ("ride", "cycling"),
        ("swim", "swimming"),
        ("hik", "hiking"),
        ("walk", "walking"),
        ("strength", "strength"),
        ("gym", "strength"),
        ("ski", "skiing"),
        ("snowboard", "skiing"),
        ("kayak", "paddling"),
        ("paddle", "paddling"),
        ("row", "paddling"),
        ("canoe", "paddling"),
        ("boulder", "climbing"),
        ("climb", "climbing"),
        ("yoga", "yoga"),
        ("pilates", "yoga"),
    ):
        if prefix in key:
            return mapped
    return "other"


def _safe_float(val: Any, default: float | None = None) -> float | None:
    if val is None or val == "":
        return default
    try:
        f = float(val)
        return None if (math.isnan(f) or math.isinf(f)) else f
    except (TypeError, ValueError):
        return default


def _safe_int(val: Any, default: int | None = None) -> int | None:
    f = _safe_float(val)
    return int(round(f)) if f is not None else default


def _parse_iso_date(val: Any) -> str | None:
    if not val:
        return None
    if isinstance(val, (int, float)):
        # Epoch ms or s
        ts = val / 1000.0 if val > 1e11 else float(val)
        return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")
    s = str(val).strip()
    if len(s) >= 10 and s[4] == "-" and s[7] == "-":
        return s[:10]
    return None


def _parse_iso_datetime(val: Any) -> str | None:
    if not val:
        return None
    if isinstance(val, (int, float)):
        ts = val / 1000.0 if val > 1e11 else float(val)
        return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()
    s = str(val).strip().replace(" ", "T")
    return s


def parse_summarized_activities(payload: Any) -> list[dict[str, Any]]:
    """Parse Garmin GDPR export summarizedActivities.json or Garmin Connect activity list."""
    raw_list: list[dict[str, Any]] = []
    if isinstance(payload, list):
        for item in payload:
            if isinstance(item, dict) and "summarizedActivitiesExport" in item:
                raw_list.extend(item["summarizedActivitiesExport"] or [])
            elif isinstance(item, dict):
                raw_list.append(item)
    elif isinstance(payload, dict):
        if "summarizedActivitiesExport" in payload:
            raw_list = payload["summarizedActivitiesExport"] or []
        elif "activityList" in payload:
            raw_list = payload["activityList"] or []

    activities: list[dict[str, Any]] = []
    for item in raw_list:
        act_id = str(item.get("activityId") or item.get("id") or "")
        start_raw = (
            item.get("startTimeLocal")
            or item.get("beginTimestamp")
            or item.get("startTimeGMT")
        )
        date_str = _parse_iso_date(start_raw)
        if not date_str:
            continue

        # In GDPR summarizedActivities, distance can be in cm or meters depending on export version.
        dist_m = _safe_float(item.get("distance"), 0.0) or 0.0
        if dist_m > 500_000:  # likely centimeters
            dist_m = dist_m / 100.0

        dur_s = _safe_float(item.get("duration") or item.get("elapsedDuration") or item.get("movingDuration"), 0.0) or 0.0
        if dur_s > 86_400 * 5:  # likely milliseconds
            dur_s = dur_s / 1000.0

        elev_m = _safe_float(item.get("elevationGain"), 0.0) or 0.0
        if elev_m > 20_000:  # likely centimeters
            elev_m = elev_m / 100.0

        avg_hr = _safe_int(item.get("avgHr") or item.get("averageHR"))
        max_hr = _safe_int(item.get("maxHr") or item.get("maxHR"))
        calories = _safe_int(item.get("calories"))
        avg_power = _safe_int(item.get("avgPower") or item.get("normPower"))
        avg_cadence = _safe_int(
            item.get("avgRunCadence")
            or item.get("averageRunningCadenceInStepsPerMinute")
            or item.get("avgBikeCadence")
            or item.get("averageBikingCadenceInRevPerMinute")
        )
        sport = normalize_sport(item.get("activityType") or item.get("sportType"))

        te_aero = _safe_float(item.get("aerobicTrainingEffect") or item.get("trainingEffect"))
        te_anaero = _safe_float(item.get("anaerobicTrainingEffect"))
        load = _safe_int(item.get("activityTrainingLoad") or item.get("trainingLoad"))

        avg_speed_mps = (dist_m / dur_s) if (dist_m > 0 and dur_s > 0) else (_safe_float(item.get("avgSpeed"), 0.0) or 0.0)

        activities.append(
            {
                "id": act_id or f"zip-{date_str}-{len(activities)}",
                "name": item.get("name") or item.get("activityName") or f"Aktivita ({sport})",
                "sport": sport,
                "date": date_str,
                "startTime": _parse_iso_datetime(start_raw) or f"{date_str}T08:00:00",
                "distanceKm": round(dist_m / 1000.0, 2),
                "durationSec": int(round(dur_s)),
                "elevationGainM": int(round(elev_m)),
                "avgHr": avg_hr,
                "maxHr": max_hr,
                "calories": calories or 0,
                "avgPowerW": avg_power,
                "avgCadence": avg_cadence,
                "avgSpeedKmh": round(avg_speed_mps * 3.6, 2) if avg_speed_mps else None,
                "aerobicTE": round(te_aero, 1) if te_aero is not None else None,
                "anaerobicTE": round(te_anaero, 1) if te_anaero is not None else None,
                "trainingLoad": load,
                "location": item.get("locationName") or "",
                "source": "garmin_export",
                "laps": [],
                "hrZones": [],
                "track": [],
            }
        )
    return activities


def parse_uds_daily(payload: Any) -> dict[str, dict[str, Any]]:
    """Parse Garmin UDSFile_*.json (User Daily Summary)."""
    items = payload if isinstance(payload, list) else [payload] if isinstance(payload, dict) else []
    days: dict[str, dict[str, Any]] = {}

    for row in items:
        if not isinstance(row, dict):
            continue
        date_str = _parse_iso_date(row.get("calendarDate") or row.get("date"))
        if not date_str:
            continue

        bb = row.get("bodyBattery") or {}
        bb_stats = bb.get("bodyBatteryStatList") or []
        bb_high = None
        bb_low = None
        bb_recent = None
        for st in bb_stats:
            t = st.get("bodyBatteryStatType")
            v = _safe_int(st.get("statsValue"))
            if t == "HIGHEST":
                bb_high = v
            elif t == "LOWEST":
                bb_low = v
            elif t in ("MOSTRECENT", "ENDOFDAY"):
                bb_recent = v

        stress = row.get("allDayStress") or {}
        stress_agg = None
        for agg in stress.get("aggregatorList") or []:
            if agg.get("type") == "TOTAL":
                stress_agg = agg
                break

        mod_min = _safe_int(row.get("moderateIntensityMinutes"), 0) or 0
        vig_min = _safe_int(row.get("vigorousIntensityMinutes"), 0) or 0

        days[date_str] = {
            "date": date_str,
            "steps": _safe_int(row.get("totalSteps"), 0) or 0,
            "stepsGoal": _safe_int(row.get("dailyStepGoal"), 10000) or 10000,
            "distanceKm": round((_safe_float(row.get("totalDistanceMeters"), 0.0) or 0.0) / 1000.0, 2),
            "activeCalories": _safe_int(row.get("activeKilocalories"), 0) or 0,
            "totalCalories": _safe_int(row.get("totalKilocalories"), 0) or 0,
            "floors": _safe_int(row.get("floorsAscended"), 0) or 0,
            "intensityMinutes": mod_min + 2 * vig_min,
            "restingHr": _safe_int(row.get("restingHeartRate")),
            "minHr": _safe_int(row.get("minHeartRate")),
            "maxHr": _safe_int(row.get("maxHeartRate")),
            "stressAvg": _safe_int((stress_agg or {}).get("averageStressLevel") or row.get("averageStressLevel")),
            "stressMax": _safe_int((stress_agg or {}).get("maxStressLevel") or row.get("maxStressLevel")),
            "bodyBatteryHigh": bb_high if bb_high is not None else _safe_int(row.get("bodyBatteryHighestValue")),
            "bodyBatteryLow": bb_low if bb_low is not None else _safe_int(row.get("bodyBatteryLowestValue")),
            "bodyBatteryEnd": bb_recent if bb_recent is not None else _safe_int(row.get("bodyBatteryMostRecentValue")),
            "bodyBatteryCharged": _safe_int(bb.get("chargedValue") or row.get("bodyBatteryChargedValue")),
            "bodyBatteryDrained": _safe_int(bb.get("drainedValue") or row.get("bodyBatteryDrainedValue")),
            "source": "garmin_export",
        }
    return days


def parse_sleep_json(payload: Any) -> dict[str, dict[str, Any]]:
    """Parse Garmin GDPR *sleepData*.json files."""
    items = payload if isinstance(payload, list) else [payload] if isinstance(payload, dict) else []
    sleeps: dict[str, dict[str, Any]] = {}

    for row in items:
        if not isinstance(row, dict):
            continue
        date_str = _parse_iso_date(row.get("calendarDate") or row.get("sleepEndTimestampGMT"))
        if not date_str:
            continue

        deep = _safe_int(row.get("deepSleepSeconds"), 0) or 0
        light = _safe_int(row.get("lightSleepSeconds"), 0) or 0
        rem = _safe_int(row.get("remSleepSeconds"), 0) or 0
        awake = _safe_int(row.get("awakeSleepSeconds"), 0) or 0
        total = deep + light + rem
        if total <= 0:
            continue

        scores = row.get("sleepScores") or {}
        score_val = None
        if isinstance(scores, dict):
            overall = scores.get("overall")
            if isinstance(overall, dict):
                score_val = _safe_int(overall.get("value"))
            else:
                score_val = _safe_int(scores.get("overallScore") or scores.get("overall"))

        sleeps[date_str] = {
            "totalSec": total,
            "deepSec": deep,
            "lightSec": light,
            "remSec": rem,
            "awakeSec": awake,
            "score": score_val,
            "start": _parse_iso_datetime(row.get("sleepStartTimestampGMT")),
            "end": _parse_iso_datetime(row.get("sleepEndTimestampGMT")),
            "avgSpO2": _safe_float(row.get("averageSpO2Value")),
            "avgRespiration": _safe_float(row.get("averageRespiration")),
        }
    return sleeps


def parse_vo2_and_hrv_json(payload: Any) -> dict[str, dict[str, Any]]:
    """Parse VO2 Max (MetricsMaxMet) or HRV summary JSONs from GDPR export."""
    items = payload if isinstance(payload, list) else [payload] if isinstance(payload, dict) else []
    extra: dict[str, dict[str, Any]] = {}

    for row in items:
        if not isinstance(row, dict):
            continue
        date_str = _parse_iso_date(row.get("calendarDate") or row.get("updateTimestamp"))
        if not date_str:
            continue
        entry = extra.setdefault(date_str, {})
        vo2 = _safe_float(row.get("vo2MaxValue") or (row.get("generic") or {}).get("vo2MaxValue"))
        if vo2:
            entry["vo2Max"] = round(vo2, 1)
        hrv = _safe_int(row.get("lastNightAvg") or row.get("weeklyAvg") or row.get("hrvValue"))
        if hrv:
            entry["hrv"] = hrv
    return extra


def parse_fit_bytes(data: bytes, filename: str = "activity.fit") -> dict[str, Any] | None:
    """
    Parse a Garmin .fit activity file.
    Uses fitparse if available; otherwise falls back to lightweight pure-Python FIT parser.
    """
    try:
        import fitparse  # type: ignore

        fitfile = fitparse.FitFile(io.BytesIO(data))
        session_data: dict[str, Any] = {}
        track: list[dict[str, Any]] = []
        laps: list[dict[str, Any]] = []

        for msg in fitfile.get_messages("session"):
            for f in msg:
                if f.value is not None:
                    session_data[f.name] = f.value
        for msg in fitfile.get_messages("lap"):
            lap = {f.name: f.value for f in msg if f.value is not None}
            if lap:
                laps.append(
                    {
                        "index": len(laps) + 1,
                        "distanceKm": round((_safe_float(lap.get("total_distance"), 0.0) or 0.0) / 1000.0, 2),
                        "durationSec": int(round(_safe_float(lap.get("total_timer_time") or lap.get("total_elapsed_time"), 0.0) or 0.0)),
                        "avgHr": _safe_int(lap.get("avg_heart_rate")),
                        "avgPowerW": _safe_int(lap.get("avg_power")),
                    }
                )
        records = list(fitfile.get_messages("record"))
        step = max(1, len(records) // 180)
        for idx in range(0, len(records), step):
            rec = {f.name: f.value for f in records[idx] if f.value is not None}
            pt: dict[str, Any] = {
                "distKm": round((_safe_float(rec.get("distance"), 0.0) or 0.0) / 1000.0, 3),
                "hr": _safe_int(rec.get("heart_rate")),
                "alt": _safe_float(rec.get("enhanced_altitude") or rec.get("altitude")),
                "speedKmh": round((_safe_float(rec.get("enhanced_speed") or rec.get("speed"), 0.0) or 0.0) * 3.6, 2),
                "power": _safe_int(rec.get("power")),
            }
            if "position_lat" in rec and "position_long" in rec:
                pt["lat"] = round(rec["position_lat"] * (180.0 / (2**31)), 6)
                pt["lng"] = round(rec["position_long"] * (180.0 / (2**31)), 6)
            track.append(pt)

        if not session_data:
            return None

        start_dt = session_data.get("start_time")
        date_str = start_dt.strftime("%Y-%m-%d") if isinstance(start_dt, datetime) else datetime.now().strftime("%Y-%m-%d")
        dist_m = _safe_float(session_data.get("total_distance"), 0.0) or 0.0
        dur_s = _safe_float(session_data.get("total_timer_time") or session_data.get("total_elapsed_time"), 0.0) or 0.0
        sport = normalize_sport(session_data.get("sport"))

        return {
            "id": f"fit-{filename}-{date_str}",
            "name": filename.rsplit(".", 1)[0].replace("_", " "),
            "sport": sport,
            "date": date_str,
            "startTime": start_dt.isoformat() if isinstance(start_dt, datetime) else f"{date_str}T08:00:00",
            "distanceKm": round(dist_m / 1000.0, 2),
            "durationSec": int(round(dur_s)),
            "elevationGainM": _safe_int(session_data.get("total_ascent"), 0) or 0,
            "avgHr": _safe_int(session_data.get("avg_heart_rate")),
            "maxHr": _safe_int(session_data.get("max_heart_rate")),
            "calories": _safe_int(session_data.get("total_calories"), 0) or 0,
            "avgPowerW": _safe_int(session_data.get("avg_power")),
            "avgCadence": _safe_int(session_data.get("avg_running_cadence") or session_data.get("avg_cadence")),
            "avgSpeedKmh": round((dist_m / dur_s) * 3.6, 2) if dur_s > 0 else None,
            "aerobicTE": _safe_float(session_data.get("total_training_effect")),
            "anaerobicTE": _safe_float(session_data.get("total_anaerobic_training_effect")),
            "trainingLoad": None,
            "location": "",
            "source": "fit_file",
            "laps": laps,
            "hrZones": [],
            "track": track,
        }
    except ImportError:
        return _parse_fit_pure_python(data, filename)
    except Exception:
        return None


def _parse_fit_pure_python(data: bytes, filename: str) -> dict[str, Any] | None:
    """Minimal pure-Python FIT binary header + session message extractor (no dependencies)."""
    if len(data) < 14 or data[8:12] != b".FIT":
        return None
    header_size = data[0]
    data_size = struct.unpack_from("<I", data, 4)[0]
    end = min(len(data), header_size + data_size)
    pos = header_size

    # FIT epoch starts 1989-12-31 00:00:00 UTC
    FIT_EPOCH = 631065600
    defs: dict[int, tuple[int, str, list[tuple[int, int, int]]]] = {}
    session: dict[int, Any] = {}

    BASE_TYPES = {
        0x00: ("B", 1),
        0x01: ("b", 1),
        0x02: ("B", 1),
        0x83: ("h", 2),
        0x84: ("H", 2),
        0x85: ("i", 4),
        0x86: ("I", 4),
        0x07: ("s", 1),
        0x88: ("f", 4),
        0x89: ("d", 8),
        0x0A: ("B", 1),
        0x8B: ("H", 2),
        0x8C: ("I", 4),
    }

    try:
        while pos < end:
            hdr = data[pos]
            pos += 1
            if hdr & 0x80:  # compressed timestamp header
                local_msg = (hdr >> 5) & 0x03
                is_def = False
            else:
                is_def = bool(hdr & 0x40)
                has_dev = bool(hdr & 0x20)
                local_msg = hdr & 0x0F

            if is_def:
                if pos + 5 > end:
                    break
                arch = data[pos + 1]
                endian = ">" if arch == 1 else "<"
                global_msg = struct.unpack_from(f"{endian}H", data, pos + 2)[0]
                num_fields = data[pos + 4]
                pos += 5
                fields = []
                for _ in range(num_fields):
                    if pos + 3 > end:
                        break
                    fields.append((data[pos], data[pos + 1], data[pos + 2]))
                    pos += 3
                if has_dev and pos < end:
                    num_dev = data[pos]
                    pos += 1 + num_dev * 3
                defs[local_msg] = (global_msg, endian, fields)
            else:
                if local_msg not in defs:
                    break
                global_msg, endian, fields = defs[local_msg]
                row: dict[int, Any] = {}
                for fnum, fsize, btype in fields:
                    if pos + fsize > end:
                        pos = end
                        break
                    raw = data[pos : pos + fsize]
                    pos += fsize
                    if global_msg == 18:  # session message
                        fmt_info = BASE_TYPES.get(btype)
                        if fmt_info and fmt_info[0] != "s" and fsize == fmt_info[1]:
                            row[fnum] = struct.unpack(f"{endian}{fmt_info[0]}", raw)[0]
                if global_msg == 18 and row:
                    session.update(row)
    except Exception:
        pass

    if not session:
        return None

    ts = session.get(2) or session.get(253)
    if ts and ts != 0xFFFFFFFF:
        dt = datetime.fromtimestamp(ts + FIT_EPOCH, tz=timezone.utc)
        date_str = dt.strftime("%Y-%m-%d")
        start_iso = dt.isoformat()
    else:
        date_str = datetime.now().strftime("%Y-%m-%d")
        start_iso = f"{date_str}T08:00:00"

    dist_m = (session.get(9, 0) / 100.0) if session.get(9) not in (None, 0xFFFFFFFF) else 0.0
    dur_s = (session.get(8, 0) / 1000.0) if session.get(8) not in (None, 0xFFFFFFFF) else 0.0
    elev_m = session.get(22, 0) if session.get(22) not in (None, 0xFFFF) else 0
    avg_hr = session.get(16) if session.get(16) not in (None, 0xFF) else None
    max_hr = session.get(17) if session.get(17) not in (None, 0xFF) else None
    cals = session.get(11, 0) if session.get(11) not in (None, 0xFFFF) else 0
    avg_pwr = session.get(20) if session.get(20) not in (None, 0xFFFF) else None

    SPORT_ENUM = {1: "running", 2: "cycling", 5: "swimming", 11: "walking", 17: "hiking", 10: "strength"}
    sport = SPORT_ENUM.get(session.get(5, 0), "other")

    return {
        "id": f"fit-{filename}-{date_str}",
        "name": filename.rsplit(".", 1)[0].replace("_", " "),
        "sport": sport,
        "date": date_str,
        "startTime": start_iso,
        "distanceKm": round(dist_m / 1000.0, 2),
        "durationSec": int(round(dur_s)),
        "elevationGainM": int(elev_m),
        "avgHr": avg_hr,
        "maxHr": max_hr,
        "calories": int(cals),
        "avgPowerW": avg_pwr,
        "avgCadence": None,
        "avgSpeedKmh": round((dist_m / dur_s) * 3.6, 2) if dur_s > 0 else None,
        "aerobicTE": None,
        "anaerobicTE": None,
        "trainingLoad": None,
        "location": "",
        "source": "fit_file",
        "laps": [],
        "hrZones": [],
        "track": [],
    }


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def parse_gpx_bytes(raw_bytes: bytes, filename: str = "activity.gpx") -> dict[str, Any] | None:
    """Parse standard GPX 1.0/1.1 file into a Garmin Pulse activity with full GPS track."""
    try:
        root = ET.fromstring(raw_bytes)
    except Exception:
        return None

    def _strip_ns(tag: str) -> str:
        return tag.split("}", 1)[-1] if "}" in tag else tag

    name = filename.rsplit(".", 1)[0]
    sport_raw = "other"
    pts_raw: list[dict[str, Any]] = []
    first_ts: datetime | None = None
    last_ts: datetime | None = None

    for el in root.iter():
        t = _strip_ns(el.tag).lower()
        if t == "name" and el.text and el.text.strip():
            name = el.text.strip()
        elif t == "type" and el.text and el.text.strip():
            sport_raw = el.text.strip()
        elif t == "trkpt":
            try:
                lat = float(el.attrib["lat"])
                lng = float(el.attrib["lon"])
            except Exception:
                continue
            pt: dict[str, Any] = {"lat": round(lat, 5), "lng": round(lng, 5)}
            for child in el:
                ct = _strip_ns(child.tag).lower()
                if ct == "ele" and child.text:
                    try:
                        pt["alt"] = int(round(float(child.text)))
                    except Exception:
                        pass
                elif ct == "time" and child.text:
                    try:
                        ts = datetime.fromisoformat(child.text.strip().replace("Z", "+00:00"))
                        if first_ts is None:
                            first_ts = ts
                        last_ts = ts
                    except Exception:
                        pass
                elif ct == "extensions":
                    for ext in child.iter():
                        if _strip_ns(ext.tag).lower() in ("hr", "heartrate") and ext.text:
                            try:
                                pt["hr"] = int(round(float(ext.text)))
                            except Exception:
                                pass
            pts_raw.append(pt)

    if len(pts_raw) < 2:
        return None

    total_km = 0.0
    elev_gain = 0
    hr_vals: list[int] = []
    prev_alt: int | None = None
    for i, pt in enumerate(pts_raw):
        if i > 0:
            total_km += _haversine_km(pts_raw[i - 1]["lat"], pts_raw[i - 1]["lng"], pt["lat"], pt["lng"])
        if "alt" in pt:
            if prev_alt is not None and pt["alt"] > prev_alt:
                elev_gain += pt["alt"] - prev_alt
            prev_alt = pt["alt"]
        if "hr" in pt:
            hr_vals.append(pt["hr"])

    step = max(1, len(pts_raw) // 180)
    track = pts_raw[::step]
    if track[-1] is not pts_raw[-1]:
        track.append(pts_raw[-1])

    dur_sec = int((last_ts - first_ts).total_seconds()) if (first_ts and last_ts and last_ts > first_ts) else max(600, int(total_km * 360))
    date_str = first_ts.date().isoformat() if first_ts else datetime.now(timezone.utc).date().isoformat()
    start_iso = first_ts.isoformat() if first_ts else f"{date_str}T12:00:00"

    return {
        "id": f"gpx-{abs(hash((filename, date_str, len(pts_raw)))) % 10**10}",
        "name": name,
        "sport": normalize_sport(sport_raw if sport_raw != "other" else name),
        "rawSport": sport_raw,
        "date": date_str,
        "startTime": start_iso,
        "distanceKm": round(total_km, 2),
        "durationSec": dur_sec,
        "elevationGainM": int(elev_gain),
        "avgHr": int(round(sum(hr_vals) / len(hr_vals))) if hr_vals else None,
        "maxHr": max(hr_vals) if hr_vals else None,
        "calories": 0,
        "avgPowerW": None,
        "avgCadence": None,
        "avgSpeedKmh": round(total_km / (dur_sec / 3600.0), 2) if dur_sec > 0 and total_km > 0 else None,
        "aerobicTE": None,
        "anaerobicTE": None,
        "trainingLoad": None,
        "location": "",
        "source": "gpx_import",
        "laps": [],
        "hrZones": [],
        "track": track,
        "detailsLoaded": True,
    }


def import_uploaded_file(filename: str, content: bytes) -> dict[str, Any]:
    """
    Import a Garmin GDPR Export .zip, a standalone .json file, or a .fit file.
    Returns normalized { dailySummaries, activities, stats }.
    """
    lower = filename.lower()
    daily_map: dict[str, dict[str, Any]] = {}
    sleep_map: dict[str, dict[str, Any]] = {}
    extra_map: dict[str, dict[str, Any]] = {}
    activities: list[dict[str, Any]] = []
    parsed_files = 0

    def process_json(name: str, raw_bytes: bytes) -> None:
        nonlocal parsed_files
        try:
            payload = json.loads(raw_bytes.decode("utf-8", errors="ignore"))
        except Exception:
            return
        lname = name.lower()
        if "summarizedactivities" in lname or "activities" in lname:
            acts = parse_summarized_activities(payload)
            if acts:
                activities.extend(acts)
                parsed_files += 1
        elif "udsfile" in lname or "dailysummary" in lname:
            days = parse_uds_daily(payload)
            if days:
                daily_map.update(days)
                parsed_files += 1
        elif "sleepdata" in lname or "sleep" in lname:
            slp = parse_sleep_json(payload)
            if slp:
                sleep_map.update(slp)
                parsed_files += 1
        elif "maxmet" in lname or "hrv" in lname or "biometric" in lname:
            ext = parse_vo2_and_hrv_json(payload)
            if ext:
                for d, vals in ext.items():
                    extra_map.setdefault(d, {}).update(vals)
                parsed_files += 1
        else:
            # Generic detection if user uploaded an arbitrary Garmin JSON
            if isinstance(payload, list) and payload and isinstance(payload[0], dict):
                sample = payload[0]
                if "summarizedActivitiesExport" in sample or "activityId" in sample:
                    activities.extend(parse_summarized_activities(payload))
                    parsed_files += 1
                elif "totalSteps" in sample or "calendarDate" in sample and "restingHeartRate" in sample:
                    daily_map.update(parse_uds_daily(payload))
                    parsed_files += 1
                elif "deepSleepSeconds" in sample:
                    sleep_map.update(parse_sleep_json(payload))
                    parsed_files += 1

    if lower.endswith(".zip"):
        with zipfile.ZipFile(io.BytesIO(content)) as zf:
            for member in zf.namelist():
                if member.endswith("/") or "__MACOSX" in member:
                    continue
                lm = member.lower()
                if lm.endswith(".json"):
                    process_json(member, zf.read(member))
                elif lm.endswith(".fit"):
                    act = parse_fit_bytes(zf.read(member), member.split("/")[-1])
                    if act:
                        activities.append(act)
                        parsed_files += 1
                elif lm.endswith(".gpx"):
                    act = parse_gpx_bytes(zf.read(member), member.split("/")[-1])
                    if act:
                        activities.append(act)
                        parsed_files += 1
                elif lm.endswith(".zip") and "uploaded" in lm:
                    # Garmin GDPR exports often nest UploadedFiles_*.zip containing .fit/.gpx files
                    try:
                        with zipfile.ZipFile(io.BytesIO(zf.read(member))) as inner_zf:
                            for im in inner_zf.namelist():
                                lim = im.lower()
                                if lim.endswith(".fit"):
                                    act = parse_fit_bytes(inner_zf.read(im), im.split("/")[-1])
                                    if act:
                                        activities.append(act)
                                        parsed_files += 1
                                elif lim.endswith(".gpx"):
                                    act = parse_gpx_bytes(inner_zf.read(im), im.split("/")[-1])
                                    if act:
                                        activities.append(act)
                                        parsed_files += 1
                    except Exception:
                        pass
    elif lower.endswith(".json"):
        process_json(filename, content)
    elif lower.endswith(".fit"):
        act = parse_fit_bytes(content, filename)
        if act:
            activities.append(act)
            parsed_files += 1
    elif lower.endswith(".gpx"):
        act = parse_gpx_bytes(content, filename)
        if act:
            activities.append(act)
            parsed_files += 1

    # Merge sleep and extra biometrics into daily_map
    all_dates = set(daily_map.keys()) | set(sleep_map.keys()) | set(extra_map.keys())
    for d in all_dates:
        day = daily_map.setdefault(
            d,
            {
                "date": d,
                "steps": 0,
                "stepsGoal": 10000,
                "distanceKm": 0.0,
                "activeCalories": 0,
                "totalCalories": 0,
                "floors": 0,
                "intensityMinutes": 0,
                "source": "garmin_export",
            },
        )
        if d in sleep_map:
            day["sleep"] = sleep_map[d]
        if d in extra_map:
            day.update(extra_map[d])

    # Deduplicate activities by id or (date, duration, distance)
    seen: set[str] = set()
    unique_acts: list[dict[str, Any]] = []
    for a in activities:
        key = a["id"] if not a["id"].startswith("fit-") else f"{a['date']}-{a['sport']}-{a['durationSec']}-{a['distanceKm']}"
        if key not in seen:
            seen.add(key)
            unique_acts.append(a)

    return {
        "dailySummaries": daily_map,
        "activities": unique_acts,
        "stats": {
            "parsedFiles": parsed_files,
            "dailyCount": len(daily_map),
            "sleepCount": len(sleep_map),
            "activityCount": len(unique_acts),
        },
    }
