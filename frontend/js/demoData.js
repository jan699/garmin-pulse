/**
 * Deterministic 90-day realistic Czech Garmin dataset for immediate preview.
 * Includes daily wellness, intraday Body Battery / Stress / HR curves, sleep stages,
 * HRV, Training Readiness, and realistic activities with GPS tracks, laps, and HR zones.
 */

function seededRandom(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function formatDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function buildIntradayCurves(rand, restingHr, bbHigh, bbLow, stressAvg) {
  const bb = [];
  const stress = [];
  const hr = [];
  let curBb = Math.max(25, bbHigh - 18);

  for (let h = 0; h < 24; h++) {
    // Sleep hours 0..6: recharge Body Battery, low stress, low HR
    if (h <= 6) {
      curBb = Math.min(bbHigh, curBb + (bbHigh - curBb) * 0.32 + 4);
      const sVal = Math.round(10 + rand() * 12);
      const hVal = Math.round(restingHr - 2 + rand() * 7);
      bb.push({ hour: h, val: Math.round(curBb) });
      stress.push({ hour: h, val: sVal });
      hr.push({ hour: h, val: hVal });
    } else {
      // Daytime drain
      const progress = (h - 6) / 17;
      const target = bbHigh - (bbHigh - bbLow) * Math.pow(progress, 0.92);
      curBb = Math.max(bbLow, Math.min(bbHigh, target + (rand() - 0.5) * 4));
      const workoutSpike = h === 17 ? 1 : 0;
      const sVal = Math.round(
        Math.min(92, Math.max(12, stressAvg + (rand() - 0.35) * 34 + (h >= 9 && h <= 16 ? 10 : -4)))
      );
      const hVal = Math.round(
        restingHr + 14 + rand() * 24 + (workoutSpike ? 68 : 0)
      );
      bb.push({ hour: h, val: Math.round(curBb) });
      stress.push({ hour: h, val: sVal });
      hr.push({ hour: h, val: hVal });
    }
  }
  return { bb, stress, hr };
}

function buildLoopTrack(rand, distanceKm, avgHr, baseAlt) {
  const pts = [];
  const count = 48;
  const radius = Math.max(0.006, distanceKm * 0.0022);
  const centerLat = 50.088 + (rand() - 0.5) * 0.04;
  const centerLng = 14.42 + (rand() - 0.5) * 0.06;

  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const angle = t * Math.PI * 2;
    const wobble = 1 + 0.18 * Math.sin(angle * 3 + rand() * 0.2);
    const lat = centerLat + Math.sin(angle) * radius * wobble;
    const lng = centerLng + Math.cos(angle) * radius * 1.45 * wobble;
    const alt = Math.round(baseAlt + Math.sin(t * Math.PI * 2.5) * 48 + Math.cos(t * Math.PI * 5) * 18);
    const hr = Math.round(avgHr - 14 + Math.sin(t * Math.PI) * 20 + (rand() - 0.5) * 8);
    pts.push({
      distKm: +(distanceKm * t).toFixed(2),
      lat: +lat.toFixed(5),
      lng: +lng.toFixed(5),
      alt,
      hr,
    });
  }
  return pts;
}

const ACTIVITY_TEMPLATES = [
  { sport: "running", names: ["Ranní běh Stromovka", "Tempový běh podél Vltavy", "Intervaly na dráze", "Lehký regenerační klus", "Trail Divoká Šárka", "Dlouhý nedělní běh"], dist: [6.5, 18.5], speed: [10.4, 13.4], hr: [142, 169], elev: [35, 290], loc: "Praha" },
  { sport: "cycling", names: ["Silniční švih Karlštejn", "Švih podél Berounky", "Kopce Brdy", "Ranní gravel vyjížďka", "Z2 vytrvalost na silničce"], dist: [28, 86], speed: [24.5, 31.8], hr: [134, 158], elev: [240, 1180], loc: "Středočeský kraj" },
  { sport: "strength", names: ["Silový trénink – Full Body", "Core & stabilita", "Posilovna – Nohy a záda"], dist: [0, 0], speed: [0, 0], hr: [112, 132], elev: [0, 0], loc: "Praha" },
  { sport: "hiking", names: ["Výšlap Krkonoše", "Hřebenovka Brdy", "Turistika Český ráj"], dist: [9.5, 21.0], speed: [4.1, 5.4], hr: [114, 136], elev: [320, 890], loc: "Česko" },
  { sport: "swimming", names: ["Bazén Podolí – kraul", "Technika a vytrvalost bazén"], dist: [1.5, 2.8], speed: [2.7, 3.3], hr: [128, 146], elev: [0, 0], loc: "Praha" },
];

export function generateDemoDataset() {
  const rand = seededRandom(20261224);
  const today = new Date();
  const dailySummaries = {};
  const activities = [];

  let vo2 = 52.8;
  let actCounter = 1001;

  for (let offset = 89; offset >= 0; offset--) {
    const d = new Date(today);
    d.setDate(today.getDate() - offset);
    const ds = formatDate(d);
    const dow = d.getDay(); // 0 Sun .. 6 Sat

    const isWeekend = dow === 0 || dow === 6;
    const hasActivity = rand() < (isWeekend ? 0.78 : 0.56) || offset === 0 || offset === 1;

    const restingHr = Math.round(47 + rand() * 5 + (offset % 11 === 0 ? 3 : 0));
    const hrv = Math.round(56 + (rand() - 0.42) * 22);
    const deepSec = Math.round((78 + rand() * 38) * 60);
    const remSec = Math.round((84 + rand() * 40) * 60);
    const lightSec = Math.round((235 + rand() * 68) * 60);
    const awakeSec = Math.round((12 + rand() * 24) * 60);
    const totalSleep = deepSec + remSec + lightSec;
    const sleepScore = Math.min(97, Math.max(58, Math.round(62 + (totalSleep / 28800) * 24 + (deepSec / 6000) * 10 + (rand() - 0.5) * 8)));

    const bbHigh = Math.min(100, Math.max(66, Math.round(sleepScore + 6 + (rand() - 0.4) * 10)));
    const bbLow = Math.max(8, Math.round(14 + rand() * 22));
    const bbEnd = offset === 0 ? Math.max(bbLow + 12, Math.round(bbHigh - 28)) : bbLow + Math.round(rand() * 8);
    const stressAvg = Math.round(22 + rand() * 22);
    const readiness = Math.min(98, Math.max(36, Math.round(sleepScore * 0.55 + (hrv / 75) * 32 + (rand() - 0.5) * 10)));

    let dayActDist = 0;
    let dayActCals = 0;
    let dayIntMin = 0;

    if (hasActivity) {
      // Pick weighted sport
      const r = rand();
      const tpl =
        r < 0.46
          ? ACTIVITY_TEMPLATES[0]
          : r < 0.74
          ? ACTIVITY_TEMPLATES[1]
          : r < 0.85
          ? ACTIVITY_TEMPLATES[2]
          : r < 0.94
          ? ACTIVITY_TEMPLATES[3]
          : ACTIVITY_TEMPLATES[4];

      const name = tpl.names[Math.floor(rand() * tpl.names.length)];
      const distKm = tpl.dist[1] > 0 ? +(tpl.dist[0] + rand() * (tpl.dist[1] - tpl.dist[0])).toFixed(2) : 0;
      const speedKmh = tpl.speed[1] > 0 ? +(tpl.speed[0] + rand() * (tpl.speed[1] - tpl.speed[0])).toFixed(2) : 0;
      const durationSec =
        distKm > 0 && speedKmh > 0
          ? Math.round((distKm / speedKmh) * 3600)
          : Math.round((42 + rand() * 28) * 60);
      const avgHr = Math.round(tpl.hr[0] + rand() * (tpl.hr[1] - tpl.hr[0]));
      const maxHr = Math.min(194, avgHr + Math.round(14 + rand() * 14));
      const elevM = tpl.elev[1] > 0 ? Math.round(tpl.elev[0] + rand() * (tpl.elev[1] - tpl.elev[0])) : 0;
      const calories = Math.round((durationSec / 60) * (avgHr > 150 ? 12.6 : avgHr > 135 ? 10.4 : 7.8));
      const avgPowerW =
        tpl.sport === "cycling"
          ? Math.round(185 + rand() * 75)
          : tpl.sport === "running"
          ? Math.round(255 + rand() * 70)
          : null;
      const avgCadence =
        tpl.sport === "running"
          ? Math.round(170 + rand() * 12)
          : tpl.sport === "cycling"
          ? Math.round(82 + rand() * 12)
          : null;
      const aeroTE = +(2.1 + rand() * 2.3).toFixed(1);
      const anaeroTE = +(0.2 + rand() * 2.1).toFixed(1);
      const load = Math.round(45 + (durationSec / 60) * (avgHr / 145) * 1.45);

      // HR Zones distribution (normalized to exactly 100%)
      const rawZ = [6 + rand() * 10, 22 + rand() * 20, 24 + rand() * 18, 14 + rand() * 18, 4 + rand() * 10];
      const rawSum = rawZ.reduce((s, v) => s + v, 0);
      const normZ = rawZ.map((v) => Math.round((v / rawSum) * 100));
      normZ[2] += 100 - normZ.reduce((s, v) => s + v, 0);
      const [z1, z2, z3, z4, z5] = normZ;
      const hrZones = [
        { zone: "Z1 Zahřátí", pct: z1, color: "#64748b" },
        { zone: "Z2 Lehká", pct: z2, color: "#38bdf8" },
        { zone: "Z3 Aerobní", pct: z3, color: "#10b981" },
        { zone: "Z4 Prahová", pct: z4, color: "#f59e0b" },
        { zone: "Z5 Maximum", pct: z5, color: "#ef4444" },
      ];

      // Laps (per 1 km for running, per 5 km for cycling)
      const laps = [];
      if (distKm > 0 && (tpl.sport === "running" || tpl.sport === "cycling")) {
        const lapUnit = tpl.sport === "running" ? 1 : 5;
        const lapCount = Math.min(12, Math.max(2, Math.floor(distKm / lapUnit)));
        const avgLapSec = Math.round((durationSec / distKm) * lapUnit);
        for (let l = 1; l <= lapCount; l++) {
          laps.push({
            index: l,
            distanceKm: lapUnit,
            durationSec: Math.max(120, Math.round(avgLapSec + (rand() - 0.5) * (avgLapSec * 0.08))),
            avgHr: Math.round(avgHr - 6 + (l / lapCount) * 12 + (rand() - 0.5) * 4),
            avgPowerW: avgPowerW ? Math.round(avgPowerW + (rand() - 0.5) * 24) : null,
          });
        }
      }

      const startHour = isWeekend ? 9 : 17;
      const track = distKm > 0 && tpl.sport !== "swimming" ? buildLoopTrack(rand, distKm, avgHr, 240) : [];

      activities.push({
        id: `demo-${actCounter++}`,
        name,
        sport: tpl.sport,
        date: ds,
        startTime: `${ds}T${String(startHour).padStart(2, "0")}:${String(Math.floor(rand() * 50)).padStart(2, "0")}:00`,
        distanceKm: distKm,
        durationSec,
        elevationGainM: elevM,
        avgHr,
        maxHr,
        calories,
        avgPowerW,
        avgCadence,
        avgSpeedKmh: speedKmh || null,
        aerobicTE: aeroTE,
        anaerobicTE: anaeroTE,
        trainingLoad: load,
        location: tpl.loc,
        source: "demo",
        laps,
        hrZones,
        track,
      });

      dayActDist += distKm;
      dayActCals += calories;
      dayIntMin += Math.round((durationSec / 60) * 1.4);
    }

    vo2 = +(vo2 + (rand() - 0.46) * 0.08).toFixed(1);
    const steps = Math.round(5200 + rand() * 5800 + (dayActDist > 0 && dayActDist < 25 ? dayActDist * 750 : 0));
    const curves = offset < 14 ? buildIntradayCurves(rand, restingHr, bbHigh, bbLow, stressAvg) : null;

    dailySummaries[ds] = {
      date: ds,
      steps,
      stepsGoal: 10000,
      distanceKm: +(steps * 0.00078 + dayActDist * 0.4).toFixed(2),
      activeCalories: Math.round(320 + rand() * 240 + dayActCals),
      totalCalories: Math.round(2120 + rand() * 240 + dayActCals),
      floors: Math.round(6 + rand() * 14),
      intensityMinutes: Math.round(12 + rand() * 20 + dayIntMin),
      restingHr,
      minHr: restingHr - 3,
      maxHr: hasActivity ? Math.round(158 + rand() * 26) : Math.round(112 + rand() * 22),
      stressAvg,
      stressMax: Math.min(96, stressAvg + Math.round(28 + rand() * 26)),
      bodyBatteryHigh: bbHigh,
      bodyBatteryLow: bbLow,
      bodyBatteryEnd: bbEnd,
      bodyBatteryCharged: Math.max(18, bbHigh - bbLow - Math.round(rand() * 8)),
      bodyBatteryDrained: Math.max(20, bbHigh - bbEnd),
      hrv,
      hrvStatus: hrv >= 55 ? "Vyvážené" : hrv >= 47 ? "Mírně snížené" : "Nízké",
      trainingReadiness: readiness,
      readinessLevel: readiness >= 75 ? "Vysoká" : readiness >= 55 ? "Střední" : "Nízká",
      vo2Max: Math.round(vo2),
      sleep: {
        totalSec: totalSleep,
        deepSec,
        lightSec,
        remSec,
        awakeSec,
        score: sleepScore,
        start: `${ds}T23:12:00`,
        end: `${ds}T06:48:00`,
        avgSpO2: +(95.8 + rand() * 2.1).toFixed(1),
        avgRespiration: +(13.4 + rand() * 1.6).toFixed(1),
      },
      bodyBatteryCurve: curves ? curves.bb : [],
      stressCurve: curves ? curves.stress : [],
      hrCurve: curves ? curves.hr : [],
      source: "demo",
    };
  }

  activities.sort((a, b) => b.startTime.localeCompare(a.startTime));

  return {
    mode: "demo",
    profile: {
      name: "Jan Novák",
      vo2Max: Math.round(vo2),
      restingHrBaseline: 49,
      hrvBaseline: [54, 72],
    },
    dailySummaries,
    activities,
    meta: {
      sources: ["demo"],
      lastSyncAt: null,
      lastImportAt: null,
    },
  };
}
