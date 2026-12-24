import { ringGaugeSVG, areaCurveSVG, stressBarsSVG, barChartSVG, routeMapSVG } from "./charts.js";

const SPORT_META = {
  running: { label: "Běh", short: "BĚH", cls: "sport-running", color: "#38BDF8" },
  cycling: { label: "Cyklistika", short: "KOLO", cls: "sport-cycling", color: "#10B981" },
  swimming: { label: "Plavání", short: "PLAV", cls: "sport-swimming", color: "#22D3EE" },
  strength: { label: "Posilovna", short: "SÍLA", cls: "sport-strength", color: "#F59E0B" },
  hiking: { label: "Turistika", short: "TÚRA", cls: "sport-hiking", color: "#A3E635" },
  walking: { label: "Chůze", short: "CHŮZ", cls: "sport-walking", color: "#94A3B8" },
  skiing: { label: "Lyže / Běžky", short: "LYŽE", cls: "sport-skiing", color: "#7DD3FC" },
  paddling: { label: "Kajak / Voda", short: "VODA", cls: "sport-paddling", color: "#0EA5E9" },
  climbing: { label: "Lezení", short: "LEZ", cls: "sport-climbing", color: "#FB923C" },
  yoga: { label: "Jóga", short: "JÓGA", cls: "sport-yoga", color: "#2DD4BF" },
  other: { label: "Ostatní", short: "AKT", cls: "sport-other", color: "#94A3B8" },
};

export function sportInfo(sport) {
  return SPORT_META[sport] || SPORT_META.other;
}

export function fmtDuration(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

export function fmtSleepDuration(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

export function fmtPaceOrSpeed(act) {
  if (!act.distanceKm || !act.durationSec) return "—";
  if (act.sport === "running" || act.sport === "walking" || act.sport === "hiking") {
    const secPerKm = act.durationSec / act.distanceKm;
    const min = Math.floor(secPerKm / 60);
    const sec = Math.round(secPerKm % 60);
    return `${min}:${String(sec).padStart(2, "0")} /km`;
  }
  if (act.sport === "swimming") {
    const secPer100 = act.durationSec / (act.distanceKm * 10);
    const min = Math.floor(secPer100 / 60);
    const sec = Math.round(secPer100 % 60);
    return `${min}:${String(sec).padStart(2, "0")} /100m`;
  }
  const kmh = act.avgSpeedKmh || (act.distanceKm / (act.durationSec / 3600));
  return `${kmh.toFixed(1)} km/h`;
}

export function fmtCzechDate(isoDate) {
  if (!isoDate) return "";
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString("cs-CZ", { weekday: "short", day: "numeric", month: "long", year: "numeric" });
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function activityRowHtml(act) {
  const sp = sportInfo(act.sport);
  return `
    <div class="activity-row" data-activity-id="${escapeHtml(act.id)}">
      <div class="sport-badge ${sp.cls}">${sp.short}</div>
      <div style="min-width:0">
        <div class="act-name">${escapeHtml(act.name)}</div>
        <div class="act-meta">${fmtCzechDate(act.date)}${act.location ? " · " + escapeHtml(act.location) : ""}</div>
      </div>
      <div>
        <div class="act-cell-val">${act.distanceKm > 0 ? act.distanceKm.toFixed(2) + " km" : "—"}</div>
        <div class="act-cell-lbl">Vzdálenost</div>
      </div>
      <div class="hide-mobile">
        <div class="act-cell-val">${fmtDuration(act.durationSec)}</div>
        <div class="act-cell-lbl">Čas</div>
      </div>
      <div class="hide-mobile">
        <div class="act-cell-val">${fmtPaceOrSpeed(act)}</div>
        <div class="act-cell-lbl">${act.sport === "cycling" ? "Rychlost" : "Tempo"}</div>
      </div>
      <div class="hide-mobile">
        <div class="act-cell-val">${act.avgHr ? act.avgHr + " bpm" : "—"}</div>
        <div class="act-cell-lbl">Prům. tep</div>
      </div>
      <div style="color:#64748b;text-align:right">›</div>
    </div>
  `;
}

/* ===========================
 * VIEW 1: MŮJ DEN (MY DAY)
 * =========================== */
export function renderMyDay(state) {
  const dates = Object.keys(state.data.dailySummaries || {}).sort();
  if (!dates.length) {
    return `<div class="card"><p>Zatím nejsou k dispozici žádná denní data. Přepni do sekce <strong>Sync &amp; Import</strong>.</p></div>`;
  }
  const activeDate = state.selectedDate && state.data.dailySummaries[state.selectedDate]
    ? state.selectedDate
    : dates[dates.length - 1];
  const idx = dates.indexOf(activeDate);
  const day = state.data.dailySummaries[activeDate];
  const dayActivities = (state.data.activities || []).filter((a) => a.date === activeDate);
  const recentActivities = (state.data.activities || []).slice(0, 5);

  // Recent 7-day HRV & Steps context
  const last7 = dates.slice(Math.max(0, idx - 6), idx + 1).map((d) => state.data.dailySummaries[d]);
  const hrvSeries = last7.map((d) => d.hrv).filter((v) => v != null);
  const weeklyIntMin = last7.reduce((s, d) => s + (d.intensityMinutes || 0), 0);

  const sleep = day.sleep || null;
  const totalSleep = sleep ? sleep.totalSec : 0;
  const deepPct = totalSleep ? (sleep.deepSec / totalSleep) * 100 : 0;
  const lightPct = totalSleep ? (sleep.lightSec / totalSleep) * 100 : 0;
  const remPct = totalSleep ? (sleep.remSec / totalSleep) * 100 : 0;
  const awakePct = totalSleep ? Math.min(18, (sleep.awakeSec / (totalSleep + (sleep.awakeSec || 0))) * 100) : 0;

  const bbCurve = (day.bodyBatteryCurve || []).map((p) => p.val);
  const stressCurve = (day.stressCurve || []).map((p) => p.val);
  const hrCurve = (day.hrCurve || []).map((p) => p.val);

  const readinessScore = day.trainingReadiness ?? (sleep?.score ? Math.min(95, Math.round(sleep.score * 0.92)) : null);
  const readinessBadge =
    readinessScore == null ? "" : readinessScore >= 75 ? "good" : readinessScore >= 55 ? "info" : "warn";
  const readinessText =
    day.readinessLevel || (readinessScore >= 75 ? "Připraven" : readinessScore >= 55 ? "Střední" : "Regeneruj");

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Můj den</h1>
        <p class="page-subtitle">Denní přehled zdraví, regenerace a tréninku</p>
      </div>
      <div class="date-stepper">
        <button id="day-prev" ${idx <= 0 ? "disabled" : ""} title="Předchozí den">‹</button>
        <div class="date-label">${fmtCzechDate(activeDate)}</div>
        <button id="day-next" ${idx >= dates.length - 1 ? "disabled" : ""} title="Následující den">›</button>
      </div>
    </div>

    <div class="grid-myday">
      <!-- Body Battery -->
      <section class="card card-interactive span-4">
        <div class="card-header">
          <div class="card-title-group">
            <span class="card-dot" style="background:var(--bb-cyan)"></span>
            <h2 class="card-title">Body Battery</h2>
          </div>
          <span class="card-badge info">Energie</span>
        </div>
        <div class="metric-row">
          ${ringGaugeSVG({
            value: day.bodyBatteryEnd ?? day.bodyBatteryHigh ?? 0,
            max: 100,
            color: "#00D2FF",
            size: 88,
            subText: "/ 100",
          })}
          <div>
            <div class="metric-big">${day.bodyBatteryEnd ?? "—"}</div>
            <div style="font-size:12px;color:var(--text-secondary);margin-top:4px">
              Nabití <strong style="color:#34d399">+${day.bodyBatteryCharged ?? "—"}</strong> · Vybití <strong style="color:#fb923c">-${day.bodyBatteryDrained ?? "—"}</strong>
            </div>
          </div>
        </div>
        <div class="chart-wrap">
          ${
            bbCurve.length >= 2
              ? areaCurveSVG(bbCurve, { color: "#00D2FF", height: 74, minY: 0, maxY: 100 })
              : `<div style="height:46px;display:flex;align-items:center;color:var(--text-muted);font-size:12px">Denní maximum ${day.bodyBatteryHigh ?? "—"} · minimum ${day.bodyBatteryLow ?? "—"}</div>`
          }
          ${bbCurve.length >= 2 ? `<div class="chart-axis-labels"><span>00:00</span><span>12:00</span><span>23:00</span></div>` : ""}
        </div>
      </section>

      <!-- Sleep -->
      <section class="card card-interactive span-4">
        <div class="card-header">
          <div class="card-title-group">
            <span class="card-dot" style="background:var(--sleep-light)"></span>
            <h2 class="card-title">Spánek</h2>
          </div>
          <span class="card-badge ${sleep?.score >= 80 ? "good" : "info"}">${sleep?.score ? "Skóre " + sleep.score : "Přehled"}</span>
        </div>
        <div class="metric-row">
          ${ringGaugeSVG({
            value: sleep?.score ?? 0,
            max: 100,
            color: "#38BDF8",
            size: 88,
            centerText: sleep?.score ?? "—",
            subText: "skóre",
          })}
          <div>
            <div class="metric-big">${sleep ? fmtSleepDuration(sleep.totalSec) : "—"}</div>
            <div style="font-size:12px;color:var(--text-secondary);margin-top:4px">
              ${sleep?.avgSpO2 ? `SpO2 ${sleep.avgSpO2}%` : ""}${sleep?.avgRespiration ? ` · ${sleep.avgRespiration} dech/m` : ""}
            </div>
          </div>
        </div>
        <div class="sleep-bar" title="Fáze spánku">
          <div style="width:${deepPct.toFixed(1)}%;background:var(--sleep-deep)"></div>
          <div style="width:${lightPct.toFixed(1)}%;background:var(--sleep-light)"></div>
          <div style="width:${remPct.toFixed(1)}%;background:var(--sleep-rem)"></div>
          <div style="width:${awakePct.toFixed(1)}%;background:var(--sleep-awake)"></div>
        </div>
        <div class="sleep-legend">
          <span class="legend-item"><span class="legend-swatch" style="background:var(--sleep-deep)"></span>Hluboký ${sleep ? fmtSleepDuration(sleep.deepSec) : "—"}</span>
          <span class="legend-item"><span class="legend-swatch" style="background:var(--sleep-light)"></span>Lehký ${sleep ? fmtSleepDuration(sleep.lightSec) : "—"}</span>
          <span class="legend-item"><span class="legend-swatch" style="background:var(--sleep-rem)"></span>REM ${sleep ? fmtSleepDuration(sleep.remSec) : "—"}</span>
          <span class="legend-item"><span class="legend-swatch" style="background:var(--sleep-awake)"></span>Bdění ${sleep ? fmtSleepDuration(sleep.awakeSec) : "—"}</span>
        </div>
      </section>

      <!-- Training Readiness & HRV -->
      <section class="card card-interactive span-4">
        <div class="card-header">
          <div class="card-title-group">
            <span class="card-dot" style="background:var(--readiness-green)"></span>
            <h2 class="card-title">Připravenost &amp; HRV</h2>
          </div>
          <span class="card-badge ${readinessBadge}">${readinessText}</span>
        </div>
        <div class="metric-row">
          ${ringGaugeSVG({
            value: readinessScore ?? 0,
            max: 100,
            color: "#10B981",
            size: 88,
            centerText: readinessScore ?? "—",
            subText: "ready",
          })}
          <div>
            <div class="metric-big">${day.hrv ?? "—"}<span class="metric-unit">ms HRV</span></div>
            <div style="font-size:12px;color:var(--text-secondary);margin-top:4px">
              Stav: <strong>${day.hrvStatus || "Vyvážené"}</strong> · <span style="white-space:nowrap">VO2 Max <strong>${day.vo2Max || state.data.profile?.vo2Max || "—"}</strong></span>
            </div>
          </div>
        </div>
        <div class="chart-wrap">
          ${
            hrvSeries.length >= 2
              ? areaCurveSVG(hrvSeries, {
                  color: "#10B981",
                  height: 74,
                  minY: Math.min(...hrvSeries, 40) - 5,
                  maxY: Math.max(...hrvSeries, 80) + 5,
                  baselineBand: state.data.profile?.hrvBaseline || [54, 72],
                })
              : ""
          }
          ${hrvSeries.length >= 2 ? `<div class="chart-axis-labels"><span>Před 7 dny</span><span>Baseline zóna</span><span>Dnes</span></div>` : ""}
        </div>
      </section>

      <!-- Heart Rate -->
      <section class="card card-interactive span-4">
        <div class="card-header">
          <div class="card-title-group">
            <span class="card-dot" style="background:var(--hr-red)"></span>
            <h2 class="card-title">Tepová frekvence</h2>
          </div>
          <span class="card-badge">Klidová</span>
        </div>
        <div class="metric-big">${day.restingHr ?? "—"}<span class="metric-unit">bpm</span></div>
        <div class="chart-wrap">
          ${
            hrCurve.length >= 2
              ? areaCurveSVG(hrCurve, { color: "#EF4444", height: 78, minY: 40, maxY: Math.max(175, ...hrCurve) })
              : `<div style="height:40px;display:flex;align-items:center;color:var(--text-muted);font-size:12px">Min ${day.minHr ?? "—"} · Max ${day.maxHr ?? "—"} bpm</div>`
          }
        </div>
        <div class="mini-stats">
          <div><div class="mini-stat-label">Klidový</div><div class="mini-stat-val">${day.restingHr ?? "—"}</div></div>
          <div><div class="mini-stat-label">Minimum</div><div class="mini-stat-val">${day.minHr ?? "—"}</div></div>
          <div><div class="mini-stat-label">Maximum</div><div class="mini-stat-val">${day.maxHr ?? "—"}</div></div>
        </div>
      </section>

      <!-- Stress -->
      <section class="card card-interactive span-4">
        <div class="card-header">
          <div class="card-title-group">
            <span class="card-dot" style="background:var(--stress-amber)"></span>
            <h2 class="card-title">Celodenní stres</h2>
          </div>
          <span class="card-badge ${(day.stressAvg || 0) <= 30 ? "good" : "warn"}">Průměr ${day.stressAvg ?? "—"}</span>
        </div>
        <div class="metric-big">${day.stressAvg ?? "—"}<span class="metric-unit">/ 100</span></div>
        <div class="chart-wrap">
          ${stressBarsSVG(stressCurve, { height: 78 })}
        </div>
        <div class="mini-stats">
          <div><div class="mini-stat-label">Průměr</div><div class="mini-stat-val">${day.stressAvg ?? "—"}</div></div>
          <div><div class="mini-stat-label">Maximum</div><div class="mini-stat-val">${day.stressMax ?? "—"}</div></div>
          <div><div class="mini-stat-label">Stav</div><div class="mini-stat-val">${(day.stressAvg || 0) < 30 ? "Nízký" : (day.stressAvg || 0) < 50 ? "Střední" : "Vyšší"}</div></div>
        </div>
      </section>

      <!-- Steps & Intensity Minutes -->
      <section class="card card-interactive span-4">
        <div class="card-header">
          <div class="card-title-group">
            <span class="card-dot" style="background:var(--garmin-blue)"></span>
            <h2 class="card-title">Kroky &amp; Pohyb</h2>
          </div>
          <span class="card-badge info">Cíl ${(day.stepsGoal || 10000).toLocaleString("cs-CZ")}</span>
        </div>
        <div class="metric-row">
          ${ringGaugeSVG({
            value: day.steps || 0,
            max: day.stepsGoal || 10000,
            color: "#00A7E1",
            size: 88,
            centerText: `${Math.round(((day.steps || 0) / (day.stepsGoal || 10000)) * 100)}%`,
            subText: "cíle",
          })}
          <div>
            <div class="metric-big">${(day.steps || 0).toLocaleString("cs-CZ")}</div>
            <div style="font-size:12px;color:var(--text-secondary);margin-top:4px">
              ${day.distanceKm ? day.distanceKm.toFixed(1) + " km" : "—"} · ${day.floors ?? 0} pater
            </div>
          </div>
        </div>
        <div class="mini-stats">
          <div><div class="mini-stat-label">Aktivní kcal</div><div class="mini-stat-val">${(day.activeCalories || 0).toLocaleString("cs-CZ")}</div></div>
          <div><div class="mini-stat-label">Intenz. min</div><div class="mini-stat-val">${day.intensityMinutes || 0} m</div></div>
          <div><div class="mini-stat-label">Týden (cíl 150)</div><div class="mini-stat-val">${weeklyIntMin} m</div></div>
        </div>
      </section>

      <!-- Day / Recent Activities -->
      <section class="card span-12">
        <div class="card-header">
          <div class="card-title-group">
            <span class="card-dot" style="background:var(--garmin-blue)"></span>
            <h2 class="card-title">${dayActivities.length ? "Aktivity vybraného dne" : "Poslední aktivity"}</h2>
          </div>
          <button class="btn btn-secondary" id="goto-all-activities" style="padding:6px 12px;font-size:12px">Zobrazit všechny</button>
        </div>
        <div class="activity-list">
          ${(dayActivities.length ? dayActivities : recentActivities).map(activityRowHtml).join("") || `<p style="color:var(--text-muted)">Zatím žádné aktivity.</p>`}
        </div>
      </section>
    </div>
  `;
}

/* ===========================
 * VIEW 2: AKTIVITY (ACTIVITIES)
 * =========================== */
export function renderActivities(state) {
  const all = state.data.activities || [];
  const sportFilter = state.filters.sport || "all";
  const query = (state.filters.query || "").trim().toLowerCase();
  const sortBy = state.filters.sortBy || "date";

  let filtered = all.filter((a) => {
    if (sportFilter !== "all" && a.sport !== sportFilter) return false;
    if (query && !`${a.name} ${a.location} ${sportInfo(a.sport).label}`.toLowerCase().includes(query)) return false;
    return true;
  });

  filtered = [...filtered].sort((a, b) => {
    if (sortBy === "distance") return (b.distanceKm || 0) - (a.distanceKm || 0);
    if (sortBy === "duration") return (b.durationSec || 0) - (a.durationSec || 0);
    if (sortBy === "elevation") return (b.elevationGainM || 0) - (a.elevationGainM || 0);
    return (b.startTime || b.date || "").localeCompare(a.startTime || a.date || "");
  });

  const totKm = filtered.reduce((s, a) => s + (a.distanceKm || 0), 0);
  const totSec = filtered.reduce((s, a) => s + (a.durationSec || 0), 0);
  const totElev = filtered.reduce((s, a) => s + (a.elevationGainM || 0), 0);

  const presentSports = [...new Set(all.map((a) => a.sport).filter(Boolean))];
  const preferredOrder = ["running", "cycling", "skiing", "paddling", "strength", "climbing", "yoga", "hiking", "walking", "swimming", "other"];
  const orderedSports = preferredOrder.filter((s) => presentSports.includes(s));
  const sportTabs = [["all", "Vše"], ...orderedSports.map((s) => [s, sportInfo(s).label])];

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Aktivity</h1>
        <p class="page-subtitle">Kompletní tréninkový deník s filtrováním a detailem každé aktivity</p>
      </div>
    </div>

    <div class="summary-strip">
      <div class="summary-tile">
        <div class="summary-tile-label">Počet aktivit</div>
        <div class="summary-tile-val">${filtered.length}</div>
      </div>
      <div class="summary-tile">
        <div class="summary-tile-label">Celková vzdálenost</div>
        <div class="summary-tile-val">${totKm.toFixed(1)} <span class="metric-unit">km</span></div>
      </div>
      <div class="summary-tile">
        <div class="summary-tile-label">Celkový čas</div>
        <div class="summary-tile-val">${(totSec / 3600).toFixed(1)} <span class="metric-unit">hod</span></div>
      </div>
      <div class="summary-tile">
        <div class="summary-tile-label">Nastoupané metry</div>
        <div class="summary-tile-val">${totElev.toLocaleString("cs-CZ")} <span class="metric-unit">m</span></div>
      </div>
    </div>

    <div class="toolbar">
      <div class="chip-group">
        ${sportTabs
          .map(
            ([key, label]) =>
              `<button class="chip ${sportFilter === key ? "active" : ""}" data-sport-filter="${key}">${label}</button>`
          )
          .join("")}
      </div>
      <input id="act-search" class="input" type="search" placeholder="Hledat název nebo místo…" value="${escapeHtml(state.filters.query || "")}" style="margin-left:auto;min-width:210px" />
      <select id="act-sort" class="select">
        <option value="date" ${sortBy === "date" ? "selected" : ""}>Seřadit: Nejnovější</option>
        <option value="distance" ${sortBy === "distance" ? "selected" : ""}>Seřadit: Vzdálenost</option>
        <option value="duration" ${sortBy === "duration" ? "selected" : ""}>Seřadit: Doba trvání</option>
        <option value="elevation" ${sortBy === "elevation" ? "selected" : ""}>Seřadit: Převýšení</option>
      </select>
    </div>

    <div class="card">
      <div class="activity-list">
        ${filtered.slice(0, 80).map(activityRowHtml).join("") || `<p style="color:var(--text-muted);text-align:center;padding:24px 0">Žádná aktivita neodpovídá filtru.</p>`}
      </div>
    </div>
  `;
}

/* ===========================
 * VIEW 3: TRENDY A STATISTIKY
 * =========================== */
export function renderTrends(state) {
  const rangeDays = state.trendsRange || 30;
  const allDates = Object.keys(state.data.dailySummaries || {}).sort();
  const sliceDates = rangeDays === 9999 ? allDates : allDates.slice(-rangeDays);
  const days = sliceDates.map((d) => state.data.dailySummaries[d]);
  const minDate = sliceDates[0] || "";
  const acts = (state.data.activities || []).filter((a) => !minDate || a.date >= minDate);

  // Weekly volume bars (up to 12 weeks)
  const weekBuckets = {};
  for (const a of acts) {
    const dt = new Date(a.date + "T12:00:00");
    const dayNum = (dt.getDay() + 6) % 7;
    dt.setDate(dt.getDate() - dayNum);
    const wk = dt.toISOString().slice(5, 10);
    weekBuckets[wk] = (weekBuckets[wk] || 0) + (a.distanceKm || 0);
  }
  const weekItems = Object.entries(weekBuckets)
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-12)
    .map(([label, value]) => ({ label, value: +value.toFixed(1) }));

  // Averages
  const avgSteps = days.length ? Math.round(days.reduce((s, d) => s + (d.steps || 0), 0) / days.length) : 0;
  const rhrDays = days.filter((d) => d.restingHr);
  const avgRhr = rhrDays.length ? Math.round(rhrDays.reduce((s, d) => s + d.restingHr, 0) / rhrDays.length) : 0;
  const sleepDays = days.filter((d) => d.sleep?.totalSec);
  const avgSleep = sleepDays.length ? Math.round(sleepDays.reduce((s, d) => s + d.sleep.totalSec, 0) / sleepDays.length) : 0;
  const hrvDays = days.filter((d) => d.hrv);
  const avgHrv = hrvDays.length ? Math.round(hrvDays.reduce((s, d) => s + d.hrv, 0) / hrvDays.length) : 0;

  // Sport breakdown
  const sportCounts = {};
  for (const a of acts) {
    const entry = sportCounts[a.sport] || { count: 0, km: 0, sec: 0 };
    entry.count += 1;
    entry.km += a.distanceKm || 0;
    entry.sec += a.durationSec || 0;
    sportCounts[a.sport] = entry;
  }
  const sportBreakdown = Object.entries(sportCounts).sort((a, b) => b[1].sec - a[1].sec);
  const maxSportSec = Math.max(1, ...sportBreakdown.map(([, v]) => v.sec));

  // 91-day activity heatmap (13 weeks x 7 days)
  const actLoadByDate = {};
  for (const a of state.data.activities || []) {
    actLoadByDate[a.date] = (actLoadByDate[a.date] || 0) + (a.durationSec || 0) / 60;
  }
  const last91 = allDates.slice(-91);
  const heatmapCols = [];
  for (let i = 0; i < last91.length; i += 7) {
    heatmapCols.push(last91.slice(i, i + 7));
  }

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Trendy a statistiky</h1>
        <p class="page-subtitle">Dlouhodobý vývoj tréninkového objemu, spánku, HRV a klidového tepu</p>
      </div>
      <div class="chip-group">
        ${[
          [7, "7 dní"],
          [30, "30 dní"],
          [90, "90 dní"],
          [9999, "Vše"],
        ]
          .map(
            ([val, lbl]) =>
              `<button class="chip ${rangeDays === val ? "active" : ""}" data-trends-range="${val}">${lbl}</button>`
          )
          .join("")}
      </div>
    </div>

    <div class="summary-strip">
      <div class="summary-tile">
        <div class="summary-tile-label">Prům. kroky / den</div>
        <div class="summary-tile-val">${avgSteps.toLocaleString("cs-CZ")}</div>
      </div>
      <div class="summary-tile">
        <div class="summary-tile-label">Prům. spánek</div>
        <div class="summary-tile-val">${avgSleep ? fmtSleepDuration(avgSleep) : "—"}</div>
      </div>
      <div class="summary-tile">
        <div class="summary-tile-label">Prům. klidový tep</div>
        <div class="summary-tile-val">${avgRhr || "—"} <span class="metric-unit">bpm</span></div>
      </div>
      <div class="summary-tile">
        <div class="summary-tile-label">Prům. HRV</div>
        <div class="summary-tile-val">${avgHrv || "—"} <span class="metric-unit">ms</span></div>
      </div>
    </div>

    <div class="grid-myday">
      <section class="card span-8">
        <div class="card-header">
          <div class="card-title-group">
            <span class="card-dot" style="background:var(--garmin-blue)"></span>
            <h2 class="card-title">Týdenní objem (km)</h2>
          </div>
          <span class="card-badge info">${acts.length} aktivit</span>
        </div>
        <div class="chart-wrap">
          ${barChartSVG(weekItems, { height: 155, color: "#00A7E1", unit: "" })}
        </div>
      </section>

      <section class="card span-4">
        <div class="card-header">
          <div class="card-title-group">
            <span class="card-dot" style="background:var(--readiness-green)"></span>
            <h2 class="card-title">Rozložení sportů</h2>
          </div>
        </div>
        ${
          sportBreakdown.length
            ? sportBreakdown
                .map(([sport, stats]) => {
                  const sp = sportInfo(sport);
                  const pct = Math.round((stats.sec / maxSportSec) * 100);
                  return `
                    <div style="margin-bottom:12px">
                      <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px">
                        <span><strong>${sp.label}</strong> (${stats.count}×)</span>
                        <span style="font-family:var(--font-mono);color:var(--text-secondary)">${(stats.sec / 3600).toFixed(1)} h · ${stats.km.toFixed(0)} km</span>
                      </div>
                      <div class="hr-zone-track">
                        <div class="hr-zone-fill" style="width:${pct}%;background:${sp.color}"></div>
                      </div>
                    </div>
                  `;
                })
                .join("")
            : `<p style="color:var(--text-muted)">Žádné aktivity v tomto období.</p>`
        }
      </section>

      <section class="card span-6">
        <div class="card-header">
          <div class="card-title-group">
            <span class="card-dot" style="background:var(--hr-red)"></span>
            <h2 class="card-title">Klidový tep (bpm)</h2>
          </div>
        </div>
        <div class="chart-wrap">
          ${areaCurveSVG(
            rhrDays.map((d) => d.restingHr),
            { color: "#EF4444", height: 110 }
          )}
        </div>
      </section>

      <section class="card span-6">
        <div class="card-header">
          <div class="card-title-group">
            <span class="card-dot" style="background:var(--sleep-light)"></span>
            <h2 class="card-title">Skóre spánku</h2>
          </div>
        </div>
        <div class="chart-wrap">
          ${areaCurveSVG(
            sleepDays.map((d) => d.sleep.score).filter((v) => v != null),
            { color: "#38BDF8", height: 110, minY: 40, maxY: 100 }
          )}
        </div>
      </section>

      <section class="card span-12">
        <div class="card-header">
          <div class="card-title-group">
            <span class="card-dot" style="background:var(--bb-cyan)"></span>
            <h2 class="card-title">Kalendář konzistence (posledních 90 dní)</h2>
          </div>
          <span class="card-badge">Intenzita podle minut tréninku</span>
        </div>
        <div class="heatmap-grid">
          ${heatmapCols
            .map(
              (col) => `
              <div class="heatmap-col">
                ${col
                  .map((ds) => {
                    const mins = actLoadByDate[ds] || 0;
                    const lvl = mins === 0 ? "" : mins < 35 ? "lvl-1" : mins < 65 ? "lvl-2" : mins < 100 ? "lvl-3" : "lvl-4";
                    return `<div class="heatmap-cell ${lvl}" title="${ds}: ${Math.round(mins)} min aktivit"></div>`;
                  })
                  .join("")}
              </div>
            `
            )
            .join("")}
        </div>
      </section>
    </div>
  `;
}

/* ===========================
 * VIEW 4: SYNC & IMPORT
 * =========================== */
export function renderSync(state) {
  const st = state.backendStatus || {};
  const hasLib = Boolean(st.garminconnectInstalled);
  const loggedIn = Boolean(st.garminSessionActive);
  const mfaPending = Boolean(state.mfaPending);

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Synchronizace &amp; Import dat</h1>
        <p class="page-subtitle">Napoj přímo Garmin Connect pro aktuální dny a doplň letitou historii z Garmin ZIP exportu</p>
      </div>
    </div>

    <div class="sync-grid">
      <!-- Card 1: Direct Garmin Connect -->
      <section class="card">
        <div class="card-header">
          <div class="card-title-group">
            <span class="card-dot" style="background:var(--readiness-green)"></span>
            <h2 class="card-title">1. Přímý Garmin Connect Sync</h2>
          </div>
          <span class="card-badge ${loggedIn ? "good" : "info"}">${loggedIn ? "Připojeno" : "Live API"}</span>
        </div>

        ${
          !hasLib
            ? `
            <div class="notice-box warn">
              V tomto sandbox prostředí není doinstalovaná knihovna <span class="code-inline">garminconnect</span> (nemá přístup na PyPI).<br/>
              Až aplikaci spustíš u sebe s internetem, stačí jednou spustit:<br/>
              <span class="code-inline">pip install -r backend/requirements.txt</span><br/>
              Poté bude přímé přihlášení a synchronizace okamžitě aktivní.
            </div>
          `
            : `
            <div class="notice-box ok">
              Knihovna <span class="code-inline">garminconnect</span> je připravena. Přihlašovací údaje zůstávají pouze na tvém lokálním backendu a uloží se jen OAuth token.
            </div>
          `
        }

        ${
          loggedIn
            ? `
            <div class="form-group">
              <label class="form-label" for="sync-days">Počet dnů ke stažení z Garmin Connect</label>
              <select id="sync-days" class="select">
                <option value="7">Posledních 7 dní (rychlý sync + intradenní křivky)</option>
                <option value="14" selected>Posledních 14 dní</option>
                <option value="30">Posledních 30 dní</option>
                <option value="60">Posledních 60 dní</option>
              </select>
            </div>
            <div style="display:flex;gap:10px;flex-wrap:wrap">
              <button id="btn-garmin-sync" class="btn btn-primary">Synchronizovat nyní</button>
              <button id="btn-garmin-logout" class="btn btn-danger">Odpojit Garmin účet</button>
            </div>
          `
            : `
            <form id="garmin-login-form">
              <div class="form-group">
                <label class="form-label" for="garmin-email">Garmin Connect e-mail</label>
                <input id="garmin-email" class="input" type="email" placeholder="jmeno@email.cz" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="garmin-password">Heslo</label>
                <input id="garmin-password" class="input" type="password" placeholder="••••••••" required />
              </div>
              ${
                mfaPending
                  ? `
                  <div class="form-group">
                    <label class="form-label" for="garmin-mfa">2FA / MFA kód (z e-mailu nebo SMS)</label>
                    <input id="garmin-mfa" class="input" type="text" placeholder="123456" required />
                  </div>
                `
                  : ""
              }
              <button type="submit" class="btn btn-primary" ${!hasLib ? "disabled" : ""}>
                ${mfaPending ? "Ověřit 2FA kód" : "Přihlásit k Garmin Connect"}
              </button>
            </form>
          `
        }
      </section>

      <!-- Card 2: Garmin ZIP / JSON / FIT Import -->
      <section class="card">
        <div class="card-header">
          <div class="card-title-group">
            <span class="card-dot" style="background:var(--garmin-blue)"></span>
            <h2 class="card-title">2. Import Garmin Exportu (ZIP / JSON / FIT)</h2>
          </div>
          <span class="card-badge info">Funguje ihned</span>
        </div>

        <div class="notice-box">
          Export získáš oficiálně na <strong>garmin.com → Správa účtu → Správa dat → Exportovat data</strong>.<br/>
          Nahraný archiv se sloučí s případnými živými daty z Garmin Connect bez duplicit. Podporuje plný Garmin <strong>.zip</strong>, JSON soubory (<span class="code-inline">UDSFile</span>, <span class="code-inline">sleepData</span>, <span class="code-inline">summarizedActivities</span>) i surové <strong>.fit</strong> aktivity.
        </div>

        <div id="import-dropzone" class="dropzone">
          <div style="font-size:15px;font-weight:600;margin-bottom:4px">Přetáhni sem Garmin .zip, .json nebo .fit soubory</div>
          <div style="font-size:12px;color:var(--text-muted);margin-bottom:14px">nebo klikni pro výběr z disku</div>
          <input id="import-file-input" type="file" multiple accept=".zip,.json,.fit" style="display:none" />
          <button type="button" id="btn-choose-files" class="btn btn-secondary">Vybrat soubory</button>
        </div>

        <div id="import-result" style="margin-top:12px"></div>
      </section>

      <!-- Card 3: Local Data Status -->
      <section class="card" style="grid-column:1 / -1">
        <div class="card-header">
          <div class="card-title-group">
            <span class="card-dot" style="background:var(--stress-amber)"></span>
            <h2 class="card-title">Stav uložených dat</h2>
          </div>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:14px">
          <div style="font-size:13px;color:var(--text-secondary)">
            Režim: <strong style="color:var(--text-primary)">${state.data.mode === "demo" ? "Demo data (90 dní)" : "Vlastní Garmin data"}</strong> ·
            Dnů v paměti: <strong style="color:var(--text-primary)">${Object.keys(state.data.dailySummaries || {}).length}</strong> ·
            Aktivit: <strong style="color:var(--text-primary)">${(state.data.activities || []).length}</strong>
          </div>
          <button id="btn-reset-demo" class="btn btn-secondary">Obnovit ukázková demo data</button>
        </div>
      </section>
    </div>
  `;
}

/* ===========================
 * MODAL: ACTIVITY DETAIL
 * =========================== */
export function renderActivityDetailBody(act) {
  const hrPoints = (act.track || []).map((p) => p.hr).filter((v) => v != null);
  const altPoints = (act.track || []).map((p) => p.alt).filter((v) => v != null);

  return `
    <div class="detail-kpis">
      <div class="detail-kpi">
        <div class="mini-stat-label">Vzdálenost</div>
        <div class="mini-stat-val" style="font-size:18px">${act.distanceKm > 0 ? act.distanceKm.toFixed(2) + " km" : "—"}</div>
      </div>
      <div class="detail-kpi">
        <div class="mini-stat-label">Čas</div>
        <div class="mini-stat-val" style="font-size:18px">${fmtDuration(act.durationSec)}</div>
      </div>
      <div class="detail-kpi">
        <div class="mini-stat-label">${act.sport === "cycling" ? "Prům. rychlost" : "Prům. tempo"}</div>
        <div class="mini-stat-val" style="font-size:18px">${fmtPaceOrSpeed(act)}</div>
      </div>
      <div class="detail-kpi">
        <div class="mini-stat-label">Prům. / Max tep</div>
        <div class="mini-stat-val" style="font-size:18px">${act.avgHr ?? "—"} / ${act.maxHr ?? "—"}</div>
      </div>
      <div class="detail-kpi">
        <div class="mini-stat-label">Převýšení</div>
        <div class="mini-stat-val">${act.elevationGainM || 0} m</div>
      </div>
      <div class="detail-kpi">
        <div class="mini-stat-label">Kalorie</div>
        <div class="mini-stat-val">${act.calories || 0} kcal</div>
      </div>
      <div class="detail-kpi">
        <div class="mini-stat-label">Výkon / Kadence</div>
        <div class="mini-stat-val">${act.avgPowerW ? act.avgPowerW + " W" : "—"}${act.avgCadence ? " · " + act.avgCadence : ""}</div>
      </div>
      <div class="detail-kpi">
        <div class="mini-stat-label">Tréninkový efekt</div>
        <div class="mini-stat-val">${act.aerobicTE != null ? `Aer ${act.aerobicTE}` : "—"}${act.trainingLoad ? ` · Zátěž ${act.trainingLoad}` : ""}</div>
      </div>
    </div>

    ${
      act.track && act.track.length >= 2
        ? `
        <div class="card" style="padding:14px">
          <div class="card-title" style="margin-bottom:10px">Mapa trasy</div>
          ${routeMapSVG(act.track)}
        </div>
      `
        : ""
    }

    ${
      hrPoints.length >= 2
        ? `
        <div class="card" style="padding:14px">
          <div class="card-title" style="margin-bottom:8px">Průběh tepové frekvence</div>
          ${areaCurveSVG(hrPoints, { color: "#EF4444", height: 96 })}
        </div>
      `
        : ""
    }

    ${
      altPoints.length >= 2
        ? `
        <div class="card" style="padding:14px">
          <div class="card-title" style="margin-bottom:8px">Výškový profil (m n. m.)</div>
          ${areaCurveSVG(altPoints, { color: "#10B981", height: 84 })}
        </div>
      `
        : ""
    }

    ${
      act.hrZones && act.hrZones.length
        ? `
        <div class="card" style="padding:14px">
          <div class="card-title" style="margin-bottom:10px">Zóny tepové frekvence</div>
          ${act.hrZones
            .map(
              (z) => `
              <div class="hr-zone-row">
                <span style="color:var(--text-secondary)">${escapeHtml(z.zone)}</span>
                <div class="hr-zone-track"><div class="hr-zone-fill" style="width:${z.pct}%;background:${z.color}"></div></div>
                <span style="font-family:var(--font-mono);text-align:right">${z.pct}%</span>
              </div>
            `
            )
            .join("")}
        </div>
      `
        : ""
    }

    ${
      act.laps && act.laps.length
        ? `
        <div class="card" style="padding:14px">
          <div class="card-title" style="margin-bottom:10px">Mezičasy (Kola)</div>
          <table class="laps-table">
            <thead>
              <tr><th>Kolo</th><th>Vzdálenost</th><th>Čas</th><th>Tep</th><th>Výkon</th></tr>
            </thead>
            <tbody>
              ${act.laps
                .map(
                  (l) => `
                  <tr>
                    <td>#${l.index}</td>
                    <td>${l.distanceKm} km</td>
                    <td>${fmtDuration(l.durationSec)}</td>
                    <td>${l.avgHr ? l.avgHr + " bpm" : "—"}</td>
                    <td>${l.avgPowerW ? l.avgPowerW + " W" : "—"}</td>
                  </tr>
                `
                )
                .join("")}
            </tbody>
          </table>
        </div>
      `
        : ""
    }
  `;
}
