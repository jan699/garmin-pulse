/**
 * Sports-science analytics derived directly from Garmin, Intervals.icu & local logs:
 * - Multi-window CTL / ATL / TSB (uses real Intervals.icu CTL/ATL when present, else Banister model)
 * - Projected target CTL ramp curve with pre-race taper
 * - Sport split & weekly load buckets
 * - Editable monthly training calendar + weeks-to-race timeline
 * - 30/90d health trends & 91-day consistency heatmap
 * - Real Garmin strength exercise-set parsing (Epley 1RM, real tonnage, per-muscle contributors)
 */

export const DEFAULT_PREFERENCES = {
  races: [
    {
      id: "race-a",
      name: "Jarní půlmaraton",
      sport: "running",
      season: "Jaro 2027",
      date: "2027-04-04",
      distanceKm: 21.1,
      targetTime: "1:28:00",
      targetPace: "4:10 /km",
      pb: "1:31:45",
      priority: "A",
      targetCtl: 72,
    },
    {
      id: "race-b",
      name: "Podzimní závod / Maraton",
      sport: "running",
      season: "Podzim 2027",
      date: "2027-10-10",
      distanceKm: 42.2,
      targetTime: "3:10:00",
      targetPace: "4:30 /km",
      pb: "3:18:20",
      priority: "B",
      targetCtl: 76,
    },
  ],
  thresholdPace: "4:12",
  thresholdHr: 172,
  maxHr: 192,
  weeklyPlannedSessions: 5,
  wallpaper: "dawn",
  strengthExercises: [
    { name: "Dřep / Back Squat", est1RM: 115, prev1RM: 110, unit: "kg" },
    { name: "Mrtvý tah / Deadlift", est1RM: 135, prev1RM: 130, unit: "kg" },
    { name: "Shyby se zátěží", est1RM: 95, prev1RM: 92, unit: "kg" },
  ],
};

export function isoDateOffset(baseDate, offsetDays) {
  const d = new Date(baseDate);
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function getReferenceDate(data) {
  const dayKeys = Object.keys(data.dailySummaries || {}).sort();
  const actDates = (data.activities || []).map((a) => a.date).filter(Boolean).sort();
  const latest = [dayKeys[dayKeys.length - 1], actDates[actDates.length - 1]]
    .filter(Boolean)
    .sort()
    .pop();
  if (latest) {
    const [y, m, d] = latest.split("-").map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  }
  return new Date();
}

export function computeActivityLoad(act) {
  if (act.trainingLoad && act.trainingLoad > 0) return Number(act.trainingLoad);
  const mins = (act.durationSec || 0) / 60;
  if (mins <= 0) return 0;
  const hrFactor = act.avgHr ? Math.max(0.45, Math.min(1.65, (act.avgHr - 75) / 85)) : 0.85;
  const teBonus = act.aerobicTE ? 0.75 + Number(act.aerobicTE) * 0.16 : 1.0;
  return Math.round(mins * hrFactor * teBonus * 1.15);
}

/**
 * Computes CTL (42d EMA), ATL (7d EMA), TSB (Form = CTL - ATL) over `windowDays`.
 * Automatically uses authentic Intervals.icu CTL/ATL when present in dailySummaries.
 */
export function computeFitnessSeries(data, windowDays = 60) {
  const refDate = getReferenceDate(data);
  const daily = data.dailySummaries || {};
  const loadByDate = {};

  for (const a of data.activities || []) {
    if (!a.date) continue;
    loadByDate[a.date] = (loadByDate[a.date] || 0) + computeActivityLoad(a);
  }

  for (const [ds, day] of Object.entries(daily)) {
    if (!loadByDate[ds] && day.intensityMinutes > 15) {
      loadByDate[ds] = Math.round(day.intensityMinutes * 0.65);
    }
  }

  // Soft-compress extreme single-day loads above 180 so short histories stay realistic
  const normLoad = (raw) => (raw <= 180 ? raw : Math.round(180 + (raw - 180) * 0.45));

  const allLoads = Object.values(loadByDate).map(normLoad);
  const avgActiveLoad = allLoads.length
    ? allLoads.reduce((s, v) => s + v, 0) / Math.max(14, allLoads.length * 1.4)
    : 38;
  const seedCtl = Math.max(24, Math.min(68, avgActiveLoad * 0.86 + 10));

  let ctl = seedCtl;
  let atl = seedCtl * 0.96;
  let usedIntervals = false;

  const totalSimDays = windowDays + 30;
  const series = [];

  for (let i = totalSimDays - 1; i >= 0; i--) {
    const ds = isoDateOffset(refDate, -i);
    const dRec = daily[ds];
    const rawDayLoad = loadByDate[ds] ?? 0;

    if (dRec && typeof dRec.intervalsCtl === "number" && typeof dRec.intervalsAtl === "number") {
      ctl = dRec.intervalsCtl;
      atl = dRec.intervalsAtl;
      usedIntervals = true;
    } else {
      const effectiveLoad = rawDayLoad > 0 ? normLoad(rawDayLoad) : i > windowDays ? seedCtl * 0.92 : 0;
      ctl = ctl + (effectiveLoad - ctl) / 42;
      atl = atl + (effectiveLoad - atl) / 7;
    }

    const tsb = ctl - atl;
    if (i < windowDays) {
      series.push({
        date: ds,
        load: Math.round(rawDayLoad),
        ctl: +ctl.toFixed(1),
        atl: +atl.toFixed(1),
        tsb: +tsb.toFixed(1),
      });
    }
  }

  const latest = series[series.length - 1] || { ctl: 0, atl: 0, tsb: 0 };
  const weekAgo = series[Math.max(0, series.length - 8)] || latest;
  const ctlDelta = +(latest.ctl - weekAgo.ctl).toFixed(1);

  let formLabel = "vyvážená";
  if (latest.tsb >= 5) formLabel = "svěží";
  else if (latest.tsb >= -10) formLabel = "vyvážená";
  else if (latest.tsb >= -22) formLabel = "v zátěži";
  else formLabel = "unavená";

  return {
    series,
    ctl: latest.ctl,
    atl: latest.atl,
    tsb: latest.tsb,
    ctlDelta,
    formLabel,
    usedIntervals,
  };
}

/**
 * Generates a realistic projected CTL ramp curve from today to Race A (with 14-day pre-race taper).
 */
export function computeTargetCtlRamp(currentCtl, targetCtl, refDate, raceDateIso) {
  const [y, m, d] = (raceDateIso || "2027-04-04").split("-").map(Number);
  const raceDt = new Date(y, m - 1, d, 12, 0, 0);
  const daysUntil = Math.max(14, Math.min(180, Math.round((raceDt - refDate) / 86400000)));
  const steps = Math.min(28, Math.max(10, Math.round(daysUntil / 5)));
  const pts = [];

  for (let i = 0; i <= steps; i++) {
    const frac = i / steps;
    const dayOff = Math.round(frac * daysUntil);
    const ds = isoDateOffset(refDate, dayOff);
    // Build smoothly to peak at 86% of timeline, then taper ~8% into race day
    let val;
    if (frac <= 0.86) {
      const buildFrac = frac / 0.86;
      const eased = 1 - Math.pow(1 - buildFrac, 1.45);
      val = currentCtl + (targetCtl - currentCtl) * eased;
    } else {
      const taperFrac = (frac - 0.86) / 0.14;
      val = targetCtl - taperFrac * Math.max(3, targetCtl * 0.07);
    }
    pts.push({ date: ds, target: +val.toFixed(1) });
  }
  return pts;
}

export function computeSportSplit(activities, refDate, days = 90) {
  const cutoff = isoDateOffset(refDate, -days);
  const recent = (activities || []).filter((a) => !a.date || a.date >= cutoff);
  const bySport = {};
  let totalSec = 0;

  for (const a of recent) {
    const sp = a.sport || "other";
    const entry = bySport[sp] || { sport: sp, count: 0, sec: 0, km: 0, load: 0 };
    entry.count += 1;
    entry.sec += a.durationSec || 0;
    entry.km += a.distanceKm || 0;
    entry.load += computeActivityLoad(a);
    bySport[sp] = entry;
    totalSec += a.durationSec || 0;
  }

  const items = Object.values(bySport)
    .sort((a, b) => b.sec - a.sec)
    .map((item) => ({
      ...item,
      hours: +(item.sec / 3600).toFixed(1),
      pct: totalSec > 0 ? Math.round((item.sec / totalSec) * 100) : 0,
    }));

  return { items, totalSec, totalCount: recent.length };
}

export function computeWeeklyLoad(activities, refDate, numWeeks = 10) {
  const cur = new Date(refDate);
  const dow = (cur.getDay() + 6) % 7;
  cur.setDate(cur.getDate() - dow);

  const weeks = [];
  for (let w = numWeeks - 1; w >= 0; w--) {
    const start = new Date(cur);
    start.setDate(cur.getDate() - w * 7);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    const startIso = isoDateOffset(start, 0);
    const endIso = isoDateOffset(end, 0);

    const wActs = (activities || []).filter((a) => a.date >= startIso && a.date <= endIso);
    const load = wActs.reduce((s, a) => s + computeActivityLoad(a), 0);
    const km = wActs.reduce((s, a) => s + (a.distanceKm || 0), 0);
    const mins = Math.round(wActs.reduce((s, a) => s + (a.durationSec || 0), 0) / 60);

    let realTonnageKg = 0;
    let strengthMins = 0;
    let strengthCount = 0;
    for (const a of wActs) {
      if (a.sport === "strength") {
        strengthCount += 1;
        strengthMins += Math.round((a.durationSec || 0) / 60);
      }
      if (Array.isArray(a.exerciseSets) && a.exerciseSets.length) {
        for (const s of a.exerciseSets) {
          realTonnageKg += (Number(s.reps) || 0) * (Number(s.weightKg) || 0);
        }
      }
    }

    const label = `${start.getDate()}.${start.getMonth() + 1}.`;
    weeks.push({
      startIso,
      endIso,
      label,
      load: Math.round(load),
      km: +km.toFixed(1),
      mins,
      count: wActs.length,
      strengthMins,
      realTonnageKg: Math.round(realTonnageKg),
      estVolumeKg: realTonnageKg > 0 ? Math.round(realTonnageKg) : strengthMins * 82 + strengthCount * 1100,
    });
  }

  const nonZero = weeks.filter((w) => w.load > 0);
  const avgLoad = nonZero.length
    ? Math.round(nonZero.reduce((s, w) => s + w.load, 0) / nonZero.length)
    : 0;
  const avgMins = nonZero.length
    ? Math.round(nonZero.reduce((s, w) => s + w.mins, 0) / nonZero.length)
    : 0;

  return { weeks, avgLoad, avgMins };
}

export function computeTrainingZones(activities, maxHr = 192) {
  const totals = [0, 0, 0, 0, 0];
  let hasRealZones = false;

  for (const a of (activities || []).slice(0, 30)) {
    const mins = (a.durationSec || 0) / 60;
    if (a.hrZones && a.hrZones.length === 5) {
      hasRealZones = true;
      a.hrZones.forEach((z, idx) => {
        totals[idx] += (mins * (z.pct || 0)) / 100;
      });
    } else if (a.avgHr && mins > 0) {
      const ratio = a.avgHr / maxHr;
      if (ratio < 0.65) {
        totals[0] += mins * 0.65;
        totals[1] += mins * 0.35;
      } else if (ratio < 0.75) {
        totals[0] += mins * 0.15;
        totals[1] += mins * 0.65;
        totals[2] += mins * 0.2;
      } else if (ratio < 0.84) {
        totals[1] += mins * 0.25;
        totals[2] += mins * 0.55;
        totals[3] += mins * 0.2;
      } else if (ratio < 0.91) {
        totals[2] += mins * 0.2;
        totals[3] += mins * 0.6;
        totals[4] += mins * 0.2;
      } else {
        totals[3] += mins * 0.35;
        totals[4] += mins * 0.65;
      }
    }
  }

  const sum = totals.reduce((s, v) => s + v, 0) || 1;
  const defs = [
    { code: "Z1", name: "Regenerace", bpm: `pod ${Math.round(maxHr * 0.64)} bpm`, color: "#38bdf8" },
    { code: "Z2", name: "Vytrvalost", bpm: `${Math.round(maxHr * 0.64)}–${Math.round(maxHr * 0.75)} bpm`, color: "#60a5fa" },
    { code: "Z3", name: "Tempo", bpm: `${Math.round(maxHr * 0.75)}–${Math.round(maxHr * 0.84)} bpm`, color: "#a78bfa" },
    { code: "Z4", name: "Práh", bpm: `${Math.round(maxHr * 0.84)}–${Math.round(maxHr * 0.91)} bpm`, color: "#ec4899" },
    { code: "Z5", name: "VO2 Max", bpm: `nad ${Math.round(maxHr * 0.91)} bpm`, color: "#f43f5e" },
  ];

  return {
    hasRealZones,
    zones: defs.map((d, i) => ({
      ...d,
      mins: Math.round(totals[i]),
      pct: Math.round((totals[i] / sum) * 100),
    })),
  };
}

/**
 * 28-day anatomical muscle load + real Garmin exercise set parsing + per-muscle contributors.
 */
const SPORT_MUSCLE_WEIGHTS = {
  running: { quads: 1.0, calves: 0.95, hamstrings: 0.72, glutes: 0.65, core: 0.2 },
  cycling: { quads: 1.0, glutes: 0.75, hamstrings: 0.45, calves: 0.4, core: 0.15 },
  paddling: { lats: 1.0, shoulders: 0.85, upperBack: 0.82, core: 0.68, forearms: 0.55, biceps: 0.42, triceps: 0.28 },
  strength: { quads: 0.92, glutes: 0.82, lats: 0.78, chest: 0.58, shoulders: 0.52, hamstrings: 0.68, core: 0.45, upperBack: 0.48, biceps: 0.28, triceps: 0.3 },
  climbing: { forearms: 1.0, lats: 0.92, upperBack: 0.78, biceps: 0.68, shoulders: 0.48, core: 0.45 },
  skiing: { quads: 1.0, glutes: 0.82, core: 0.55, triceps: 0.48, lats: 0.45, hamstrings: 0.45, calves: 0.35 },
  swimming: { lats: 0.95, shoulders: 0.88, core: 0.55, triceps: 0.45, chest: 0.35 },
  hiking: { quads: 0.85, calves: 0.85, glutes: 0.72, hamstrings: 0.45, core: 0.2 },
  walking: { calves: 0.35, quads: 0.22, glutes: 0.18 },
  yoga: { core: 0.4, shoulders: 0.25, hamstrings: 0.2, glutes: 0.2 },
  other: { core: 0.35, quads: 0.3, shoulders: 0.25, lats: 0.25 },
};

const EXERCISE_TO_MUSCLES = [
  [/squat|lunge|leg_press|leg_extension|dřep|výpad/i, { quads: 1.0, glutes: 0.7, hamstrings: 0.4 }],
  [/deadlift|rdl|hip_thrust|hamstring|leg_curl|mrtvý/i, { hamstrings: 1.0, glutes: 0.9, upperBack: 0.4 }],
  [/calf|lýt/i, { calves: 1.0 }],
  [/bench|push_up|chest|fly|dip|tlak.*hrud|klik/i, { chest: 1.0, triceps: 0.6, shoulders: 0.5 }],
  [/pull_up|chin_up|lat|row|shyb|přítah|vesl/i, { lats: 1.0, upperBack: 0.75, biceps: 0.6, forearms: 0.4 }],
  [/shoulder|overhead|lateral|military|ramen/i, { shoulders: 1.0, triceps: 0.5, upperBack: 0.4 }],
  [/curl|bicep/i, { biceps: 1.0, forearms: 0.5 }],
  [/tricep|extension|skull/i, { triceps: 1.0 }],
  [/plank|crunch|sit_up|core|ab|břich/i, { core: 1.0 }],
];

export const MUSCLE_LABELS = {
  quads: "Kvadricepsy",
  hamstrings: "Hamstringy",
  calves: "Lýtka",
  glutes: "Hýždě",
  core: "Střed těla (Core)",
  chest: "Hrudník",
  shoulders: "Ramena",
  lats: "Široký zádový (Lats)",
  upperBack: "Horní záda & trapézy",
  biceps: "Bicepsy",
  triceps: "Tricepsy",
  forearms: "Předloktí",
};

export function computeMuscleLoad(activities, refDate, days = 28, strengthLog = []) {
  const cutoff = isoDateOffset(refDate, -days);
  const recent = (activities || []).filter((a) => !a.date || a.date >= cutoff);

  const sets = {};
  const contributors = {};
  Object.keys(MUSCLE_LABELS).forEach((k) => {
    sets[k] = 0;
    contributors[k] = [];
  });

  let strengthSessions = 0;
  let totalStrengthMins = 0;
  let hasRealExerciseSets = false;
  const real1RMByExercise = {};

  for (const a of recent) {
    const sp = a.sport || "other";
    const mins = Math.max(15, (a.durationSec || 1800) / 60);

    if (sp === "strength") {
      strengthSessions += 1;
      totalStrengthMins += Math.round(mins);
    }

    // Use REAL Garmin exerciseSets if available on the activity!
    if (Array.isArray(a.exerciseSets) && a.exerciseSets.length > 0) {
      hasRealExerciseSets = true;
      const actMuscleAccum = {};
      for (const s of a.exerciseSets) {
        const keyStr = `${s.category || ""} ${s.name || ""}`;
        let matched = null;
        for (const [re, map] of EXERCISE_TO_MUSCLES) {
          if (re.test(keyStr)) {
            matched = map;
            break;
          }
        }
        const map = matched || { quads: 0.4, lats: 0.4, chest: 0.4, core: 0.4 };
        for (const [mKey, w] of Object.entries(map)) {
          sets[mKey] += w;
          actMuscleAccum[mKey] = (actMuscleAccum[mKey] || 0) + w;
        }
        // Track Epley 1RM for weighted sets
        if (s.weightKg > 0 && s.reps > 0) {
          const epley = +(s.weightKg * (1 + s.reps / 30)).toFixed(1);
          const exName = s.name || s.category;
          const prev = real1RMByExercise[exName] || { name: exName, history: [], best: 0 };
          prev.history.push({ date: a.date, val: epley });
          if (epley > prev.best) prev.best = epley;
          real1RMByExercise[exName] = prev;
        }
      }
      for (const [mKey, added] of Object.entries(actMuscleAccum)) {
        if (added >= 0.4) {
          contributors[mKey].push({
            id: a.id,
            name: a.name,
            date: a.date,
            sport: sp,
            sets: +added.toFixed(1),
            real: true,
          });
        }
      }
      continue;
    }

    // Multi-sport fallback weighting
    const weights = SPORT_MUSCLE_WEIGHTS[sp] || SPORT_MUSCLE_WEIGHTS.other;
    const baseSets = sp === "strength" ? Math.min(3.5, Math.max(1.2, mins / 32)) : Math.min(2.6, Math.max(0.6, mins / 42));
    const nameLow = (a.name || "").toLowerCase();
    const mult = {};
    if (nameLow.includes("noh") || nameLow.includes("leg") || nameLow.includes("dřep")) {
      mult.quads = 1.6;
      mult.hamstrings = 1.5;
      mult.glutes = 1.5;
      mult.calves = 1.3;
    } else if (nameLow.includes("záda") || nameLow.includes("back") || nameLow.includes("pull")) {
      mult.lats = 1.6;
      mult.upperBack = 1.6;
      mult.biceps = 1.4;
    } else if (nameLow.includes("vrch") || nameLow.includes("upper") || nameLow.includes("push") || nameLow.includes("hrud")) {
      mult.chest = 1.6;
      mult.shoulders = 1.5;
      mult.triceps = 1.5;
    } else if (nameLow.includes("core") || nameLow.includes("břich") || nameLow.includes("stabil")) {
      mult.core = 2.0;
    }

    for (const [muscle, w] of Object.entries(weights)) {
      const added = baseSets * w * (mult[muscle] || 1);
      sets[muscle] += added;
      if (added >= 0.35) {
        contributors[muscle].push({
          id: a.id,
          name: a.name,
          date: a.date,
          sport: sp,
          sets: +added.toFixed(1),
          real: false,
        });
      }
    }
  }

  // Merge user's manual strength logs
  for (const entry of strengthLog || []) {
    if (entry.date && entry.date < cutoff) continue;
    const keyStr = entry.exercise || "";
    let matched = { quads: 0.6, glutes: 0.5 };
    for (const [re, map] of EXERCISE_TO_MUSCLES) {
      if (re.test(keyStr)) {
        matched = map;
        break;
      }
    }
    const numSets = Number(entry.sets) || 3;
    for (const [mKey, w] of Object.entries(matched)) {
      sets[mKey] += numSets * w;
      contributors[mKey].push({
        id: null,
        name: `${entry.exercise} (${numSets}×${entry.reps || 8} · ${entry.weightKg || 0} kg)`,
        date: entry.date || isoDateOffset(refDate, 0),
        sport: "strength",
        sets: +(numSets * w).toFixed(1),
        real: true,
      });
    }
    if (entry.weightKg > 0 && entry.reps > 0) {
      hasRealExerciseSets = true;
      const epley = +(Number(entry.weightKg) * (1 + Number(entry.reps) / 30)).toFixed(1);
      const prev = real1RMByExercise[entry.exercise] || { name: entry.exercise, history: [], best: 0 };
      prev.history.push({ date: entry.date || isoDateOffset(refDate, 0), val: epley });
      if (epley > prev.best) prev.best = epley;
      real1RMByExercise[entry.exercise] = prev;
    }
  }

  const rounded = {};
  let totalHardSets = 0;
  for (const [k, v] of Object.entries(sets)) {
    const r = Math.round(v);
    rounded[k] = r;
    totalHardSets += r;
    contributors[k].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  }

  const ranked = Object.entries(rounded).sort((a, b) => b[1] - a[1]);
  const topMuscle = ranked[0] || ["quads", 0];

  const lowerSum = (rounded.quads || 0) + (rounded.hamstrings || 0) + (rounded.glutes || 0) + (rounded.calves || 0);
  const upperSum = (rounded.lats || 0) + (rounded.upperBack || 0) + (rounded.shoulders || 0) + (rounded.chest || 0) + (rounded.biceps || 0) + (rounded.triceps || 0);

  let headline = "Vyvážená celotělová zátěž.";
  if (lowerSum > upperSum * 1.25) headline = "Nohy nesou hlavní zátěž.";
  else if (upperSum > lowerSum * 1.25) headline = "Horní polovina těla tahá nejvíc.";

  return {
    sets: rounded,
    contributors,
    ranked,
    totalHardSets,
    topMuscleKey: topMuscle[0],
    topMuscleLabel: MUSCLE_LABELS[topMuscle[0]] || topMuscle[0],
    topMuscleSets: topMuscle[1],
    strengthSessions,
    totalStrengthMins,
    headline,
    hasRealExerciseSets,
    real1RMByExercise,
  };
}

export function buildMonthCalendar(activities, plannedSessions, year, monthIdx, refDate) {
  const firstDay = new Date(year, monthIdx, 1, 12, 0, 0);
  const lastDay = new Date(year, monthIdx + 1, 0, 12, 0, 0);
  const startDow = (firstDay.getDay() + 6) % 7;
  const daysInMonth = lastDay.getDate();

  const actsByDate = {};
  for (const a of activities || []) {
    if (!a.date) continue;
    (actsByDate[a.date] = actsByDate[a.date] || []).push(a);
  }

  const plannedByDate = {};
  for (const ps of plannedSessions || []) {
    if (!ps.date) continue;
    (plannedByDate[ps.date] = plannedByDate[ps.date] || []).push(ps);
  }

  const refIso = isoDateOffset(refDate, 0);
  const cells = [];

  for (let i = 0; i < startDow; i++) {
    cells.push({ empty: true });
  }

  let monthDoneCount = 0;
  let monthPlannedTotal = 0;
  let monthPlannedMatched = 0;
  let monthKm = 0;
  let monthMins = 0;
  let monthLoad = 0;

  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${year}-${String(monthIdx + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const dayActs = actsByDate[iso] || [];
    const dayPlanned = plannedByDate[iso] || [];

    monthDoneCount += dayActs.length;
    monthPlannedTotal += dayPlanned.length;
    if (dayPlanned.length > 0 && dayActs.length > 0) {
      monthPlannedMatched += Math.min(dayPlanned.length, dayActs.length);
    }

    for (const a of dayActs) {
      monthKm += a.distanceKm || 0;
      monthMins += Math.round((a.durationSec || 0) / 60);
      monthLoad += computeActivityLoad(a);
    }

    cells.push({
      empty: false,
      day: d,
      iso,
      isToday: iso === refIso,
      isPast: iso <= refIso,
      activities: dayActs,
      plannedList: dayPlanned,
    });
  }

  while (cells.length % 7 !== 0) {
    cells.push({ empty: true });
  }

  const nextPlanned = (plannedSessions || [])
    .filter((p) => p.date >= refIso)
    .sort((a, b) => a.date.localeCompare(b.date))[0] || null;

  return {
    year,
    monthIdx,
    cells,
    monthDoneCount,
    monthPlannedTotal,
    monthPlannedMatched,
    monthKm: +monthKm.toFixed(1),
    monthMins,
    monthLoad: Math.round(monthLoad),
    nextPlanned,
  };
}

/**
 * Builds a 10-week "Weeks to Race Day" strip combining recent history + upcoming race phases.
 */
export function buildWeeksToRaceStrip(activities, plannedSessions, refDate, raceDateIso) {
  const cur = new Date(refDate);
  const dow = (cur.getDay() + 6) % 7;
  cur.setDate(cur.getDate() - dow);

  const [ry, rm, rd] = (raceDateIso || "2027-04-04").split("-").map(Number);
  const raceDt = new Date(ry, rm - 1, rd, 12, 0, 0);
  const weeksUntilRace = Math.max(1, Math.round((raceDt - cur) / (7 * 86400000)));

  const blocks = [];
  // Show 3 past weeks + current week + 6 upcoming weeks (10 total)
  for (let offset = -3; offset <= 6; offset++) {
    const start = new Date(cur);
    start.setDate(cur.getDate() + offset * 7);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    const startIso = isoDateOffset(start, 0);
    const endIso = isoDateOffset(end, 0);

    const wActs = (activities || []).filter((a) => a.date >= startIso && a.date <= endIso);
    const wPlan = (plannedSessions || []).filter((p) => p.date >= startIso && p.date <= endIso);
    const load = wActs.reduce((s, a) => s + computeActivityLoad(a), 0);
    const remToRace = weeksUntilRace - offset;

    let phase = "Základ";
    if (remToRace <= 0) phase = "Závod";
    else if (remToRace <= 2) phase = "Ladění";
    else if (remToRace <= 5) phase = "Specifika";
    else if (remToRace <= 11) phase = "Objem";

    blocks.push({
      label: `${start.getDate()}.${start.getMonth() + 1}.`,
      isPast: offset < 0,
      isCurrent: offset === 0,
      isFuture: offset > 0,
      load: Math.round(load),
      doneCount: wActs.length,
      plannedCount: wPlan.length || (offset > 0 ? 4 : wActs.length),
      phase,
      weeksOut: remToRace,
    });
  }

  return blocks;
}

export function computeHealthTrends(dailySummaries, activities, rangeDays = 30) {
  const allDates = Object.keys(dailySummaries || {}).sort();
  const sliceDates = rangeDays >= 9999 ? allDates : allDates.slice(-rangeDays);
  const days = sliceDates.map((d) => dailySummaries[d]);

  const sleepPts = days
    .filter((d) => d.sleep?.score != null)
    .map((d) => ({ date: d.date, val: d.sleep.score }));
  const hrvPts = days
    .filter((d) => d.hrv != null)
    .map((d) => ({ date: d.date, val: d.hrv }));
  const rhrPts = days
    .filter((d) => d.restingHr != null)
    .map((d) => ({ date: d.date, val: d.restingHr }));

  const avg = (arr) => (arr.length ? Math.round(arr.reduce((s, p) => s + p.val, 0) / arr.length) : null);

  // 91-day consistency heatmap (13 weeks x 7 days ending at latest date)
  const actMinsByDate = {};
  for (const a of activities || []) {
    if (!a.date) continue;
    actMinsByDate[a.date] = (actMinsByDate[a.date] || 0) + Math.round((a.durationSec || 0) / 60);
  }
  const refDate = allDates.length ? new Date(allDates[allDates.length - 1] + "T12:00:00") : new Date();
  const heatmap91 = [];
  for (let i = 90; i >= 0; i--) {
    const ds = isoDateOffset(refDate, -i);
    heatmap91.push({ date: ds, mins: actMinsByDate[ds] || 0 });
  }
  const heatmapCols = [];
  for (let i = 0; i < heatmap91.length; i += 7) {
    heatmapCols.push(heatmap91.slice(i, i + 7));
  }

  return {
    sleepPts,
    hrvPts,
    rhrPts,
    avgSleepScore: avg(sleepPts),
    avgHrv: avg(hrvPts),
    avgRhr: avg(rhrPts),
    heatmapCols,
  };
}
