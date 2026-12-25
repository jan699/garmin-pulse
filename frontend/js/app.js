import { generateDemoDataset } from "./demoData.js";
import { attachChartTooltips } from "./charts.js";
import { GpxHeatmapController, MAP_STYLES } from "./heatmap.js";
import {
  DEFAULT_PREFERENCES,
  MUSCLE_LABELS,
  getReferenceDate,
  isoDateOffset,
  computeMuscleLoad,
} from "./analytics.js";
import {
  renderFitness,
  renderCalendar,
  renderSeason,
  renderStrength,
  renderMyDay,
  renderMapView,
  renderConnections,
  renderActivityDetailBody,
  sportInfo,
  fmtCzechDate,
  getPrefs,
  escapeHtml,
} from "./views.js";

const VIEW_ORDER = ["fitness", "calendar", "season", "strength", "myday", "map", "connections"];
const VIEW_LABELS = {
  fitness: "Kondice & Tréninky",
  calendar: "Plán & Kalendář",
  season: "Sezóna & Závody",
  strength: "Síla & Svaly",
  myday: "Dnes & Zdraví",
  map: "Heatmapa GPX",
  connections: "Připojení & Sync",
};
const WALLPAPERS = [
  { id: "dawn", label: "Alpské svítání" },
  { id: "aurora", label: "Severská noc" },
  { id: "dusk", label: "Alpský západ" },
];

function loadLocalJson(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}

const state = {
  view: "fitness",
  fitnessWindow: 60,
  healthRange: 30,
  selectedDate: null,
  calendarYear: null,
  calendarMonth: null,
  selectedExerciseIdx: 0,
  selectedMuscle: null,
  mapStyle: "osm-dark",
  mapMode: "heat",
  mapSportFilter: "all",
  mapRangeDays: 0,
  showMapyKeyForm: false,
  filters: { sport: "all", query: "" },
  data: generateDemoDataset(),
  preferences: loadLocalJson("garmin_pulse_prefs", {}),
  plannedSessions: loadLocalJson("garmin_pulse_planned", []),
  strengthLog: loadLocalJson("garmin_pulse_strength_log", []),
  backendStatus: null,
  mfaPending: false,
};

const viewRoot = document.getElementById("view-root");
const footerStatus = document.getElementById("footer-status");
const modal = document.getElementById("activity-modal");
const modalTitle = document.getElementById("modal-title");
const modalSubtitle = document.getElementById("modal-subtitle");
const modalSportRow = document.getElementById("modal-sport-row");
const modalBody = document.getElementById("modal-body");
const planModal = document.getElementById("plan-modal");
const goalModal = document.getElementById("goal-modal");
const strengthModal = document.getElementById("strength-modal");
const cmdModal = document.getElementById("cmd-modal");
const cmdInput = document.getElementById("cmd-input");
const cmdResults = document.getElementById("cmd-results");
const toastEl = document.getElementById("toast");

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add("hidden"), 3800);
}

function applyWallpaper(id) {
  const valid = WALLPAPERS.find((w) => w.id === id) ? id : "dawn";
  document.body.dataset.wallpaper = valid;
  const btn = document.getElementById("dock-wallpaper");
  const wpObj = WALLPAPERS.find((w) => w.id === valid);
  if (btn && wpObj) btn.setAttribute("data-tooltip", `Tapeta: ${wpObj.label}`);
}

async function savePreferences(partial) {
  state.preferences = { ...state.preferences, ...partial };
  localStorage.setItem("garmin_pulse_prefs", JSON.stringify(state.preferences));
  try {
    await fetch("/api/preferences", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preferences: state.preferences }),
    });
  } catch {
    // localStorage fallback active
  }
}

async function savePlannedSessions(list) {
  state.plannedSessions = [...list].sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  localStorage.setItem("garmin_pulse_planned", JSON.stringify(state.plannedSessions));
  try {
    await fetch("/api/planned-sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plannedSessions: state.plannedSessions }),
    });
  } catch {
    // localStorage fallback active
  }
}

async function saveStrengthLog(list) {
  state.strengthLog = list;
  localStorage.setItem("garmin_pulse_strength_log", JSON.stringify(list));
  try {
    await fetch("/api/strength-log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ strengthLog: list }),
    });
  } catch {
    // localStorage fallback active
  }
}

async function fetchBackendData() {
  try {
    const [stRes, dataRes] = await Promise.all([fetch("/api/status"), fetch("/api/data")]);
    if (stRes.ok) state.backendStatus = await stRes.json();
    if (dataRes.ok) {
      const payload = await dataRes.json();
      if (payload.preferences && Object.keys(payload.preferences).length > 0) {
        state.preferences = { ...state.preferences, ...payload.preferences };
      }
      if (Array.isArray(payload.plannedSessions) && payload.plannedSessions.length > 0) {
        state.plannedSessions = payload.plannedSessions;
      }
      if (Array.isArray(payload.strengthLog) && payload.strengthLog.length > 0) {
        state.strengthLog = payload.strengthLog;
      }
      if (
        payload.mode === "real" &&
        (Object.keys(payload.dailySummaries || {}).length > 0 || (payload.activities || []).length > 0)
      ) {
        state.data = payload;
      } else {
        state.data = generateDemoDataset();
      }
    }
  } catch {
    state.data = generateDemoDataset();
  }

  applyWallpaper(state.preferences.wallpaper || "dawn");

  const dates = Object.keys(state.data.dailySummaries || {}).sort();
  if (!state.selectedDate || !state.data.dailySummaries?.[state.selectedDate]) {
    state.selectedDate = dates.length ? dates[dates.length - 1] : null;
  }

  const refDate = getReferenceDate(state.data);
  if (state.calendarYear == null) {
    state.calendarYear = refDate.getFullYear();
    state.calendarMonth = refDate.getMonth();
  }

  updateFooterStatus();
  render();
}

function updateFooterStatus() {
  if (!footerStatus) return;
  const profileName = state.data.profile?.name || "Garmin Uživatel";
  const actCount = (state.data.activities || []).length;
  const dayCount = Object.keys(state.data.dailySummaries || {}).length;
  const icu = state.backendStatus?.intervals?.connected ? " + Intervals.icu" : "";
  const modeLbl = state.data.mode === "demo" ? "Demo data (90 dní)" : `Garmin Live${icu}`;
  footerStatus.textContent = `${profileName} · ${modeLbl} · ${actCount} aktivit · ${dayCount} dní`;
}

function setView(viewName) {
  if (!VIEW_ORDER.includes(viewName)) return;
  state.view = viewName;
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === viewName);
  });
  render(true);
}

function stepView(delta) {
  const idx = VIEW_ORDER.indexOf(state.view);
  setView(VIEW_ORDER[(idx + delta + VIEW_ORDER.length) % VIEW_ORDER.length]);
}

/* ---------- Smooth Count-Up Animation for Hero KPIs ---------- */
function runCountUpAnimations() {
  viewRoot.querySelectorAll("[data-countup]").forEach((el) => {
    const target = parseFloat(el.dataset.countup);
    if (!Number.isFinite(target) || target === 0) return;
    const decimals = Number(el.dataset.decimals || 0);
    const suffix = el.dataset.suffix || "";
    const dur = 360;
    const start = performance.now();
    const from = target * 0.65;
    function tick(now) {
      const p = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      const cur = from + (target - from) * eased;
      el.textContent =
        decimals > 0
          ? cur.toFixed(decimals) + suffix
          : Math.round(cur).toLocaleString("cs-CZ") + suffix;
      if (p < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
}

/* ---------- Activity Detail Modal with Lazy Garmin Fetch ---------- */
async function openActivityModal(actId) {
  const acts = state.data.activities || [];
  const actIdx = acts.findIndex((a) => String(a.id) === String(actId));
  if (actIdx < 0) return;
  let act = acts[actIdx];

  const sp = sportInfo(act.sport);
  modalSportRow.innerHTML = `<span class="card-pill info">${sp.label}</span>`;
  modalTitle.textContent = act.name;
  modalSubtitle.textContent = `${fmtCzechDate(act.date)}${act.location ? " · " + act.location : ""}`;

  const needsFetch =
    !act.detailsLoaded &&
    (!act.track || act.track.length === 0) &&
    act.source === "garmin_live" &&
    state.backendStatus?.garminSessionActive;

  modalBody.innerHTML = renderActivityDetailBody(act, { loadingDetails: needsFetch });
  attachChartTooltips(modalBody);
  modal.classList.remove("hidden");

  if (needsFetch) {
    try {
      const res = await fetch(`/api/garmin/activity/${encodeURIComponent(act.id)}/details`);
      if (res.ok) {
        const payload = await res.json();
        if (payload.activity) {
          acts[actIdx] = { ...act, ...payload.activity };
          act = acts[actIdx];
          if (!modal.classList.contains("hidden")) {
            modalBody.innerHTML = renderActivityDetailBody(act, { loadingDetails: false });
            attachChartTooltips(modalBody);
          }
        }
      }
    } catch {
      if (!modal.classList.contains("hidden")) {
        modalBody.innerHTML = renderActivityDetailBody(act, { loadingDetails: false });
      }
    }
  }
}

function closeAllModals() {
  modal.classList.add("hidden");
  planModal.classList.add("hidden");
  goalModal.classList.add("hidden");
  strengthModal.classList.add("hidden");
  cmdModal.classList.add("hidden");
}

/* ---------- Editable Calendar Planned Workout Modal ---------- */
function openPlanModal({ date = null, planId = null } = {}) {
  const existing = planId ? state.plannedSessions.find((p) => String(p.id) === String(planId)) : null;
  const refIso = isoDateOffset(getReferenceDate(state.data), 1);

  document.getElementById("plan-modal-title").textContent = existing ? "Upravit plánovaný trénink" : "Naplánovat trénink";
  document.getElementById("plan-id").value = existing ? existing.id : "";
  document.getElementById("plan-date").value = existing?.date || date || refIso;
  document.getElementById("plan-sport").value = existing?.sport || "running";
  document.getElementById("plan-title").value = existing?.title || "";
  document.getElementById("plan-duration").value = existing?.durationMin || 55;
  document.getElementById("plan-zone").value = existing?.targetZone || "Z2–Z3";
  document.getElementById("plan-notes").value = existing?.notes || "";
  document.getElementById("plan-delete").classList.toggle("hidden", !existing);
  planModal.classList.remove("hidden");
}

/* ---------- Multi-Race Manager Modal ---------- */
function renderRacesManagerList() {
  const container = document.getElementById("races-manager-list");
  if (!container) return;
  const races = getPrefs(state).races;
  container.innerHTML = races
    .map(
      (r) => `
      <div class="race-mgr-row">
        <div>
          <div style="font-weight:600;color:#fff">${escapeHtml(r.name)} <span class="card-pill info" style="margin-left:4px">${escapeHtml(r.priority || "A")}</span></div>
          <div style="font-size:11px;color:var(--text-muted)">${r.date} · ${sportInfo(r.sport || "running").label} · Cíl ${escapeHtml(r.targetTime)} · CTL ${r.targetCtl || 58}</div>
        </div>
        <div style="display:flex;gap:6px">
          <button type="button" class="glass-chip" data-edit-race="${escapeHtml(r.id)}">Upravit</button>
          ${races.length > 1 ? `<button type="button" class="glass-chip" style="color:#fda4af" data-del-race="${escapeHtml(r.id)}">Smazat</button>` : ""}
        </div>
      </div>
    `
    )
    .join("");

  container.querySelectorAll("[data-edit-race]").forEach((btn) => {
    btn.addEventListener("click", () => populateRaceForm(btn.dataset.editRace));
  });
  container.querySelectorAll("[data-del-race]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const next = getPrefs(state).races.filter((r) => String(r.id) !== String(btn.dataset.delRace));
      await savePreferences({ races: next });
      renderRacesManagerList();
      populateRaceForm(next[0]?.id);
      render();
      showToast("Závod odstraněn.");
    });
  });
}

function populateRaceForm(raceId = null) {
  const races = getPrefs(state).races;
  const r = raceId ? races.find((x) => String(x.id) === String(raceId)) : null;
  document.getElementById("goal-form-heading").textContent = r ? `Upravit závod: ${r.name}` : "Přidat nový závod";
  document.getElementById("goal-race-id").value = r ? r.id : "";
  document.getElementById("goal-name").value = r?.name || "";
  document.getElementById("goal-sport").value = r?.sport || "running";
  document.getElementById("goal-date").value = r?.date || "2027-06-15";
  document.getElementById("goal-priority").value = r?.priority || "B";
  document.getElementById("goal-time").value = r?.targetTime || "";
  document.getElementById("goal-pace").value = r?.targetPace || "";
  document.getElementById("goal-ctl").value = r?.targetCtl || 58;
  document.getElementById("goal-threshold-hr").value = state.preferences?.thresholdHr || DEFAULT_PREFERENCES.thresholdHr;
}

function openGoalModal() {
  renderRacesManagerList();
  populateRaceForm(getPrefs(state).races[0]?.id);
  goalModal.classList.remove("hidden");
}

/* ---------- Quick Strength Log Modal ---------- */
function openStrengthModal() {
  document.getElementById("str-date").value = isoDateOffset(getReferenceDate(state.data), 0);
  strengthModal.classList.remove("hidden");
}

/* ---------- Command Palette (Ctrl+K) ---------- */
function openCmdPalette() {
  cmdInput.value = "";
  renderCmdResults("");
  cmdModal.classList.remove("hidden");
  setTimeout(() => cmdInput.focus(), 20);
}

function renderCmdResults(q) {
  const term = (q || "").trim().toLowerCase();
  const items = [];

  for (const v of VIEW_ORDER) {
    const label = VIEW_LABELS[v];
    if (!term || label.toLowerCase().includes(term)) {
      items.push({ kind: "Obrazovka", title: label, sub: "Přepnout pohled", action: () => setView(v) });
    }
  }

  for (const wp of WALLPAPERS) {
    if (!term || wp.label.toLowerCase().includes(term) || "tapeta".includes(term)) {
      items.push({
        kind: "Tapeta",
        title: wp.label,
        sub: "Změnit atmosféru pozadí",
        action: async () => {
          applyWallpaper(wp.id);
          await savePreferences({ wallpaper: wp.id });
          showToast(`Tapeta: ${wp.label}`);
        },
      });
    }
  }

  const acts = (state.data.activities || [])
    .filter((a) => !term || `${a.name} ${a.date} ${sportInfo(a.sport).label}`.toLowerCase().includes(term))
    .slice(0, 8);
  for (const a of acts) {
    items.push({
      kind: sportInfo(a.sport).label,
      title: a.name,
      sub: `${fmtCzechDate(a.date)}${a.distanceKm > 0 ? " · " + a.distanceKm.toFixed(1) + " km" : ""}`,
      action: () => openActivityModal(a.id),
    });
  }

  cmdResults.innerHTML =
    items
      .slice(0, 12)
      .map(
        (it, idx) => `
        <button class="cmd-item" data-cmd-idx="${idx}">
          <div>
            <div style="font-size:12.5px;font-weight:500;color:#fff">${escapeHtml(it.title)}</div>
            <div style="font-size:10.5px;color:var(--text-muted)">${escapeHtml(it.sub)}</div>
          </div>
          <span class="card-pill">${escapeHtml(it.kind)}</span>
        </button>
      `
      )
      .join("") || `<div style="padding:18px;text-align:center;color:var(--text-muted)">Nic nenalezeno.</div>`;

  cmdResults.querySelectorAll("[data-cmd-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const it = items[Number(btn.dataset.cmdIdx)];
      closeAllModals();
      it?.action();
    });
  });
}

let activeHeatmapCtrl = null;

/* ---------- Render Dispatcher ---------- */
function render(animate = false) {
  if (activeHeatmapCtrl) {
    activeHeatmapCtrl.destroy();
    activeHeatmapCtrl = null;
  }

  if (state.view === "fitness") {
    viewRoot.innerHTML = renderFitness(state);
    bindFitnessEvents();
  } else if (state.view === "calendar") {
    viewRoot.innerHTML = renderCalendar(state);
    bindCalendarEvents();
  } else if (state.view === "season") {
    viewRoot.innerHTML = renderSeason(state);
    bindSeasonEvents();
  } else if (state.view === "strength") {
    viewRoot.innerHTML = renderStrength(state);
    bindStrengthEvents();
  } else if (state.view === "myday") {
    viewRoot.innerHTML = renderMyDay(state);
    bindMyDayEvents();
  } else if (state.view === "map") {
    viewRoot.innerHTML = renderMapView(state);
    bindMapEvents();
  } else if (state.view === "connections") {
    viewRoot.innerHTML = renderConnections(state);
    bindSyncEvents();
  }

  bindActivityRowClicks();
  attachChartTooltips(viewRoot);
  if (animate) runCountUpAnimations();
}

function bindActivityRowClicks() {
  viewRoot.querySelectorAll(".activity-row").forEach((row) => {
    row.addEventListener("click", (e) => {
      e.stopPropagation();
      openActivityModal(row.dataset.activityId);
    });
  });
}

function bindFitnessEvents() {
  document.getElementById("quick-go-sync")?.addEventListener("click", () => setView("connections"));

  viewRoot.querySelectorAll("[data-fitness-win]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.fitnessWindow = Number(btn.dataset.fitnessWin);
      render();
    });
  });

  viewRoot.querySelectorAll("[data-sport-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.filters.sport = btn.dataset.sportFilter;
      render();
    });
  });

  const searchEl = document.getElementById("act-search");
  if (searchEl) {
    searchEl.addEventListener("input", (e) => {
      state.filters.query = e.target.value;
      render();
      const refreshed = document.getElementById("act-search");
      if (refreshed) {
        refreshed.focus();
        refreshed.setSelectionRange(refreshed.value.length, refreshed.value.length);
      }
    });
  }
}

function bindCalendarEvents() {
  document.getElementById("btn-add-plan")?.addEventListener("click", () => openPlanModal());

  document.getElementById("cal-prev")?.addEventListener("click", () => {
    state.calendarMonth -= 1;
    if (state.calendarMonth < 0) {
      state.calendarMonth = 11;
      state.calendarYear -= 1;
    }
    render();
  });
  document.getElementById("cal-next")?.addEventListener("click", () => {
    state.calendarMonth += 1;
    if (state.calendarMonth > 11) {
      state.calendarMonth = 0;
      state.calendarYear += 1;
    }
    render();
  });

  viewRoot.querySelectorAll("[data-cal-date]").forEach((cell) => {
    cell.addEventListener("click", () => openPlanModal({ date: cell.dataset.calDate }));
  });

  viewRoot.querySelectorAll(".planned-pill").forEach((pill) => {
    pill.addEventListener("click", (e) => {
      e.stopPropagation();
      openPlanModal({ planId: pill.dataset.planId });
    });
  });
}

function bindSeasonEvents() {
  document.getElementById("btn-edit-goal")?.addEventListener("click", openGoalModal);
}

function bindStrengthEvents() {
  document.getElementById("btn-open-strength-log")?.addEventListener("click", openStrengthModal);
  document.getElementById("btn-clear-muscle")?.addEventListener("click", () => {
    state.selectedMuscle = null;
    render();
  });

  viewRoot.querySelectorAll("[data-ex-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedExerciseIdx = Number(btn.dataset.exIdx);
      render();
    });
  });

  const refDate = getReferenceDate(state.data);
  const muscle = computeMuscleLoad(state.data.activities || [], refDate, 28, state.strengthLog);
  const pill = document.getElementById("muscle-hover-pill");

  viewRoot.querySelectorAll(".muscle-region").forEach((el) => {
    el.addEventListener("mouseenter", () => {
      const key = el.dataset.muscle;
      if (pill && key) pill.textContent = `${MUSCLE_LABELS[key] || key}: ${muscle.sets[key] || 0} sérií`;
    });
    el.addEventListener("mouseleave", () => {
      if (pill) {
        pill.textContent = state.selectedMuscle
          ? `${MUSCLE_LABELS[state.selectedMuscle]}: ${muscle.sets[state.selectedMuscle]} sérií`
          : "Klikni na sval";
      }
    });
    el.addEventListener("click", () => {
      const key = el.dataset.muscle;
      state.selectedMuscle = state.selectedMuscle === key ? null : key;
      render();
    });
  });
}

function bindMapEvents() {
  const stageEl = document.getElementById("gpx-heatmap-stage");
  const refDate = getReferenceDate(state.data);
  const allActs = state.data.activities || [];
  const mapRangeDays = state.mapRangeDays ?? 0;
  const cutoffIso = mapRangeDays > 0 ? isoDateOffset(refDate, -mapRangeDays) : null;
  const sportFilter = state.mapSportFilter || "all";
  const tracks = allActs
    .filter((a) => (!cutoffIso || !a.date || a.date >= cutoffIso) && (sportFilter === "all" || a.sport === sportFilter))
    .map((a) => ({
      id: a.id,
      name: a.name,
      sport: a.sport,
      color: sportInfo(a.sport).color,
      points: (a.track || []).filter((p) => typeof p.lat === "number" && typeof p.lng === "number"),
    }))
    .filter((t) => t.points.length >= 2);

  const mapyConfigured = Boolean(state.backendStatus?.mapyConfigured);
  const styleKey =
    MAP_STYLES[state.mapStyle]?.needsMapyKey && !mapyConfigured ? "osm-dark" : state.mapStyle || "osm-dark";

  if (stageEl) {
    activeHeatmapCtrl = new GpxHeatmapController(stageEl, {
      style: styleKey,
      mode: state.mapMode || "heat",
      tracks,
    });
  }

  document.getElementById("map-zoom-in")?.addEventListener("click", () => activeHeatmapCtrl?.zoomBy(0.5));
  document.getElementById("map-zoom-out")?.addEventListener("click", () => activeHeatmapCtrl?.zoomBy(-0.5));
  document.getElementById("map-fit")?.addEventListener("click", () => {
    activeHeatmapCtrl?.fitTracks();
    activeHeatmapCtrl?.requestRender();
  });

  viewRoot.querySelectorAll("[data-map-range]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.mapRangeDays = Number(btn.dataset.mapRange);
      render();
    });
  });

  viewRoot.querySelectorAll("[data-map-style]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.mapStyle;
      if (MAP_STYLES[key]?.needsMapyKey && !state.backendStatus?.mapyConfigured) {
        state.showMapyKeyForm = true;
        showToast("Pro Mapy.com zadej zdarma svůj API klíč z developer.mapy.com.");
        render();
        return;
      }
      state.mapStyle = key;
      activeHeatmapCtrl?.setStyle(key);
      const metaEl = document.getElementById("map-style-meta");
      if (metaEl) metaEl.textContent = `Podklad: ${MAP_STYLES[key]?.label || key}`;
      viewRoot.querySelectorAll("[data-map-style]").forEach((b) => b.classList.toggle("active", b.dataset.mapStyle === key));
    });
  });

  viewRoot.querySelectorAll("[data-map-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.mapMode = btn.dataset.mapMode;
      render();
    });
  });

  viewRoot.querySelectorAll("[data-map-sport]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.mapSportFilter = btn.dataset.mapSport;
      render();
    });
  });

  document.getElementById("btn-toggle-mapy-key")?.addEventListener("click", () => {
    state.showMapyKeyForm = !state.showMapyKeyForm;
    render();
  });

  document.getElementById("mapy-key-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const apiKey = document.getElementById("mapy-api-key-input")?.value.trim() || "";
    if (!apiKey) return;
    try {
      const res = await fetch("/api/mapy/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey }),
      });
      if (!res.ok) throw new Error("Restartuj server.py pro aktivaci Mapy.com proxy.");
      state.showMapyKeyForm = false;
      state.mapStyle = "mapy-outdoor";
      showToast("Mapy.com klíč uložen! Přepínám na Mapy.com Turistická.");
      await fetchBackendData();
    } catch (err) {
      showToast(`Chyba: ${err.message}`);
    }
  });

  document.getElementById("btn-clear-mapy-key")?.addEventListener("click", async () => {
    await fetch("/api/mapy/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey: "" }),
    });
    state.mapStyle = "osm-dark";
    state.showMapyKeyForm = false;
    showToast("Mapy.com klíč odstraněn.");
    await fetchBackendData();
  });

  const gpxInput = document.getElementById("map-gpx-input");
  document.getElementById("btn-upload-gpx")?.addEventListener("click", () => gpxInput?.click());
  gpxInput?.addEventListener("change", async (e) => {
    const files = e.target.files;
    if (!files || !files.length) return;
    showToast(`Importuji ${files.length} GPX/FIT souborů…`);
    const fd = new FormData();
    for (const f of files) fd.append("files", f);
    try {
      const res = await fetch("/api/import", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        showToast(data.detail || "Import selhal.");
        return;
      }
      showToast(`Hotovo! Načteno ${data.stats.activityCount} tras.`);
      await fetchBackendData();
    } catch (err) {
      showToast(`Chyba importu: ${err.message}`);
    }
  });

  document.getElementById("btn-sync-gps-tracks")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "Stahuji GPS trasy…";
    showToast("Stahuji GPS trasy z Garmin Connect (může trvat 15–30 s)…");
    try {
      const res = await fetch("/api/garmin/sync-tracks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit: 25 }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.detail || "Stažení GPS tras selhalo (restartuj server.py).");
        btn.disabled = false;
        btn.textContent = "Stáhnout GPS z Garminu";
        return;
      }
      showToast(`Staženo ${data.withGps} GPS tras (z ${data.fetched} aktivit).`);
      await fetchBackendData();
    } catch (err) {
      showToast(`Chyba: ${err.message}`);
      btn.disabled = false;
      btn.textContent = "Stáhnout GPS z Garminu";
    }
  });
}

function bindMyDayEvents() {
  const dates = Object.keys(state.data.dailySummaries || {}).sort();
  const idx = dates.indexOf(state.selectedDate);
  document.getElementById("day-prev")?.addEventListener("click", () => {
    if (idx > 0) {
      state.selectedDate = dates[idx - 1];
      render();
    }
  });
  document.getElementById("day-next")?.addEventListener("click", () => {
    if (idx < dates.length - 1) {
      state.selectedDate = dates[idx + 1];
      render();
    }
  });
  viewRoot.querySelectorAll("[data-health-range]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.healthRange = Number(btn.dataset.healthRange);
      render();
    });
  });
}

async function uploadImportFiles(fileList) {
  if (!fileList || !fileList.length) return;
  const resultBox = document.getElementById("import-result");
  resultBox.innerHTML = `<div class="notice-box">Zpracovávám nahrané soubory…</div>`;

  const fd = new FormData();
  for (const f of fileList) fd.append("files", f);

  try {
    const res = await fetch("/api/import", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      resultBox.innerHTML = `<div class="notice-box warn">${data.detail || "Import selhal."}</div>`;
      return;
    }
    const s = data.stats;
    resultBox.innerHTML = `<div class="notice-box ok">Hotovo! ${s.activityCount} aktivit, ${s.dailyCount} dnů a ${s.sleepCount} nocí spánku.</div>`;
    showToast(`Naimportováno ${s.activityCount} aktivit.`);
    await fetchBackendData();
  } catch (err) {
    resultBox.innerHTML = `<div class="notice-box warn">Chyba spojení se serverem: ${err.message}</div>`;
  }
}

function bindSyncEvents() {
  document.getElementById("garmin-login-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.getElementById("garmin-email")?.value || "";
    const password = document.getElementById("garmin-password")?.value || "";
    const mfaCode = document.getElementById("garmin-mfa")?.value || null;

    showToast("Přihlašuji ke Garmin Connect…");
    try {
      const res = await fetch("/api/garmin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, mfaCode }),
      });
      const data = await res.json();
      if (data.mfaRequired) {
        state.mfaPending = true;
        showToast(data.message || "Zadej 2FA kód.");
        render();
        return;
      }
      if (!data.ok) {
        showToast(data.error || "Přihlášení selhalo.");
        return;
      }
      state.mfaPending = false;
      showToast("Úspěšně přihlášeno k Garmin Connect!");
      await fetchBackendData();
    } catch (err) {
      showToast(`Chyba: ${err.message}`);
    }
  });

  document.getElementById("btn-garmin-sync")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const days = Number(document.getElementById("sync-days")?.value || 14);
    btn.disabled = true;
    btn.textContent = `Sync (${days}d)…`;
    showToast(`Synchronizuji ${days} dní z Garmin Connect…`);
    try {
      const res = await fetch("/api/garmin/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.detail || "Synchronizace selhala.");
        btn.disabled = false;
        btn.textContent = "Sync nyní";
        return;
      }
      showToast(`Hotovo! ${data.stats.dailyCount} dnů, ${data.stats.activityCount} aktivit.`);
      await fetchBackendData();
      setView("fitness");
    } catch (err) {
      showToast(`Chyba synchronizace: ${err.message}`);
      btn.disabled = false;
      btn.textContent = "Sync nyní";
    }
  });

  document.getElementById("btn-garmin-logout")?.addEventListener("click", async () => {
    await fetch("/api/garmin/logout", { method: "POST" });
    showToast("Garmin účet byl odpojen.");
    await fetchBackendData();
  });

  // Intervals.icu connect / sync / logout
  document.getElementById("intervals-connect-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const athleteId = document.getElementById("icu-athlete-id")?.value || "0";
    const apiKey = document.getElementById("icu-api-key")?.value || "";
    showToast("Ověřuji připojení k Intervals.icu…");
    try {
      const res = await fetch("/api/intervals/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ athleteId, apiKey }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        showToast(data.error || data.detail || "Připojení k Intervals.icu selhalo.");
        return;
      }
      showToast(`Intervals.icu připojeno (${data.athleteName})!`);
      await fetchBackendData();
    } catch (err) {
      showToast(`Chyba: ${err.message}`);
    }
  });

  document.getElementById("btn-icu-sync")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const days = Number(document.getElementById("icu-sync-days")?.value || 180);
    btn.disabled = true;
    btn.textContent = `Sync (${days}d)…`;
    showToast(`Stahuji ${days} dní z Intervals.icu…`);
    try {
      const res = await fetch("/api/intervals/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.detail || "Intervals.icu sync selhal.");
        btn.disabled = false;
        btn.textContent = "Sync Intervals";
        return;
      }
      showToast(`Intervals.icu: ${data.stats.dailyCount} dnů, ${data.stats.activityCount} aktivit, ${data.stats.plannedCount} plánů.`);
      await fetchBackendData();
      setView("fitness");
    } catch (err) {
      showToast(`Chyba: ${err.message}`);
      btn.disabled = false;
      btn.textContent = "Sync Intervals";
    }
  });

  document.getElementById("btn-icu-logout")?.addEventListener("click", async () => {
    await fetch("/api/intervals/logout", { method: "POST" });
    showToast("Intervals.icu odpojeno.");
    await fetchBackendData();
  });

  const dropzone = document.getElementById("import-dropzone");
  const fileInput = document.getElementById("import-file-input");
  document.getElementById("btn-choose-files")?.addEventListener("click", () => fileInput?.click());
  fileInput?.addEventListener("change", (e) => uploadImportFiles(e.target.files));
  if (dropzone) {
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("dragover");
    });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("dragover");
      uploadImportFiles(e.dataTransfer.files);
    });
  }

  document.getElementById("btn-reset-demo")?.addEventListener("click", async () => {
    await fetch("/api/data/reset-demo", { method: "POST" });
    showToast("Obnovena ukázková 90denní demo data.");
    await fetchBackendData();
  });
}

/* ---------- Modal Form Submissions ---------- */
document.getElementById("plan-editor-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const existingId = document.getElementById("plan-id").value;
  const item = {
    id: existingId || `plan-${Date.now()}`,
    date: document.getElementById("plan-date").value,
    sport: document.getElementById("plan-sport").value,
    title: document.getElementById("plan-title").value.trim(),
    durationMin: Number(document.getElementById("plan-duration").value) || 45,
    targetZone: document.getElementById("plan-zone").value.trim() || "Z2–Z3",
    notes: document.getElementById("plan-notes").value.trim(),
    source: "local",
  };
  const next = existingId
    ? state.plannedSessions.map((p) => (String(p.id) === String(existingId) ? item : p))
    : [...state.plannedSessions, item];
  await savePlannedSessions(next);
  closeAllModals();
  showToast("Trénink uložen do plánu.");
  render();
});

document.getElementById("plan-delete")?.addEventListener("click", async () => {
  const existingId = document.getElementById("plan-id").value;
  if (!existingId) return;
  await savePlannedSessions(state.plannedSessions.filter((p) => String(p.id) !== String(existingId)));
  closeAllModals();
  showToast("Plánovaný trénink smazán.");
  render();
});

document.getElementById("goal-new-btn")?.addEventListener("click", () => populateRaceForm(null));

document.getElementById("goal-editor-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const raceId = document.getElementById("goal-race-id").value;
  const races = [...getPrefs(state).races];
  const obj = {
    id: raceId || `race-${Date.now()}`,
    name: document.getElementById("goal-name").value.trim(),
    sport: document.getElementById("goal-sport").value,
    date: document.getElementById("goal-date").value,
    priority: document.getElementById("goal-priority").value,
    targetTime: document.getElementById("goal-time").value.trim(),
    targetPace: document.getElementById("goal-pace").value.trim(),
    targetCtl: Number(document.getElementById("goal-ctl").value) || 58,
    season: (document.getElementById("goal-date").value || "2027").slice(0, 4),
    pb: "—",
  };

  const idx = races.findIndex((r) => String(r.id) === String(raceId));
  if (idx >= 0) races[idx] = { ...races[idx], ...obj };
  else races.push(obj);

  await savePreferences({
    races,
    thresholdHr: Number(document.getElementById("goal-threshold-hr").value) || 172,
  });
  renderRacesManagerList();
  populateRaceForm(obj.id);
  showToast("Závod uložen.");
  render();
});

document.getElementById("strength-log-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const entry = {
    id: `str-${Date.now()}`,
    exercise: document.getElementById("str-exercise").value.trim(),
    weightKg: Number(document.getElementById("str-weight").value) || 0,
    reps: Number(document.getElementById("str-reps").value) || 8,
    sets: Number(document.getElementById("str-sets").value) || 3,
    date: document.getElementById("str-date").value,
  };
  await saveStrengthLog([entry, ...state.strengthLog]);
  closeAllModals();
  showToast(`Zapsáno: ${entry.exercise} (${entry.sets}×${entry.reps} · ${entry.weightKg} kg)`);
  render();
});

/* ---------- Global Dock, Wallpaper, Command Palette & Keyboard Handlers ---------- */
document.querySelectorAll(".nav-item").forEach((btn) => {
  btn.addEventListener("click", () => setView(btn.dataset.view));
});
document.getElementById("dock-prev")?.addEventListener("click", () => stepView(-1));
document.getElementById("dock-next")?.addEventListener("click", () => stepView(1));
document.getElementById("dock-search")?.addEventListener("click", openCmdPalette);

document.getElementById("dock-wallpaper")?.addEventListener("click", async () => {
  const curId = document.body.dataset.wallpaper || "dawn";
  const idx = WALLPAPERS.findIndex((w) => w.id === curId);
  const next = WALLPAPERS[(idx + 1) % WALLPAPERS.length];
  applyWallpaper(next.id);
  await savePreferences({ wallpaper: next.id });
  showToast(`Atmosféra tapety: ${next.label}`);
});

cmdInput?.addEventListener("input", (e) => renderCmdResults(e.target.value));

[
  ["modal-close", modal],
  ["plan-modal-close", planModal],
  ["plan-cancel", planModal],
  ["goal-modal-close", goalModal],
  ["goal-cancel", goalModal],
  ["strength-modal-close", strengthModal],
  ["strength-cancel", strengthModal],
].forEach(([btnId, backdrop]) => {
  document.getElementById(btnId)?.addEventListener("click", () => backdrop.classList.add("hidden"));
});

[modal, planModal, goalModal, strengthModal, cmdModal].forEach((backdrop) => {
  backdrop?.addEventListener("click", (e) => {
    if (e.target === backdrop) backdrop.classList.add("hidden");
  });
});

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (cmdModal.classList.contains("hidden")) openCmdPalette();
    else closeAllModals();
    return;
  }
  if (e.key === "Escape") {
    closeAllModals();
    return;
  }
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
  const anyOpen = [modal, planModal, goalModal, strengthModal, cmdModal].some(
    (m) => m && !m.classList.contains("hidden")
  );
  if (anyOpen) return;
  if (e.key === "ArrowLeft") stepView(-1);
  if (e.key === "ArrowRight") stepView(1);
});

fetchBackendData();
