import { MAP_STYLES } from "./heatmap.js";
import {
  fitnessMultiCurveSVG,
  sportDonutSVG,
  weeklyBarsSVG,
  muscleAnatomySVG,
  ringGaugeSVG,
  areaCurveSVG,
  stressBarsSVG,
  routeMapSVG,
} from "./charts.js";
import {
  DEFAULT_PREFERENCES,
  MUSCLE_LABELS,
  getReferenceDate,
  isoDateOffset,
  computeActivityLoad,
  computeFitnessSeries,
  computeTargetCtlRamp,
  computeSportSplit,
  computeWeeklyLoad,
  computeTrainingZones,
  computeMuscleLoad,
  buildMonthCalendar,
  buildWeeksToRaceStrip,
  computeHealthTrends,
} from "./analytics.js";

const SPORT_META = {
  running: { label: "Běh", short: "BĚH", color: "#38BDF8" },
  cycling: { label: "Cyklistika", short: "KOLO", color: "#34D399" },
  swimming: { label: "Plavání", short: "PLAV", color: "#22D3EE" },
  strength: { label: "Posilovna", short: "SÍLA", color: "#A78BFA" },
  hiking: { label: "Turistika", short: "TÚRA", color: "#A3E635" },
  walking: { label: "Chůze", short: "CHŮZ", color: "#94A3B8" },
  skiing: { label: "Lyže / Běžky", short: "LYŽE", color: "#7DD3FC" },
  paddling: { label: "Kajak / Voda", short: "VODA", color: "#0EA5E9" },
  climbing: { label: "Lezení", short: "LEZ", color: "#FB923C" },
  yoga: { label: "Jóga", short: "JÓGA", color: "#2DD4BF" },
  other: { label: "Ostatní", short: "AKT", color: "#CBD5E1" },
};

const CZECH_MONTHS = [
  "Leden", "Únor", "Březen", "Duben", "Květen", "Červen",
  "Červenec", "Srpen", "Září", "Říjen", "Listopad", "Prosinec",
];

export function sportInfo(sport) {
  return SPORT_META[sport] || SPORT_META.other;
}

export function fmtDuration(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")} h`;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

export function fmtDurationShort(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m} min`;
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
  const kmh = act.avgSpeedKmh || act.distanceKm / (act.durationSec / 3600);
  return `${kmh.toFixed(1)} km/h`;
}

export function fmtCzechDate(isoDate) {
  if (!isoDate) return "";
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString("cs-CZ", { weekday: "short", day: "numeric", month: "long", year: "numeric" });
}

function fmtShortDay(isoDate) {
  if (!isoDate) return "";
  const [, m, d] = isoDate.split("-").map(Number);
  return `${d}. ${m}.`;
}

function fmtHeroEyebrow(refDate, profile) {
  const dateStr = refDate.toLocaleDateString("cs-CZ", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const cap = dateStr.charAt(0).toUpperCase() + dateStr.slice(1);
  const vo2 = profile?.vo2Max ? ` · VO2 Max ${profile.vo2Max}` : "";
  return `${cap} · ${escapeHtml(profile?.name || "Garmin Pulse")}${vo2}`;
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function getPrefs(state) {
  const userPrefs = state.preferences || {};
  return {
    ...DEFAULT_PREFERENCES,
    ...userPrefs,
    races: userPrefs.races?.length ? userPrefs.races : DEFAULT_PREFERENCES.races,
    strengthExercises: userPrefs.strengthExercises?.length
      ? userPrefs.strengthExercises
      : DEFAULT_PREFERENCES.strengthExercises,
  };
}

function sourceTagLabel(state) {
  const sources = state.data.meta?.sources || [];
  if (state.data.mode === "demo") return "Demo data";
  const parts = [];
  if (sources.includes("garmin_live")) parts.push("Garmin Connect");
  if (sources.includes("intervals_icu")) parts.push("Intervals.icu");
  if (sources.includes("garmin_export")) parts.push("Export");
  return parts.length ? parts.join(" + ") : "Garmin";
}

/* ==========================================================================
 * VIEW 1: KONDICE & TRÉNINKY (Video 00:02–00:03 + interactive tooltips + window toggle)
 * ========================================================================== */
export function renderFitness(state) {
  const refDate = getReferenceDate(state.data);
  const activities = state.data.activities || [];
  const winDays = state.fitnessWindow || 60;
  const fitness = computeFitnessSeries(state.data, winDays);
  const split = computeSportSplit(activities, refDate, 90);
  const weekly = computeWeeklyLoad(activities, refDate, 10);

  const sportFilter = state.filters.sport || "all";
  const query = (state.filters.query || "").trim().toLowerCase();

  const filtered = activities.filter((a) => {
    if (sportFilter !== "all" && a.sport !== sportFilter) return false;
    if (query && !`${a.name} ${a.location || ""} ${sportInfo(a.sport).label}`.toLowerCase().includes(query)) return false;
    return true;
  });

  const topSport = split.items[0] || { sport: "running", pct: 0, hours: 0 };
  const topSportMeta = sportInfo(topSport.sport);
  const tsbSigned = `${fitness.tsb >= 0 ? "+" : ""}${fitness.tsb.toFixed(1)}`;
  const srcLabel = sourceTagLabel(state);

  const presentSports = [...new Set(activities.map((a) => a.sport).filter(Boolean))];
  const orderedSports = ["running", "cycling", "strength", "paddling", "skiing", "climbing", "yoga", "hiking", "swimming", "walking", "other"].filter(
    (s) => presentSports.includes(s)
  );
  const sportChips = [["all", "Vše"], ...orderedSports.map((s) => [s, sportInfo(s).label])];

  const donutSegments = split.items.slice(0, 5).map((item) => ({
    label: sportInfo(item.sport).label,
    value: item.sec,
    hours: item.hours,
    color: sportInfo(item.sport).color,
  }));

  const weeklyBarItems = weekly.weeks.map((w) => ({ label: w.label, value: w.load }));

  const daysCount = Object.keys(state.data.dailySummaries || {}).length;
  const latestDayKey = Object.keys(state.data.dailySummaries || {}).sort().pop();
  const latestDay = latestDayKey ? state.data.dailySummaries[latestDayKey] : null;
  const acwr = state.data.trainingStatus?.acwr;

  return `
    <header class="hero-header">
      <div>
        <div class="hero-eyebrow">${fmtHeroEyebrow(refDate, state.data.profile)}</div>
        <h1 class="hero-headline">
          <span class="hero-primary">Kondice drží na ${Math.round(fitness.ctl)}.</span>
          <span class="hero-secondary"> Forma je ${fitness.formLabel} (${tsbSigned}).</span>
        </h1>
        <div class="hero-meta">
          <span>${activities.length} tréninků</span>
          <span class="sep">·</span>
          <span>${daysCount} dní denních dat</span>
          <span class="sep">·</span>
          <span>Průměr zátěže ${weekly.avgLoad} / týden</span>
          ${acwr ? `<span class="sep">·</span><span>Garmin ACWR ${Number(acwr).toFixed(2)}</span>` : ""}
          ${latestDay?.restingHr ? `<span class="sep">·</span><span>Klidový tep ${latestDay.restingHr} bpm</span>` : ""}
          ${latestDay?.hrv ? `<span class="sep">·</span><span>HRV ${latestDay.hrv} ms</span>` : ""}
        </div>
      </div>
      <div class="hero-actions">
        <button class="btn btn-secondary" id="quick-go-sync">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
          Synchronizovat
        </button>
      </div>
    </header>

    <div class="grid-12">
      <div class="col-5 stack-col">
        <section class="glass-card">
          <div class="card-top">
            <span class="card-eyebrow">Kondice, únava a forma</span>
            <div class="mini-pill-group">
              ${[
                [30, "30d"],
                [60, "60d"],
                [90, "90d"],
                [365, "1r"],
              ]
                .map(
                  ([d, lbl]) =>
                    `<button class="mini-pill-btn ${winDays === d ? "active" : ""}" data-fitness-win="${d}">${lbl}</button>`
                )
                .join("")}
            </div>
          </div>
          <div class="kpi-line">
            <span class="kpi-num" data-countup="${fitness.ctl.toFixed(1)}" data-decimals="1">${fitness.ctl.toFixed(1)}</span>
            <span class="kpi-unit">Kondice (CTL)</span>
          </div>
          <div class="kpi-legend">
            <span class="legend-dot"><i style="background:#38BDF8"></i>Kondice (CTL) ${fitness.ctl.toFixed(1)}</span>
            <span class="legend-dot"><i style="background:#A78BFA"></i>Únava (ATL) ${fitness.atl.toFixed(1)}</span>
            <span class="legend-dot"><i style="background:#34D399"></i>Forma (TSB) ${tsbSigned}</span>
          </div>
          ${fitnessMultiCurveSVG(fitness.series, { height: 142 })}
          <div class="card-source">
            <span><span class="source-dot-inline"></span>${fitness.usedIntervals ? "Intervals.icu CTL/ATL + Garmin" : `${srcLabel} · Banisterův model`}</span>
            <span>Najeď na graf pro detail</span>
          </div>
        </section>

        <div class="split-2">
          <section class="glass-card">
            <div class="card-top">
              <span class="card-eyebrow">Rozložení sportů</span>
              <span class="card-pill">90 dní</span>
            </div>
            <div class="kpi-line">
              <span class="kpi-num sm" data-countup="${topSport.pct}" data-suffix="%">${topSport.pct}%</span>
              <span class="kpi-unit">${topSportMeta.label.toLowerCase()}</span>
            </div>
            <div class="donut-row">
              ${sportDonutSVG(donutSegments, { size: 84, stroke: 11 })}
              <div class="donut-legend">
                ${donutSegments
                  .map(
                    (seg) => `
                    <div class="donut-legend-row">
                      <span class="donut-legend-name"><span class="sport-dot" style="background:${seg.color}"></span>${escapeHtml(seg.label)}</span>
                      <span class="donut-legend-val">${seg.hours} h</span>
                    </div>
                  `
                  )
                  .join("")}
              </div>
            </div>
            <div class="card-source"><span><span class="source-dot-inline"></span>${srcLabel}</span></div>
          </section>

          <section class="glass-card">
            <div class="card-top">
              <span class="card-eyebrow">Týdenní zátěž</span>
              <span class="card-pill">10 týdnů</span>
            </div>
            <div class="kpi-line">
              <span class="kpi-num sm" data-countup="${weekly.avgLoad}">${weekly.avgLoad}</span>
              <span class="kpi-unit">prům. / týden</span>
            </div>
            <div style="margin-top:8px">
              ${weeklyBarsSVG(weeklyBarItems, { height: 96, color: "#2563EB", accent: "#38BDF8", unit: "TSS" })}
            </div>
            <div class="card-source"><span><span class="source-dot-inline"></span>Tréninková zátěž Garmin</span></div>
          </section>
        </div>
      </div>

      <section class="glass-card col-7">
        <div class="card-top">
          <span class="card-eyebrow">Tréninky</span>
          <span class="card-pill">${filtered.length} z ${activities.length}</span>
        </div>
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap">
          <div class="kpi-line">
            <span class="kpi-num" data-countup="${filtered.length}">${filtered.length}</span>
            <span class="kpi-unit">aktivit · klikni pro GPS, zóny a kola</span>
          </div>
          <input id="act-search" class="input" type="search" placeholder="Hledat trénink…" value="${escapeHtml(state.filters.query || "")}" style="width:180px" />
        </div>

        <div class="sessions-toolbar">
          ${sportChips
            .map(
              ([key, lbl]) =>
                `<button class="glass-chip ${sportFilter === key ? "active" : ""}" data-sport-filter="${key}">${lbl}</button>`
            )
            .join("")}
        </div>

        <div class="sessions-table-wrap">
          <table class="sessions-table">
            <thead>
              <tr>
                <th>Aktivita</th>
                <th>Datum</th>
                <th class="num">Km</th>
                <th class="num">Čas</th>
                <th class="num">Tempo / Rych.</th>
                <th class="num">Tep</th>
                <th class="num">Zátěž</th>
              </tr>
            </thead>
            <tbody>
              ${
                filtered
                  .slice(0, 80)
                  .map((act) => {
                    const sp = sportInfo(act.sport);
                    const load = computeActivityLoad(act);
                    return `
                      <tr class="activity-row" data-activity-id="${escapeHtml(act.id)}">
                        <td class="session-title-cell">
                          <span class="sport-dot" style="background:${sp.color}"></span>
                          <span class="session-title-text" title="${escapeHtml(act.name)}">${escapeHtml(act.name)}</span>
                        </td>
                        <td>${fmtShortDay(act.date)}</td>
                        <td class="num">${act.distanceKm > 0 ? act.distanceKm.toFixed(1) : "—"}</td>
                        <td class="num">${fmtDuration(act.durationSec)}</td>
                        <td class="num">${fmtPaceOrSpeed(act)}</td>
                        <td class="num">${act.avgHr || "—"}</td>
                        <td class="num">${load || "—"}</td>
                      </tr>
                    `;
                  })
                  .join("") ||
                `<tr><td colspan="7" style="text-align:center;padding:24px 0;color:var(--text-muted)">Žádné tréninky neodpovídají filtru.</td></tr>`
              }
            </tbody>
          </table>
        </div>

        <div class="card-source">
          <span><span class="source-dot-inline"></span>${srcLabel} · kliknutí na trénink dotáhne živý detail z Garminu</span>
        </div>
      </section>
    </div>
  `;
}

/* ==========================================================================
 * VIEW 2: EDITOVATELNÝ PLÁN & KALENDÁŘ (Video 00:04 + CRUD + .ics + Weeks to Race)
 * ========================================================================== */
export function renderCalendar(state) {
  const refDate = getReferenceDate(state.data);
  const activities = state.data.activities || [];
  const plannedSessions = state.plannedSessions || [];
  const prefs = getPrefs(state);
  const raceA = prefs.races[0] || DEFAULT_PREFERENCES.races[0];

  const viewYear = state.calendarYear ?? refDate.getFullYear();
  const viewMonth = state.calendarMonth ?? refDate.getMonth();

  const cal = buildMonthCalendar(activities, plannedSessions, viewYear, viewMonth, refDate);
  const raceWeeks = buildWeeksToRaceStrip(activities, plannedSessions, refDate, raceA.date);
  const maxWeekLoad = Math.max(100, ...raceWeeks.map((w) => w.load));

  const targetSessions = cal.monthPlannedTotal > 0 ? cal.monthPlannedTotal : prefs.weeklyPlannedSessions * 4;
  const doneMetric = cal.monthPlannedTotal > 0 ? cal.monthPlannedMatched : cal.monthDoneCount;
  const donePct = Math.min(100, Math.round((doneMetric / Math.max(1, targetSessions)) * 100));
  const hoursDone = (cal.monthMins / 60).toFixed(1);

  const nextP = cal.nextPlanned;
  const nextHeadline = nextP
    ? `${fmtShortDay(nextP.date)} · ${nextP.durationMin} min ${nextP.title}`
    : "klikni na den v kalendáři a naplánuj trénink";

  return `
    <header class="hero-header">
      <div>
        <div class="hero-eyebrow">${fmtHeroEyebrow(refDate, state.data.profile)}</div>
        <h1 class="hero-headline">
          <span class="hero-primary">${cal.monthDoneCount} tréninků v ${CZECH_MONTHS[viewMonth].toLowerCase().replace(/en$/, "nu").replace(/or$/, "oru").replace(/ec$/, "ci")} splněno.</span>
          <span class="hero-secondary"> Další: ${escapeHtml(nextHeadline)}.</span>
        </h1>
        <div class="hero-meta">
          <span>${hoursDone} h odtrénováno</span>
          <span class="sep">·</span>
          <span>${cal.monthKm} km</span>
          <span class="sep">·</span>
          <span>${cal.monthPlannedTotal} naplánovaných bloků</span>
          <span class="sep">·</span>
          <span>Zátěž ${cal.monthLoad}</span>
        </div>
      </div>
      <div class="hero-actions">
        <button class="btn btn-primary" id="btn-add-plan">+ Naplánovat</button>
        <a class="btn btn-secondary" href="/api/calendar.ics" download="garmin-pulse-plan.ics" title="Exportovat plán a závody do Google / Apple Calendar">Export .ics</a>
        <div class="date-stepper">
          <button id="cal-prev" title="Předchozí měsíc">‹</button>
          <div class="date-label">${CZECH_MONTHS[viewMonth]} ${viewYear}</div>
          <button id="cal-next" title="Následující měsíc">›</button>
        </div>
      </div>
    </header>

    <div class="grid-12">
      <section class="glass-card col-8">
        <div class="card-top">
          <span class="card-eyebrow">${CZECH_MONTHS[viewMonth]} ${viewYear} · kliknutím na den přidáš plán</span>
          <span class="card-pill info">Editovatelný plán</span>
        </div>
        <div class="cal-weekdays">
          ${["Po", "Út", "St", "Čt", "Pá", "So", "Ne"].map((d) => `<div class="cal-weekday">${d}</div>`).join("")}
        </div>
        <div class="cal-grid">
          ${cal.cells
            .map((cell) => {
              if (cell.empty) return `<div class="cal-cell empty"></div>`;
              const actPills = cell.activities
                .slice(0, 2)
                .map((a) => {
                  const sp = sportInfo(a.sport);
                  return `<div class="cal-pill activity-row" data-activity-id="${escapeHtml(a.id)}" style="border-left-color:${sp.color};background:${sp.color}2a" title="${escapeHtml(a.name)} (${fmtDurationShort(a.durationSec)})">${escapeHtml(a.name)}</div>`;
                })
                .join("");
              const planPills = cell.plannedList
                .slice(0, 2)
                .map((p) => {
                  const sp = sportInfo(p.sport);
                  return `<div class="cal-pill planned planned-pill" data-plan-id="${escapeHtml(p.id)}" style="border-left-color:${sp.color}" title="Plán: ${escapeHtml(p.title)} (${p.durationMin} min)">○ ${escapeHtml(p.title)}</div>`;
                })
                .join("");
              const extra =
                cell.activities.length > 2
                  ? `<div style="font-size:9px;color:var(--text-muted)">+${cell.activities.length - 2} další</div>`
                  : "";
              return `
                <div class="cal-cell ${cell.isToday ? "today" : ""}" data-cal-date="${cell.iso}">
                  <div class="cal-day-num"><span>${cell.day}</span><span class="cal-day-add">+</span></div>
                  ${actPills}${extra}${planPills}
                </div>
              `;
            })
            .join("")}
        </div>
        <div class="card-source">
          <span>
            <span class="source-dot-inline" style="background:#38BDF8"></span>Běh / Voda &nbsp;
            <span class="source-dot-inline" style="background:#34D399"></span>Kolo &nbsp;
            <span class="source-dot-inline" style="background:#A78BFA"></span>Síla &nbsp;
            <span class="source-dot-inline" style="background:rgba(255,255,255,0.55)"></span>○ Plán (klik upraví)
          </span>
        </div>
      </section>

      <div class="col-4 stack-col">
        <section class="glass-card">
          <div class="card-top">
            <span class="card-eyebrow">Měsíc dosud</span>
            <span class="card-pill">${donePct}% plánu</span>
          </div>
          <div class="kpi-line">
            <span class="kpi-num" data-countup="${hoursDone}" data-decimals="1">${hoursDone}</span>
            <span class="kpi-unit">hodin (${cal.monthDoneCount} aktivit)</span>
          </div>
          <div class="progress-row">
            <div class="progress-row-head"><span>Splněno vs plán</span><span>${doneMetric} / ${targetSessions}</span></div>
            <div class="progress-track"><div class="progress-fill" style="width:${donePct}%"></div></div>
          </div>
          <div class="progress-row">
            <div class="progress-row-head"><span>Vzdálenost</span><span>${cal.monthKm} km</span></div>
            <div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, Math.round((cal.monthKm / 120) * 100))}%;background:linear-gradient(90deg,#34D399,#38BDF8)"></div></div>
          </div>
          <div class="progress-row">
            <div class="progress-row-head"><span>Tréninková zátěž</span><span>${cal.monthLoad}</span></div>
            <div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, Math.round((cal.monthLoad / 900) * 100))}%;background:linear-gradient(90deg,#A78BFA,#EC4899)"></div></div>
          </div>
          <div class="card-source"><span><span class="source-dot-inline"></span>${sourceTagLabel(state)}</span></div>
        </section>

        <section class="glass-card" style="flex:1">
          <div class="card-top">
            <span class="card-eyebrow">Další naplánovaný trénink</span>
            <span class="card-pill info">${nextP ? fmtShortDay(nextP.date) : "Volno"}</span>
          </div>
          <div class="kpi-line">
            <span class="kpi-num" data-countup="${nextP ? nextP.durationMin : 50}">${nextP ? nextP.durationMin : 50}</span>
            <span class="kpi-unit">min</span>
          </div>
          <div style="font-size:12.5px;font-weight:500;margin-top:5px">
            ${nextP ? escapeHtml(nextP.title) : "Zatím bez plánu – klikni na den v kalendáři"}
          </div>
          <div class="race-meta-grid">
            <div><div class="race-meta-lbl">Sport</div><div class="race-meta-val">${nextP ? sportInfo(nextP.sport).label : "Multi-sport"}</div></div>
            <div><div class="race-meta-lbl">Cílová zóna</div><div class="race-meta-val">${nextP ? escapeHtml(nextP.targetZone || "Z2–Z3") : "Z2–Z3"}</div></div>
          </div>
          ${nextP?.notes ? `<div style="font-size:11px;color:var(--text-muted);margin-top:8px">${escapeHtml(nextP.notes)}</div>` : ""}
          <div class="card-source">
            <span><span class="source-dot-inline"></span>${nextP?.source === "intervals_icu" ? "Importováno z Intervals.icu" : "Lokální plán"}</span>
            ${nextP ? `<button class="glass-chip planned-pill" data-plan-id="${escapeHtml(nextP.id)}">Upravit</button>` : ""}
          </div>
        </section>
      </div>

      <!-- Bottom: Weeks to Race Day timeline strip (Video 00:04) -->
      <section class="glass-card col-12">
        <div class="card-top">
          <span class="card-eyebrow">Týdny do závodu (${escapeHtml(raceA.name)})</span>
          <span class="card-pill">Minulé 3 týdny + výhled 6 týdnů</span>
        </div>
        <div class="weeks-strip">
          ${raceWeeks
            .map((w) => {
              const pct = w.isFuture
                ? Math.min(100, Math.max(20, w.plannedCount * 22))
                : Math.max(8, Math.round((w.load / maxWeekLoad) * 100));
              const fillColor = w.isFuture ? "rgba(125,211,252,0.45)" : "#38BDF8";
              return `
                <div class="week-block ${w.isCurrent ? "current" : ""} ${w.isFuture ? "future" : ""}">
                  <div class="week-block-lbl"><span>${w.label}</span><span>${w.phase}</span></div>
                  <div class="week-block-bar"><div class="week-block-fill" style="width:${pct}%;background:${fillColor}"></div></div>
                  <div class="week-block-val">${w.isFuture ? `${w.plannedCount}× plán` : `${w.doneCount}× · ${w.load}`}</div>
                </div>
              `;
            })
            .join("")}
        </div>
      </section>
    </div>
  `;
}

/* ==========================================================================
 * VIEW 3: SEZÓNA & ZÁVODY (Video 00:05–00:06 + Multi-Race + Projected CTL Ramp)
 * ========================================================================== */
export function renderSeason(state) {
  const refDate = getReferenceDate(state.data);
  const activities = state.data.activities || [];
  const prefs = getPrefs(state);
  const sortedRaces = [...prefs.races].sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const raceA = sortedRaces.find((r) => r.priority === "A") || sortedRaces[0] || DEFAULT_PREFERENCES.races[0];
  const raceB = sortedRaces.find((r) => r.id !== raceA.id) || DEFAULT_PREFERENCES.races[1];

  const daysUntil = (iso) => {
    const [y, m, d] = (iso || "2027-04-04").split("-").map(Number);
    const target = new Date(y, m - 1, d, 12, 0, 0);
    return Math.max(0, Math.round((target - refDate) / 86400000));
  };

  const daysA = daysUntil(raceA.date);
  const daysB = daysUntil(raceB.date);
  const fitness = computeFitnessSeries(state.data, 60);
  const targetRamp = computeTargetCtlRamp(fitness.ctl, raceA.targetCtl || 58, refDate, raceA.date);

  const weekly = computeWeeklyLoad(activities, refDate, 4);
  const currentWeek = weekly.weeks[weekly.weeks.length - 1] || { mins: 0, count: 0, startIso: "", endIso: "" };
  const weekActs = activities.filter((a) => a.date >= currentWeek.startIso && a.date <= currentWeek.endIso);
  const zoneStats = computeTrainingZones(activities, prefs.maxHr || 192);

  return `
    <header class="hero-header">
      <div>
        <div class="hero-eyebrow">${fmtHeroEyebrow(refDate, state.data.profile)}</div>
        <h1 class="hero-headline">
          <span class="hero-primary">${daysA} dní do závodu: ${escapeHtml(raceA.name)}.</span>
          <span class="hero-secondary"> Cíl je ${escapeHtml(raceA.targetTime)}.</span>
        </h1>
        <div class="hero-meta">
          <span>${sportInfo(raceA.sport || "running").label}</span>
          ${raceA.targetPace ? `<span class="sep">·</span><span>${escapeHtml(raceA.targetPace)}</span>` : ""}
          <span class="sep">·</span>
          <span>Aktuální CTL ${fitness.ctl.toFixed(1)} → cíl ${raceA.targetCtl || 58}</span>
          <span class="sep">·</span>
          <span>${sortedRaces.length} závodů v sezóně</span>
        </div>
      </div>
      <div class="hero-actions">
        <button class="btn btn-secondary" id="btn-edit-goal">Spravovat závody (${sortedRaces.length})</button>
      </div>
    </header>

    <div class="grid-12">
      <section class="glass-card col-12">
        <div class="card-top">
          <span class="card-eyebrow">Časová osa sezóny</span>
          <span class="card-pill info">${daysA} dní do vrcholu A</span>
        </div>
        <div class="season-timeline-bar">
          <div class="season-phase">
            <div class="season-phase-name">1. Obecný základ</div>
            <div class="season-phase-sub">Objem, síla &amp; stabilita</div>
          </div>
          <div class="season-phase active">
            <div class="season-phase-name">2. Budování kondice (Aktuální)</div>
            <div class="season-phase-sub">Růst CTL → ${raceA.targetCtl || 58}</div>
          </div>
          <div class="season-phase">
            <div class="season-phase-name">3. Závodní specifika</div>
            <div class="season-phase-sub">Specifické tempo ${escapeHtml(raceA.targetPace || "Z4")}</div>
          </div>
          <div class="season-phase">
            <div class="season-phase-name">4. Ladění &amp; ${escapeHtml(raceA.name)}</div>
            <div class="season-phase-sub">${fmtShortDay(raceA.date)} · cíl ${escapeHtml(raceA.targetTime)}</div>
          </div>
          <div class="season-phase">
            <div class="season-phase-name">5. Další blok</div>
            <div class="season-phase-sub">${escapeHtml(raceB.name)} · ${fmtShortDay(raceB.date)}</div>
          </div>
        </div>
      </section>

      <section class="glass-card col-3">
        <div class="card-top">
          <span class="card-eyebrow">${escapeHtml(raceA.name)}</span>
          <span class="card-pill info">Priorita ${escapeHtml(raceA.priority || "A")}</span>
        </div>
        <div class="kpi-line"><span class="kpi-num sm">${escapeHtml(raceA.targetTime)}</span></div>
        <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${fmtCzechDate(raceA.date)} · za ${daysA} dní</div>
        <div class="race-meta-grid">
          <div><div class="race-meta-lbl">Tempo / Cíl</div><div class="race-meta-val">${escapeHtml(raceA.targetPace || "—")}</div></div>
          <div><div class="race-meta-lbl">Osobní rekord</div><div class="race-meta-val">${escapeHtml(raceA.pb || "—")}</div></div>
        </div>
        <div class="card-source"><span><span class="source-dot-inline"></span>${sportInfo(raceA.sport || "running").label}</span></div>
      </section>

      <section class="glass-card col-3">
        <div class="card-top">
          <span class="card-eyebrow">${escapeHtml(raceB.name)}</span>
          <span class="card-pill">Priorita ${escapeHtml(raceB.priority || "B")}</span>
        </div>
        <div class="kpi-line"><span class="kpi-num sm">${escapeHtml(raceB.targetTime)}</span></div>
        <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${fmtCzechDate(raceB.date)} · za ${daysB} dní</div>
        <div class="race-meta-grid">
          <div><div class="race-meta-lbl">Tempo / Cíl</div><div class="race-meta-val">${escapeHtml(raceB.targetPace || "—")}</div></div>
          <div><div class="race-meta-lbl">Osobní rekord</div><div class="race-meta-val">${escapeHtml(raceB.pb || "—")}</div></div>
        </div>
        <div class="card-source"><span><span class="source-dot-inline"></span>${sportInfo(raceB.sport || "running").label}</span></div>
      </section>

      <!-- Fitness against projected rising Target CTL Ramp (Video 00:06) -->
      <section class="glass-card col-6">
        <div class="card-top">
          <span class="card-eyebrow">Kondice vůči plánované rampě CTL</span>
          <span class="card-pill info">Vrchol CTL ${raceA.targetCtl || 58} + ladění</span>
        </div>
        <div class="kpi-line">
          <span class="kpi-num sm" data-countup="${fitness.ctl.toFixed(1)}" data-decimals="1">${fitness.ctl.toFixed(1)}</span>
          <span class="kpi-unit">aktuální CTL · přerušovaně predikce do závodu</span>
        </div>
        <div style="margin-top:4px">
          ${fitnessMultiCurveSVG(fitness.series, { height: 102, targetCtl: raceA.targetCtl || 58, targetRamp })}
        </div>
      </section>

      <section class="glass-card col-6">
        <div class="card-top">
          <span class="card-eyebrow">Tento týden</span>
          <span class="card-pill">${weekActs.length} aktivit</span>
        </div>
        <div class="kpi-line">
          <span class="kpi-num sm" data-countup="${currentWeek.mins}">${currentWeek.mins}</span>
          <span class="kpi-unit">odtrénovaných minut</span>
        </div>
        <div class="week-list">
          ${(weekActs.length ? weekActs : activities.slice(0, 4))
            .slice(0, 4)
            .map((a) => {
              const sp = sportInfo(a.sport);
              return `
                <div class="week-list-item activity-row" data-activity-id="${escapeHtml(a.id)}">
                  <div style="display:flex;align-items:center;gap:8px;min-width:0">
                    <span class="sport-dot" style="background:${sp.color}"></span>
                    <div style="min-width:0">
                      <div style="font-size:12px;font-weight:500;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(a.name)}</div>
                      <div style="font-size:10px;color:var(--text-muted)">${fmtShortDay(a.date)} · ${sp.label}</div>
                    </div>
                  </div>
                  <div style="font-family:var(--font-mono);font-size:11.5px;color:var(--text-secondary);white-space:nowrap">
                    ${fmtDurationShort(a.durationSec)}
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>
      </section>

      <section class="glass-card col-6">
        <div class="card-top">
          <span class="card-eyebrow">Tréninkové zóny</span>
          <span class="card-pill">Max ${prefs.maxHr || 192} bpm</span>
        </div>
        <div class="kpi-line" style="margin-bottom:9px">
          <span class="kpi-num sm" data-countup="${prefs.thresholdHr || 172}">${prefs.thresholdHr || 172}</span>
          <span class="kpi-unit">bpm prahová TF · tempo ${escapeHtml(prefs.thresholdPace || "4:12")} /km</span>
        </div>
        ${zoneStats.zones
          .map(
            (z) => `
            <div class="zone-bar-row">
              <span class="zone-code">${z.code}</span>
              <div class="zone-track"><div class="zone-fill" style="width:${Math.max(4, z.pct)}%;background:${z.color}"></div></div>
              <span class="zone-range">${z.pct}% · ${z.bpm}</span>
            </div>
          `
          )
          .join("")}
        <div class="card-source"><span><span class="source-dot-inline"></span>Rozložení z posledních 30 tréninků Garmin</span></div>
      </section>
    </div>
  `;
}

/* ==========================================================================
 * VIEW 4: SÍLA & ORGANICKÁ SVALOVÁ MAPA (Video 00:07 + Clickable Muscle Breakdown + Real Sets)
 * ========================================================================== */
export function renderStrength(state) {
  const refDate = getReferenceDate(state.data);
  const activities = state.data.activities || [];
  const strengthLog = state.strengthLog || [];
  const muscle = computeMuscleLoad(activities, refDate, 28, strengthLog);
  const weekly = computeWeeklyLoad(activities, refDate, 10);
  const prefs = getPrefs(state);

  // Build 1RM exercise list: combine real parsed Garmin/manual exercises with defaults
  const realExList = Object.values(muscle.real1RMByExercise || {}).map((item) => ({
    name: item.name,
    est1RM: item.best,
    prev1RM: item.history[0]?.val || Math.max(20, item.best - 4),
    unit: "kg",
    real: true,
    history: item.history,
  }));
  const exercises = realExList.length ? realExList.slice(0, 4) : prefs.strengthExercises;
  const selectedExIdx = Math.min(state.selectedExerciseIdx || 0, Math.max(0, exercises.length - 1));
  const activeEx = exercises[selectedExIdx] || exercises[0];

  const base1RM = activeEx.prev1RM || activeEx.est1RM - 5;
  const rmCurve =
    activeEx.history && activeEx.history.length >= 2
      ? activeEx.history.map((h) => h.val)
      : Array.from({ length: 8 }, (_, i) =>
          +(base1RM + ((activeEx.est1RM - base1RM) * i) / 7 + Math.sin(i * 1.1) * 0.6).toFixed(1)
        );
  const rmLabels =
    activeEx.history && activeEx.history.length >= 2
      ? activeEx.history.map((h) => h.date)
      : ["T-7", "T-6", "T-5", "T-4", "T-3", "T-2", "T-1", "Dnes"];

  const volBars = weekly.weeks.map((w) => ({
    label: w.label,
    value: w.estVolumeKg || w.mins * 22,
  }));
  const lastWeekVol = volBars[volBars.length - 1]?.value || 0;
  const hasRealTonnage = weekly.weeks.some((w) => w.realTonnageKg > 0);
  const recentStrength = activities.filter((a) => a.sport === "strength").slice(0, 5);

  const selMuscle = state.selectedMuscle || null;
  const selContribs = selMuscle ? (muscle.contributors[selMuscle] || []).slice(0, 4) : [];

  return `
    <header class="hero-header">
      <div>
        <div class="hero-eyebrow">${fmtHeroEyebrow(refDate, state.data.profile)}</div>
        <h1 class="hero-headline">
          <span class="hero-primary">${escapeHtml(muscle.headline)}</span>
          <span class="hero-secondary"> ${muscle.topMuscleSets} sérií na ${muscle.topMuscleLabel.toLowerCase()} za 28 dní.</span>
        </h1>
        <div class="hero-meta">
          <span>${muscle.totalHardSets} sérií za 28 dní</span>
          <span class="sep">·</span>
          <span>${muscle.strengthSessions} silových tréninků (${muscle.totalStrengthMins} min)</span>
          <span class="sep">·</span>
          <span>${muscle.hasRealExerciseSets ? "Reálné cviky z Garmin / logu" : "Multi-sport odhad z Garmin"}</span>
        </div>
      </div>
      <div class="hero-actions">
        <button class="btn btn-primary" id="btn-open-strength-log">+ Zapsat sérii</button>
      </div>
    </header>

    <div class="grid-12">
      <section class="glass-card col-6">
        <div class="card-top">
          <span class="card-eyebrow">Mapa svalové zátěže, posledních 28 dní</span>
          <span class="card-pill info" id="muscle-hover-pill">${selMuscle ? `${MUSCLE_LABELS[selMuscle]}: ${muscle.sets[selMuscle]} sérií` : "Klikni na sval"}</span>
        </div>
        <div class="kpi-line">
          <span class="kpi-num" data-countup="${muscle.totalHardSets}">${muscle.totalHardSets}</span>
          <span class="kpi-unit">těžkých sérií · kliknutím zobrazíš rozpad aktivit</span>
        </div>
        <div class="anatomy-wrap">
          ${muscleAnatomySVG(muscle.sets, selMuscle)}
        </div>
        ${
          selMuscle
            ? `
            <div class="muscle-drawer">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
                <strong>${MUSCLE_LABELS[selMuscle]} (${muscle.sets[selMuscle]} sérií / 28 dní)</strong>
                <button class="glass-chip" id="btn-clear-muscle" style="padding:1px 7px;font-size:10px">Zavřít</button>
              </div>
              ${
                selContribs.length
                  ? selContribs
                      .map(
                        (c) => `
                        <div style="display:flex;justify-content:space-between;padding:2px 0;color:var(--text-secondary)">
                          <span ${c.id ? `class="activity-row" data-activity-id="${escapeHtml(c.id)}" style="cursor:pointer;color:#fff"` : ""}>${escapeHtml(c.name)}</span>
                          <span style="font-family:var(--font-mono)">${fmtShortDay(c.date)} · ${c.sets} sér.</span>
                        </div>
                      `
                      )
                      .join("")
                  : `<div style="color:var(--text-muted)">Žádná zátěž této partie za posledních 28 dní.</div>`
              }
            </div>
          `
            : ""
        }
        <div class="heat-legend">
          <span><i class="heat-swatch" style="background:#38BDF8"></i>1–4 lehké</span>
          <span><i class="heat-swatch" style="background:#F59E0B"></i>5–9 střední</span>
          <span><i class="heat-swatch" style="background:#FB7185"></i>10–15 vysoké</span>
          <span><i class="heat-swatch" style="background:#EC4899"></i>16+ maximum</span>
        </div>
        <div class="card-source">
          <span><span class="source-dot-inline"></span>Top: ${muscle.ranked.slice(0, 3).map(([k, v]) => `${MUSCLE_LABELS[k]} (${v})`).join(" · ")}</span>
        </div>
      </section>

      <div class="col-6 stack-col">
        <section class="glass-card">
          <div class="card-top">
            <span class="card-eyebrow">Odhad 1RM &amp; silový trend</span>
            <span class="card-pill ${activeEx.real ? "live" : ""}">${activeEx.real ? "Reálný Epley 1RM" : "Trend"}</span>
          </div>
          <div class="kpi-line">
            <span class="kpi-num" data-countup="${activeEx.est1RM.toFixed(1)}" data-decimals="1">${activeEx.est1RM.toFixed(1)}</span>
            <span class="kpi-unit">${activeEx.unit} · ${escapeHtml(activeEx.name)}</span>
          </div>
          <div class="sessions-toolbar" style="margin-bottom:6px">
            ${exercises
              .map(
                (ex, idx) =>
                  `<button class="glass-chip ${idx === selectedExIdx ? "active" : ""}" data-ex-idx="${idx}">${escapeHtml(ex.name.split(" / ")[0])}</button>`
              )
              .join("")}
          </div>
          ${areaCurveSVG(rmCurve, { color: "#A78BFA", height: 102, minY: Math.min(...rmCurve) - 6, maxY: Math.max(...rmCurve) + 4, labels: rmLabels, unit: "kg" })}
          <div class="card-source">
            <span><span class="source-dot-inline" style="background:#A78BFA"></span>+${Math.max(0, activeEx.est1RM - base1RM).toFixed(1)} kg progres · najeď na křivku</span>
          </div>
        </section>

        <div class="split-2" style="flex:1">
          <section class="glass-card">
            <div class="card-top">
              <span class="card-eyebrow">Týdenní objem</span>
              <span class="card-pill">${hasRealTonnage ? "Reálná tonáž" : "Poslední týden"}</span>
            </div>
            <div class="kpi-line">
              <span class="kpi-num sm" data-countup="${Math.round(lastWeekVol)}">${Math.round(lastWeekVol).toLocaleString("cs-CZ")}</span>
              <span class="kpi-unit">kg</span>
            </div>
            <div style="margin-top:8px">
              ${weeklyBarsSVG(volBars, { height: 102, color: "#6D28D9", accent: "#C084FC", unit: "kg" })}
            </div>
            <div class="card-source"><span><span class="source-dot-inline" style="background:#A78BFA"></span>${hasRealTonnage ? "Garmin exerciseSets" : "Odvozeno z Garmin síly"}</span></div>
          </section>

          <section class="glass-card">
            <div class="card-top">
              <span class="card-eyebrow">${recentStrength.length ? "Poslední silové bloky" : "Další silový trénink"}</span>
              <span class="card-pill info">${recentStrength.length ? `${recentStrength.length}×` : "Plán"}</span>
            </div>
            <div class="kpi-line">
              <span class="kpi-num sm">${recentStrength[0] ? Math.round((recentStrength[0].durationSec || 2700) / 60) : 40}</span>
              <span class="kpi-unit">min</span>
            </div>
            <div class="exercise-list">
              ${
                recentStrength.length
                  ? recentStrength
                      .map(
                        (a) => `
                        <div class="exercise-row activity-row" data-activity-id="${escapeHtml(a.id)}" style="cursor:pointer">
                          <span style="color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:165px">${escapeHtml(a.name)}${a.exerciseSets?.length ? ` (${a.exerciseSets.length} sér.)` : ""}</span>
                          <span style="font-family:var(--font-mono);color:var(--text-muted)">${fmtShortDay(a.date)} · ${Math.round((a.durationSec || 0) / 60)}m</span>
                        </div>
                      `
                      )
                      .join("")
                  : `<div style="color:var(--text-muted);font-size:11.5px;margin-top:8px">Klikni na <strong>+ Zapsat sérii</strong> nebo synchronizuj posilovnu z Garminu.</div>`
              }
            </div>
            <div class="card-source"><span><span class="source-dot-inline" style="background:#A78BFA"></span>Klik otevře detail cviků</span></div>
          </section>
        </div>
      </div>
    </div>
  `;
}

/* ==========================================================================
 * VIEW 5: DNES & ZDRAVÍ + 30/90d TRENDY & HEATMAPA (Phase 4)
 * ========================================================================== */
export function renderMyDay(state) {
  const dates = Object.keys(state.data.dailySummaries || {}).sort();
  if (!dates.length) {
    return `<div class="glass-card"><p>Zatím nejsou k dispozici žádná denní data. Přepni do sekce <strong>Připojení &amp; Sync</strong>.</p></div>`;
  }

  const activeDate =
    state.selectedDate && state.data.dailySummaries[state.selectedDate]
      ? state.selectedDate
      : dates[dates.length - 1];
  const idx = dates.indexOf(activeDate);
  const day = state.data.dailySummaries[activeDate];
  const refDate = new Date(activeDate + "T12:00:00");

  const last7 = dates.slice(Math.max(0, idx - 6), idx + 1).map((d) => state.data.dailySummaries[d]);
  const hrvSeries = last7.map((d) => d.hrv).filter((v) => v != null);
  const hrvLabels = last7.filter((d) => d.hrv != null).map((d) => d.date.slice(5));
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

  const readinessScore =
    day.trainingReadiness ?? (sleep?.score ? Math.min(95, Math.round(sleep.score * 0.92)) : null);
  const readinessText =
    day.readinessLevel || (readinessScore >= 75 ? "Připraven" : readinessScore >= 55 ? "Střední" : "Regeneruj");

  const healthRange = state.healthRange || 30;
  const trends = computeHealthTrends(state.data.dailySummaries, state.data.activities, healthRange);

  return `
    <header class="hero-header">
      <div>
        <div class="hero-eyebrow">${fmtHeroEyebrow(refDate, state.data.profile)}</div>
        <h1 class="hero-headline">
          <span class="hero-primary">Body Battery ${day.bodyBatteryEnd ?? day.bodyBatteryHigh ?? "—"} · Spánek ${sleep?.score ?? "—"}.</span>
          <span class="hero-secondary"> Připravenost: ${readinessText}${day.hrv ? `, HRV ${day.hrv} ms` : ""}.</span>
        </h1>
        <div class="hero-meta">
          <span>${(day.steps || 0).toLocaleString("cs-CZ")} kroků</span>
          <span class="sep">·</span>
          <span>Klidový tep ${day.restingHr ?? "—"} bpm</span>
          <span class="sep">·</span>
          <span>Stres průměr ${day.stressAvg ?? "—"}</span>
          <span class="sep">·</span>
          <span>Intenzivní minuty ${weeklyIntMin} / týden</span>
        </div>
      </div>
      <div class="date-stepper">
        <button id="day-prev" ${idx <= 0 ? "disabled" : ""} title="Předchozí den">‹</button>
        <div class="date-label">${fmtCzechDate(activeDate)}</div>
        <button id="day-next" ${idx >= dates.length - 1 ? "disabled" : ""} title="Následující den">›</button>
      </div>
    </header>

    <div class="grid-12">
      <section class="glass-card col-4">
        <div class="card-top"><span class="card-eyebrow">Body Battery</span><span class="card-pill info">Energie</span></div>
        <div class="metric-row">
          ${ringGaugeSVG({ value: day.bodyBatteryEnd ?? day.bodyBatteryHigh ?? 0, max: 100, color: "#38BDF8", size: 78, subText: "/ 100" })}
          <div>
            <div class="kpi-num sm">${day.bodyBatteryEnd ?? "—"}</div>
            <div style="font-size:11px;color:var(--text-secondary);margin-top:3px">
              +<strong style="color:#34D399">${day.bodyBatteryCharged ?? "—"}</strong> · -<strong style="color:#FB923C">${day.bodyBatteryDrained ?? "—"}</strong>
            </div>
          </div>
        </div>
        <div style="margin-top:8px">
          ${bbCurve.length >= 2 ? areaCurveSVG(bbCurve, { color: "#38BDF8", height: 64, minY: 0, maxY: 100 }) : `<div class="chart-empty" style="height:52px">Max ${day.bodyBatteryHigh ?? "—"} · Min ${day.bodyBatteryLow ?? "—"}</div>`}
        </div>
      </section>

      <section class="glass-card col-4">
        <div class="card-top"><span class="card-eyebrow">Spánek</span><span class="card-pill ${sleep?.score >= 80 ? "live" : "info"}">${sleep?.score ? "Skóre " + sleep.score : "Přehled"}</span></div>
        <div class="metric-row">
          ${ringGaugeSVG({ value: sleep?.score ?? 0, max: 100, color: "#60A5FA", size: 78, centerText: sleep?.score ?? "—", subText: "skóre" })}
          <div>
            <div class="kpi-num sm">${sleep ? fmtSleepDuration(sleep.totalSec) : "—"}</div>
            <div style="font-size:11px;color:var(--text-secondary);margin-top:3px">
              ${sleep?.avgSpO2 ? `SpO2 ${sleep.avgSpO2}%` : ""}${sleep?.avgRespiration ? ` · ${sleep.avgRespiration} dech/m` : ""}
            </div>
          </div>
        </div>
        <div class="sleep-bar">
          <div style="width:${deepPct.toFixed(1)}%;background:#2563EB"></div>
          <div style="width:${lightPct.toFixed(1)}%;background:#38BDF8"></div>
          <div style="width:${remPct.toFixed(1)}%;background:#2DD4BF"></div>
          <div style="width:${awakePct.toFixed(1)}%;background:#FB7185"></div>
        </div>
        <div class="sleep-legend">
          <span><i class="heat-swatch" style="background:#2563EB"></i>Hluboký ${sleep ? fmtSleepDuration(sleep.deepSec) : "—"}</span>
          <span><i class="heat-swatch" style="background:#38BDF8"></i>Lehký ${sleep ? fmtSleepDuration(sleep.lightSec) : "—"}</span>
          <span><i class="heat-swatch" style="background:#2DD4BF"></i>REM ${sleep ? fmtSleepDuration(sleep.remSec) : "—"}</span>
        </div>
      </section>

      <section class="glass-card col-4">
        <div class="card-top"><span class="card-eyebrow">Připravenost &amp; HRV</span><span class="card-pill ${readinessScore >= 75 ? "live" : "warn"}">${readinessText}</span></div>
        <div class="metric-row">
          ${ringGaugeSVG({ value: readinessScore ?? 0, max: 100, color: "#34D399", size: 78, centerText: readinessScore ?? "—", subText: "ready" })}
          <div>
            <div class="kpi-line"><span class="kpi-num sm">${day.hrv ?? "—"}</span><span class="kpi-unit">ms HRV</span></div>
            <div style="font-size:11px;color:var(--text-secondary);margin-top:3px">${day.hrvStatus || "Vyvážené"} · VO2 Max <strong>${day.vo2Max || state.data.profile?.vo2Max || "—"}</strong></div>
          </div>
        </div>
        <div style="margin-top:8px">
          ${hrvSeries.length >= 2 ? areaCurveSVG(hrvSeries, { color: "#34D399", height: 64, minY: Math.min(...hrvSeries, 40) - 5, maxY: Math.max(...hrvSeries, 80) + 5, baselineBand: state.data.profile?.hrvBaseline || [54, 72], labels: hrvLabels, unit: "ms" }) : `<div class="chart-empty" style="height:52px">7denní HRV trend</div>`}
        </div>
      </section>

      <section class="glass-card col-4">
        <div class="card-top"><span class="card-eyebrow">Tepová frekvence</span><span class="card-pill">Prům. ${trends.avgRhr || "—"} bpm</span></div>
        <div class="kpi-line"><span class="kpi-num sm">${day.restingHr ?? "—"}</span><span class="kpi-unit">bpm klidový</span></div>
        <div style="margin-top:6px">
          ${hrCurve.length >= 2 ? areaCurveSVG(hrCurve, { color: "#F43F5E", height: 64, minY: 40, maxY: Math.max(175, ...hrCurve), unit: "bpm" }) : `<div class="chart-empty" style="height:52px">Min ${day.minHr ?? "—"} · Max ${day.maxHr ?? "—"} bpm</div>`}
        </div>
        <div class="mini-stats">
          <div><div class="mini-stat-label">Klidový</div><div class="mini-stat-val">${day.restingHr ?? "—"}</div></div>
          <div><div class="mini-stat-label">Minimum</div><div class="mini-stat-val">${day.minHr ?? "—"}</div></div>
          <div><div class="mini-stat-label">Maximum</div><div class="mini-stat-val">${day.maxHr ?? "—"}</div></div>
        </div>
      </section>

      <section class="glass-card col-4">
        <div class="card-top"><span class="card-eyebrow">Celodenní stres</span><span class="card-pill ${(day.stressAvg || 0) <= 30 ? "live" : "warn"}">Průměr ${day.stressAvg ?? "—"}</span></div>
        <div class="kpi-line"><span class="kpi-num sm">${day.stressAvg ?? "—"}</span><span class="kpi-unit">/ 100</span></div>
        <div style="margin-top:6px">${stressBarsSVG(stressCurve, { height: 64 })}</div>
        <div class="mini-stats">
          <div><div class="mini-stat-label">Průměr</div><div class="mini-stat-val">${day.stressAvg ?? "—"}</div></div>
          <div><div class="mini-stat-label">Maximum</div><div class="mini-stat-val">${day.stressMax ?? "—"}</div></div>
          <div><div class="mini-stat-label">Stav</div><div class="mini-stat-val">${(day.stressAvg || 0) < 30 ? "Nízký" : (day.stressAvg || 0) < 50 ? "Střední" : "Vyšší"}</div></div>
        </div>
      </section>

      <section class="glass-card col-4">
        <div class="card-top"><span class="card-eyebrow">Kroky &amp; Pohyb</span><span class="card-pill info">Cíl ${(day.stepsGoal || 10000).toLocaleString("cs-CZ")}</span></div>
        <div class="metric-row">
          ${ringGaugeSVG({ value: day.steps || 0, max: day.stepsGoal || 10000, color: "#38BDF8", size: 78, centerText: `${Math.round(((day.steps || 0) / (day.stepsGoal || 10000)) * 100)}%`, subText: "cíle" })}
          <div>
            <div class="kpi-num sm">${(day.steps || 0).toLocaleString("cs-CZ")}</div>
            <div style="font-size:11px;color:var(--text-secondary);margin-top:3px">${day.distanceKm ? day.distanceKm.toFixed(1) + " km" : "—"} · ${day.floors ?? 0} pater</div>
          </div>
        </div>
        <div class="mini-stats">
          <div><div class="mini-stat-label">Aktivní kcal</div><div class="mini-stat-val">${(day.activeCalories || 0).toLocaleString("cs-CZ")}</div></div>
          <div><div class="mini-stat-label">Intenz. min</div><div class="mini-stat-val">${day.intensityMinutes || 0} m</div></div>
          <div><div class="mini-stat-label">Týden (150)</div><div class="mini-stat-val">${weeklyIntMin} m</div></div>
        </div>
      </section>

      <!-- Long-term Health Trends & 90-day Consistency Heatmap (Phase 4) -->
      <section class="glass-card col-6">
        <div class="card-top">
          <span class="card-eyebrow">Trend spánku &amp; HRV (${healthRange} dní)</span>
          <div class="mini-pill-group">
            ${[[30, "30d"], [90, "90d"]].map(([v, l]) => `<button class="mini-pill-btn ${healthRange === v ? "active" : ""}" data-health-range="${v}">${l}</button>`).join("")}
          </div>
        </div>
        <div class="split-2">
          <div>
            <div style="font-size:11px;color:var(--text-muted);margin-bottom:4px">Skóre spánku · prům. <strong style="color:#fff">${trends.avgSleepScore ?? "—"}</strong></div>
            ${areaCurveSVG(trends.sleepPts.map((p) => p.val), { color: "#60A5FA", height: 64, minY: 40, maxY: 100, labels: trends.sleepPts.map((p) => p.date.slice(5)) })}
          </div>
          <div>
            <div style="font-size:11px;color:var(--text-muted);margin-bottom:4px">HRV · prům. <strong style="color:#fff">${trends.avgHrv ?? "—"} ms</strong></div>
            ${areaCurveSVG(trends.hrvPts.map((p) => p.val), { color: "#34D399", height: 64, labels: trends.hrvPts.map((p) => p.date.slice(5)), unit: "ms" })}
          </div>
        </div>
      </section>

      <section class="glass-card col-6">
        <div class="card-top">
          <span class="card-eyebrow">Heatmapa konzistence (posledních 90 dní)</span>
          <span class="card-pill">Intenzita podle minut tréninku</span>
        </div>
        <div class="heatmap-grid">
          ${trends.heatmapCols
            .map(
              (col) => `
              <div class="heatmap-col">
                ${col
                  .map((c) => {
                    const lvl = c.mins === 0 ? "" : c.mins < 35 ? "lvl-1" : c.mins < 65 ? "lvl-2" : c.mins < 100 ? "lvl-3" : "lvl-4";
                    return `<div class="heatmap-cell ${lvl}" title="${c.date}: ${c.mins} min aktivit"></div>`;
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

/* ==========================================================================
 * VIEW 6: PŘIPOJENÍ & SYNC (Video 00:00–00:01 — 3-col Bento + Garmin + Intervals.icu + Devices)
 * ========================================================================== */
export function renderConnections(state) {
  const refDate = getReferenceDate(state.data);
  const st = state.backendStatus || {};
  const hasLib = Boolean(st.garminconnectInstalled);
  const loggedIn = Boolean(st.garminSessionActive);
  const mfaPending = Boolean(state.mfaPending);
  const icu = st.intervals || { connected: false };

  const daysCount = Object.keys(state.data.dailySummaries || {}).length;
  const actsCount = (state.data.activities || []).length;
  const garminActs = (state.data.activities || []).filter((a) => a.source !== "intervals_icu").length;
  const icuActs = (state.data.activities || []).filter((a) => a.source === "intervals_icu").length;
  const sleepCount = Object.values(state.data.dailySummaries || {}).filter((d) => d.sleep?.totalSec).length;
  const devices = state.data.devices || [];
  const plannedCount = (state.plannedSessions || []).length;
  const maxBar = Math.max(1, daysCount, actsCount);

  const liveCount = (loggedIn ? 1 : 0) + (icu.connected ? 1 : 0) + 2;

  return `
    <header class="hero-header">
      <div>
        <div class="hero-eyebrow">${fmtHeroEyebrow(refDate, state.data.profile)}</div>
        <h1 class="hero-headline">
          <span class="hero-primary">${liveCount} moduly připojeny${loggedIn || icu.connected ? ", vše živě" : ""}.</span>
          <span class="hero-secondary"> ${actsCount} aktivit a ${daysCount} dní dat v paměti.</span>
        </h1>
        <div class="hero-meta">
          <span>Garmin Connect: ${loggedIn ? "Live" : "Nepřipojeno"}</span>
          <span class="sep">·</span>
          <span>Intervals.icu: ${icu.connected ? `Live (${escapeHtml(icu.athleteName || icu.athleteId)})` : "Připraveno k propojení"}</span>
          ${state.data.meta?.lastSyncAt ? `<span class="sep">·</span><span>Garmin sync ${new Date(state.data.meta.lastSyncAt).toLocaleString("cs-CZ")}</span>` : ""}
        </div>
      </div>
    </header>

    <div class="grid-12">
      <!-- Row 1 Left: Days of Data by Source -->
      <section class="glass-card col-4">
        <div class="card-top">
          <span class="card-eyebrow">Data podle zdroje</span>
          <span class="card-pill ${state.data.mode === "real" ? "live" : "warn"}">${state.data.mode === "real" ? "Live" : "Demo"}</span>
        </div>
        <div class="kpi-line" style="margin-bottom:10px">
          <span class="kpi-num sm" data-countup="${actsCount}">${actsCount}</span>
          <span class="kpi-unit">aktivit · ${daysCount} dní</span>
        </div>
        ${[
          { name: "Garmin Aktivity", val: garminActs, color: "#38BDF8" },
          { name: "Intervals.icu", val: icuActs, color: "#A78BFA" },
          { name: "Denní souhrny", val: daysCount, color: "#60A5FA" },
          { name: "Noci spánku", val: sleepCount, color: "#34D399" },
        ]
          .map(
            (r) => `
            <div class="source-bar-row">
              <span style="color:var(--text-secondary)">${r.name}</span>
              <div class="source-bar-track"><div class="source-bar-fill" style="width:${Math.max(4, Math.round((r.val / maxBar) * 100))}%;background:${r.color}"></div></div>
              <span style="text-align:right;font-family:var(--font-mono)">${r.val}</span>
            </div>
          `
          )
          .join("")}
        <div class="card-source">
          <span>Lokální store.json</span>
          <button id="btn-reset-demo" class="glass-chip">Obnovit demo</button>
        </div>
      </section>

      <!-- Row 1 Center: Garmin Connect Live -->
      <section class="glass-card col-4">
        <div class="card-top">
          <div style="display:flex;align-items:center;gap:8px">
            <span class="app-icon-badge" style="background:rgba(56,189,248,0.22);color:#38BDF8">▲</span>
            <span class="card-eyebrow">Garmin Connect</span>
          </div>
          <span class="card-pill ${loggedIn ? "live" : "info"}">${loggedIn ? "Live" : "OAuth"}</span>
        </div>
        ${!hasLib ? `<div class="notice-box warn">Spusť <code>pip install -r backend/requirements.txt</code>.</div>` : ""}
        ${
          loggedIn
            ? `
            <div class="kpi-line"><span class="kpi-num sm">${daysCount}</span><span class="kpi-unit">dní · relace aktivní</span></div>
            <div style="font-size:11px;color:var(--text-secondary);margin:6px 0 10px">Aktivity, spánek, HRV, Body Battery, stres, cviky z posilovny i zařízení.</div>
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
              <select id="sync-days" class="select">
                <option value="7">7 dní</option>
                <option value="14" selected>14 dní</option>
                <option value="30">30 dní</option>
                <option value="90">90 dní</option>
                <option value="180">180 dní</option>
              </select>
              <button id="btn-garmin-sync" class="btn btn-primary">Sync nyní</button>
              <button id="btn-garmin-logout" class="btn btn-danger">Odpojit</button>
            </div>
          `
            : `
            <form id="garmin-login-form" style="margin-top:2px">
              <div class="form-group"><label class="form-label" for="garmin-email">Garmin e-mail</label><input id="garmin-email" class="input" type="email" required /></div>
              <div class="form-group"><label class="form-label" for="garmin-password">Heslo</label><input id="garmin-password" class="input" type="password" required /></div>
              ${mfaPending ? `<div class="form-group"><label class="form-label" for="garmin-mfa">2FA kód</label><input id="garmin-mfa" class="input" type="text" required /></div>` : ""}
              <button type="submit" class="btn btn-primary" ${!hasLib ? "disabled" : ""}>${mfaPending ? "Ověřit 2FA" : "Přihlásit"}</button>
            </form>
          `
        }
        <div class="card-source"><span><span class="source-dot-inline"></span>OAuth token pouze lokálně</span></div>
      </section>

      <!-- Row 1 Right: Intervals.icu Live (Phase 4!) -->
      <section class="glass-card col-4">
        <div class="card-top">
          <div style="display:flex;align-items:center;gap:8px">
            <span class="app-icon-badge" style="background:rgba(167,139,250,0.24);color:#C4B5FD">∿</span>
            <span class="card-eyebrow">Intervals.icu</span>
          </div>
          <span class="card-pill ${icu.connected ? "live" : "info"}">${icu.connected ? "Live" : "API klíč"}</span>
        </div>
        ${
          icu.connected
            ? `
            <div class="kpi-line"><span class="kpi-num sm">${escapeHtml(icu.athleteName || icu.athleteId)}</span></div>
            <div style="font-size:11px;color:var(--text-secondary);margin:6px 0 10px">Stahuje reálné CTL/ATL, wellness, víceletou historii aktivit a plánované tréninky/závody.</div>
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
              <select id="icu-sync-days" class="select">
                <option value="90">90 dní</option>
                <option value="180" selected>180 dní</option>
                <option value="365">1 rok</option>
              </select>
              <button id="btn-icu-sync" class="btn btn-primary">Sync Intervals</button>
              <button id="btn-icu-logout" class="btn btn-danger">Odpojit</button>
            </div>
          `
            : `
            <form id="intervals-connect-form" style="margin-top:2px">
              <div class="form-group">
                <label class="form-label" for="icu-athlete-id">Athlete ID (např. i12345 nebo 0)</label>
                <input id="icu-athlete-id" class="input" type="text" placeholder="0" value="0" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="icu-api-key">Intervals.icu API Key (Settings → Developer)</label>
                <input id="icu-api-key" class="input" type="password" placeholder="Vlož API klíč…" required />
              </div>
              <button type="submit" class="btn btn-primary">Připojit Intervals.icu</button>
            </form>
          `
        }
        <div class="card-source"><span><span class="source-dot-inline" style="background:#A78BFA"></span>Uloženo v backend/data/intervals_config.json</span></div>
      </section>

      <!-- Row 2 Left: Garmin Export ZIP / JSON / FIT -->
      <section class="glass-card col-4">
        <div class="card-top">
          <div style="display:flex;align-items:center;gap:8px">
            <span class="app-icon-badge" style="background:rgba(52,211,153,0.2);color:#6EE7B7">↓</span>
            <span class="card-eyebrow">Garmin Export (ZIP / FIT)</span>
          </div>
          <span class="card-pill info">Offline import</span>
        </div>
        <div id="import-dropzone" class="dropzone">
          <div style="font-size:12px;font-weight:600;margin-bottom:3px">Přetáhni .zip, .gpx, .json nebo .fit</div>
          <div style="font-size:10.5px;color:var(--text-muted);margin-bottom:9px">Sloučí se bez duplicit · přidá GPS trasy do heatmapy</div>
          <input id="import-file-input" type="file" multiple accept=".zip,.json,.fit,.gpx" style="display:none" />
          <button type="button" id="btn-choose-files" class="btn btn-secondary">Vybrat soubory</button>
        </div>
        <div id="import-result"></div>
      </section>

      <!-- Row 2 Center: Calendar Sync / ICS -->
      <section class="glass-card col-4">
        <div class="card-top">
          <div style="display:flex;align-items:center;gap:8px">
            <span class="app-icon-badge" style="background:rgba(245,158,11,0.22);color:#FCD34D">📅</span>
            <span class="card-eyebrow">Kalendář &amp; Export (.ics)</span>
          </div>
          <span class="card-pill live">Připraveno</span>
        </div>
        <div class="kpi-line"><span class="kpi-num sm">${plannedCount}</span><span class="kpi-unit">naplánovaných tréninků</span></div>
        <div style="font-size:11px;color:var(--text-secondary);margin:6px 0 12px">
          Exportuje tvůj tréninkový plán i závody do standardního iCalendar souboru pro Google Calendar nebo Apple Calendar.
        </div>
        <div>
          <a class="btn btn-secondary" href="/api/calendar.ics" download="garmin-pulse-plan.ics">Stáhnout garmin-pulse-plan.ics</a>
        </div>
        <div class="card-source"><span><span class="source-dot-inline" style="background:#F59E0B"></span>RFC 5545 · Google / Apple Calendar</span></div>
      </section>

      <!-- Row 2 Right: Connected Devices (Video 00:00 bottom-right card) -->
      <section class="glass-card col-4">
        <div class="card-top">
          <span class="card-eyebrow">Připojená zařízení</span>
          <span class="card-pill live">${devices.length ? `${devices.length} zařízení` : "Aktivní"}</span>
        </div>
        <div class="exercise-list" style="margin-top:2px">
          ${
            devices.length
              ? devices
                  .slice(0, 4)
                  .map(
                    (d) => `
                    <div class="exercise-row">
                      <div>
                        <div style="font-weight:600;color:#fff">${escapeHtml(d.name)}</div>
                        <div style="font-size:10px;color:var(--text-muted)">FW ${escapeHtml(d.softwareVersion || "—")} · ${escapeHtml(d.status || "ACTIVE")}</div>
                      </div>
                      <span class="card-pill live">Garmin</span>
                    </div>
                  `
                  )
                  .join("")
              : `
                <div class="exercise-row">
                  <div>
                    <div style="font-weight:600;color:#fff">Garmin hodinky (${escapeHtml(state.data.profile?.name || "profil")})</div>
                    <div style="font-size:10px;color:var(--text-muted)">Při příštím syncu se automaticky načtou přesné modely zařízení</div>
                  </div>
                  <span class="card-pill ${loggedIn ? "live" : ""}">${loggedIn ? "Live" : "Offline"}</span>
                </div>
              `
          }
          ${
            state.data.trainingStatus?.statusPhrase
              ? `<div class="exercise-row"><span style="color:var(--text-secondary)">Garmin Training Status</span><span style="font-family:var(--font-mono);color:#7DD3FC">${escapeHtml(state.data.trainingStatus.statusPhrase)}</span></div>`
              : ""
          }
        </div>
        <div class="card-source"><span><span class="source-dot-inline"></span>Lokální FastAPI server · port 8787</span></div>
      </section>
    </div>
  `;
}

/* ==========================================================================
 * VIEW 7: HEATMAPA GPX TRAS (Mapy.com + OpenStreetMap)
 * ========================================================================== */
export function renderMapView(state) {
  const refDate = getReferenceDate(state.data);
  const allActs = state.data.activities || [];
  const gpsActsAll = allActs.filter((a) => Array.isArray(a.track) && a.track.filter((p) => typeof p.lat === "number" && typeof p.lng === "number").length >= 2);
  const mapRangeDays = state.mapRangeDays ?? 0; // 0 = Vše
  const cutoffIso = mapRangeDays > 0 ? isoDateOffset(refDate, -mapRangeDays) : null;
  const gpsInRange = cutoffIso ? gpsActsAll.filter((a) => !a.date || a.date >= cutoffIso) : gpsActsAll;

  const sportFilter = state.mapSportFilter || "all";
  const filteredGps = sportFilter === "all" ? gpsInRange : gpsInRange.filter((a) => a.sport === sportFilter);
  const totalKm = filteredGps.reduce((s, a) => s + (a.distanceKm || 0), 0);

  const mapyConfigured = Boolean(state.backendStatus?.mapyConfigured);
  const activeStyle = state.mapStyle || (mapyConfigured ? "mapy-outdoor" : "osm-dark");
  const activeMode = state.mapMode || "heat";
  const showMapyForm = Boolean(state.showMapyKeyForm);

  const presentSports = [...new Set(gpsInRange.map((a) => a.sport).filter(Boolean))];
  const sportChips = [["all", `Vše (${gpsInRange.length})`], ...presentSports.map((s) => [s, sportInfo(s).label])];
  const garminLoggedIn = Boolean(state.backendStatus?.garminSessionActive);
  const missingGpsCount = allActs.filter((a) => a.source === "garmin_live" && !a.track?.length && (a.distanceKm || 0) > 0.2).length;

  return `
    <header class="hero-header">
      <div>
        <div class="hero-eyebrow">${fmtHeroEyebrow(refDate, state.data.profile)}</div>
        <h1 class="hero-headline">
          <span class="hero-primary">Heatmapa tvých tras.</span>
          <span class="hero-secondary"> ${filteredGps.length} GPS tras · ${totalKm.toFixed(0)} km zmapováno.</span>
        </h1>
        <div class="hero-meta">
          <span id="map-style-meta">Podklad: ${MAP_STYLES[activeStyle]?.label || "OpenStreetMap"}</span>
          <span class="sep">·</span>
          <span>Mapy.com: ${mapyConfigured ? "Aktivní (vlastní API klíč)" : "Volitelný bezplatný klíč"}</span>
          ${missingGpsCount > 0 ? `<span class="sep">·</span><span>${missingGpsCount} Garmin aktivit čeká na stažení GPS</span>` : ""}
        </div>
      </div>
      <div class="hero-actions">
        ${
          garminLoggedIn
            ? `<button class="btn btn-primary" id="btn-sync-gps-tracks">Stáhnout GPS z Garminu</button>`
            : ""
        }
        <input id="map-gpx-input" type="file" multiple accept=".gpx,.fit,.zip" style="display:none" />
        <button class="btn btn-secondary" id="btn-upload-gpx">+ Nahrát .gpx / .fit</button>
        <button class="btn btn-secondary" id="btn-toggle-mapy-key">${mapyConfigured ? "Mapy.com klíč ✓" : "Připojit Mapy.com"}</button>
      </div>
    </header>

    ${
      showMapyForm
        ? `
        <section class="glass-card" style="margin-bottom:12px">
          <div class="card-top">
            <span class="card-eyebrow">Mapy.com (Seznam) – bezplatný osobní API klíč (250 000 dlaždic/měsíc zdarma)</span>
            <span class="card-pill info">developer.mapy.com</span>
          </div>
          <form id="mapy-key-form" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <input id="mapy-api-key-input" class="input" type="password" placeholder="Vlož Mapy.com API klíč (uloží se jen lokálně do backend/data/mapy_config.json)…" style="flex:1;min-width:260px" />
            <button type="submit" class="btn btn-primary">Uložit &amp; aktivovat Mapy.com</button>
            ${mapyConfigured ? `<button type="button" id="btn-clear-mapy-key" class="btn btn-danger">Odstranit klíč</button>` : ""}
          </form>
        </section>
      `
        : ""
    }

    <section class="glass-card">
      <div class="card-top" style="flex-wrap:wrap">
        <div class="sessions-toolbar" style="margin:0">
          ${Object.entries(MAP_STYLES)
            .map(([key, def]) => {
              const locked = def.needsMapyKey && !mapyConfigured;
              return `<button class="glass-chip ${activeStyle === key ? "active" : ""}" data-map-style="${key}" title="${locked ? "Vyžaduje bezplatný API klíč z developer.mapy.com" : def.label}">${def.label}${locked ? " 🔒" : ""}</button>`;
            })
            .join("")}
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <div class="mini-pill-group" title="Časové období zobrazených tras">
            ${[
              [7, "7d"],
              [30, "30d"],
              [90, "90d"],
              [365, "1r"],
              [0, "Vše"],
            ]
              .map(
                ([days, lbl]) =>
                  `<button class="mini-pill-btn ${mapRangeDays === days ? "active" : ""}" data-map-range="${days}">${lbl}</button>`
              )
              .join("")}
          </div>
          <div class="mini-pill-group">
            <button class="mini-pill-btn ${activeMode === "heat" ? "active" : ""}" data-map-mode="heat">Termální heatmapa</button>
            <button class="mini-pill-btn ${activeMode === "sport" ? "active" : ""}" data-map-mode="sport">Podle sportu</button>
          </div>
        </div>
      </div>

      ${
        sportChips.length > 1
          ? `<div class="sessions-toolbar" style="margin:4px 0 9px">
              ${sportChips.map(([k, l]) => `<button class="glass-chip ${sportFilter === k ? "active" : ""}" data-map-sport="${k}">${l}</button>`).join("")}
            </div>`
          : ""
      }

      <div id="gpx-heatmap-stage" class="heatmap-stage">
        <canvas class="heatmap-canvas"></canvas>
        <div class="map-overlay-controls">
          <button class="map-ctrl-btn" id="map-zoom-in" title="Přiblížit">+</button>
          <button class="map-ctrl-btn" id="map-zoom-out" title="Oddálit">−</button>
          <button class="map-ctrl-btn" id="map-fit" title="Vycentrovat na trasy">⌖</button>
        </div>
        <div class="map-legend-overlay">
          ${
            activeMode === "heat"
              ? `<span>Méně</span><span class="heat-gradient-bar"></span><span>Časté trasy</span>`
              : `<span>Barvy dle sportu · táhni myší &amp; kolečkem přibližuj</span>`
          }
        </div>
        <div class="map-attribution"></div>
        ${
          filteredGps.length === 0
            ? `
            <div style="position:absolute;inset:0;display:grid;place-items:center;pointer-events:none;padding:20px">
              <div class="glass-card" style="max-width:440px;text-align:center;pointer-events:auto">
                <div style="font-size:15px;font-weight:600;margin-bottom:5px">Zatím nejsou načtené žádné GPS trasy</div>
                <div style="font-size:12px;color:var(--text-secondary)">
                  Klikni nahoře na <strong>Stáhnout GPS z Garminu</strong> (stáhne reálné trasy tvých outdoor aktivit), nebo nahraj libovolné <strong>.gpx / .fit</strong> soubory.
                </div>
              </div>
            </div>
          `
            : ""
        }
      </div>
    </section>
  `;
}

/* ==========================================================================
 * MODAL: ACTIVITY DETAIL (with lazy Garmin GPS / HR / Laps / Strength Sets)
 * ========================================================================== */
export function renderActivityDetailBody(act, { loadingDetails = false } = {}) {
  const hrPoints = (act.track || []).map((p) => p.hr).filter((v) => v != null);
  const altPoints = (act.track || []).map((p) => p.alt).filter((v) => v != null);
  const aero = act.aerobicTE != null ? Number(act.aerobicTE).toFixed(1) : null;
  const load = computeActivityLoad(act);

  return `
    <div class="detail-kpis">
      <div class="detail-kpi"><div class="mini-stat-label">Vzdálenost</div><div class="mini-stat-val" style="font-size:16px">${act.distanceKm > 0 ? act.distanceKm.toFixed(2) + " km" : "—"}</div></div>
      <div class="detail-kpi"><div class="mini-stat-label">Čas</div><div class="mini-stat-val" style="font-size:16px">${fmtDuration(act.durationSec)}</div></div>
      <div class="detail-kpi"><div class="mini-stat-label">${act.sport === "cycling" ? "Prům. rychlost" : "Prům. tempo"}</div><div class="mini-stat-val" style="font-size:16px">${fmtPaceOrSpeed(act)}</div></div>
      <div class="detail-kpi"><div class="mini-stat-label">Prům. / Max tep</div><div class="mini-stat-val" style="font-size:16px">${act.avgHr ?? "—"} / ${act.maxHr ?? "—"}</div></div>
      <div class="detail-kpi"><div class="mini-stat-label">Převýšení</div><div class="mini-stat-val">${act.elevationGainM || 0} m</div></div>
      <div class="detail-kpi"><div class="mini-stat-label">Kalorie</div><div class="mini-stat-val">${act.calories || 0} kcal</div></div>
      <div class="detail-kpi"><div class="mini-stat-label">Výkon / Kadence</div><div class="mini-stat-val">${act.avgPowerW ? act.avgPowerW + " W" : "—"}${act.avgCadence ? " · " + act.avgCadence : ""}</div></div>
      <div class="detail-kpi"><div class="mini-stat-label">Tréninkový efekt</div><div class="mini-stat-val">${aero != null ? `Aer ${aero}` : "—"} · Zátěž ${load}</div></div>
    </div>

    ${loadingDetails ? `<div class="notice-box">Načítám GPS trasu, tepové zóny, mezičasy a cviky z Garmin Connect…</div>` : ""}

    ${act.track && act.track.length >= 2 ? `<div class="glass-card" style="padding:12px"><div class="card-eyebrow" style="margin-bottom:8px">Mapa trasy (GPS)</div>${routeMapSVG(act.track)}</div>` : ""}

    ${hrPoints.length >= 2 ? `<div class="glass-card" style="padding:12px"><div class="card-eyebrow" style="margin-bottom:6px">Průběh tepové frekvence</div>${areaCurveSVG(hrPoints, { color: "#F43F5E", height: 88, unit: "bpm" })}</div>` : ""}

    ${altPoints.length >= 2 ? `<div class="glass-card" style="padding:12px"><div class="card-eyebrow" style="margin-bottom:6px">Výškový profil (m n. m.)</div>${areaCurveSVG(altPoints, { color: "#34D399", height: 78, unit: "m" })}</div>` : ""}

    ${
      act.hrZones && act.hrZones.length
        ? `
        <div class="glass-card" style="padding:12px">
          <div class="card-eyebrow" style="margin-bottom:8px">Zóny tepové frekvence</div>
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
      act.exerciseSets && act.exerciseSets.length
        ? `
        <div class="glass-card" style="padding:12px">
          <div class="card-eyebrow" style="margin-bottom:8px">Silové cviky &amp; série (${act.exerciseSets.length})</div>
          <table class="laps-table">
            <thead><tr><th>Cvik</th><th>Opakování</th><th>Váha</th><th>Objem</th></tr></thead>
            <tbody>
              ${act.exerciseSets
                .map(
                  (s) => `
                  <tr>
                    <td style="font-family:var(--font-sans);color:#fff">${escapeHtml(s.name)}</td>
                    <td>${s.reps || "—"}×</td>
                    <td>${s.weightKg > 0 ? s.weightKg + " kg" : "vlastní"}</td>
                    <td>${s.weightKg > 0 && s.reps > 0 ? Math.round(s.weightKg * s.reps) + " kg" : "—"}</td>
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

    ${
      act.laps && act.laps.length
        ? `
        <div class="glass-card" style="padding:12px">
          <div class="card-eyebrow" style="margin-bottom:8px">Mezičasy (Kola)</div>
          <table class="laps-table">
            <thead><tr><th>Kolo</th><th>Vzdálenost</th><th>Čas</th><th>Tep</th><th>Výkon</th></tr></thead>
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
