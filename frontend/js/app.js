import { generateDemoDataset } from "./demoData.js";
import {
  renderMyDay,
  renderActivities,
  renderTrends,
  renderSync,
  renderActivityDetailBody,
  sportInfo,
  fmtCzechDate,
} from "./views.js";

const state = {
  view: "myday",
  selectedDate: null,
  trendsRange: 30,
  filters: {
    sport: "all",
    query: "",
    sortBy: "date",
  },
  data: generateDemoDataset(),
  backendStatus: null,
  mfaPending: false,
};

const viewRoot = document.getElementById("view-root");
const modal = document.getElementById("activity-modal");
const modalTitle = document.getElementById("modal-title");
const modalSubtitle = document.getElementById("modal-subtitle");
const modalSportRow = document.getElementById("modal-sport-row");
const modalBody = document.getElementById("modal-body");
const toastEl = document.getElementById("toast");

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add("hidden"), 3800);
}

async function fetchBackendData() {
  try {
    const [stRes, dataRes] = await Promise.all([fetch("/api/status"), fetch("/api/data")]);
    if (stRes.ok) {
      state.backendStatus = await stRes.json();
    }
    if (dataRes.ok) {
      const payload = await dataRes.json();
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
    // Fallback cleanly to demo dataset if opened standalone
    state.data = generateDemoDataset();
  }
  const dates = Object.keys(state.data.dailySummaries || {}).sort();
  state.selectedDate = dates.length ? dates[dates.length - 1] : null;
  updateSidebarStatus();
  render();
}

function updateSidebarStatus() {
  const dot = document.getElementById("status-dot");
  const label = document.getElementById("source-label");
  const sub = document.getElementById("source-sub");
  const nameEl = document.getElementById("athlete-name");
  const avatarEl = document.getElementById("athlete-avatar");
  const vo2El = document.getElementById("athlete-vo2");

  const profileName = state.data.profile?.name || "Garmin Uživatel";
  nameEl.textContent = profileName;
  avatarEl.textContent = profileName
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  vo2El.textContent = state.data.profile?.vo2Max ? `VO2 Max ${state.data.profile.vo2Max}` : "Garmin Pulse";

  const sources = state.data.meta?.sources || [];
  dot.className = "status-dot";
  if (state.data.mode === "demo") {
    dot.classList.add("demo");
    label.textContent = "Demo data (90 dní)";
    sub.textContent = "Připoj Garmin nebo nahraj ZIP";
  } else if (sources.includes("garmin_live")) {
    dot.classList.add("live");
    label.textContent = sources.includes("garmin_export") ? "Garmin Live + Export" : "Garmin Connect Live";
    sub.textContent = `${(state.data.activities || []).length} aktivit`;
  } else {
    dot.classList.add("export");
    label.textContent = "Garmin Export";
    sub.textContent = `${(state.data.activities || []).length} aktivit`;
  }
}

function setView(viewName) {
  state.view = viewName;
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === viewName);
  });
  render();
}

function openActivityModal(actId) {
  const act = (state.data.activities || []).find((a) => String(a.id) === String(actId));
  if (!act) return;
  const sp = sportInfo(act.sport);
  modalSportRow.innerHTML = `<span class="card-badge info">${sp.label}</span>`;
  modalTitle.textContent = act.name;
  modalSubtitle.textContent = `${fmtCzechDate(act.date)}${act.location ? " · " + act.location : ""}`;
  modalBody.innerHTML = renderActivityDetailBody(act);
  modal.classList.remove("hidden");
}

function closeActivityModal() {
  modal.classList.add("hidden");
}

function render() {
  if (state.view === "myday") {
    viewRoot.innerHTML = renderMyDay(state);
    bindMyDayEvents();
  } else if (state.view === "activities") {
    viewRoot.innerHTML = renderActivities(state);
    bindActivitiesEvents();
  } else if (state.view === "trends") {
    viewRoot.innerHTML = renderTrends(state);
    bindTrendsEvents();
  } else if (state.view === "sync") {
    viewRoot.innerHTML = renderSync(state);
    bindSyncEvents();
  }
  bindActivityRowClicks();
}

function bindActivityRowClicks() {
  viewRoot.querySelectorAll(".activity-row").forEach((row) => {
    row.addEventListener("click", () => openActivityModal(row.dataset.activityId));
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
  document.getElementById("goto-all-activities")?.addEventListener("click", () => setView("activities"));
}

function bindActivitiesEvents() {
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
  document.getElementById("act-sort")?.addEventListener("change", (e) => {
    state.filters.sortBy = e.target.value;
    render();
  });
}

function bindTrendsEvents() {
  viewRoot.querySelectorAll("[data-trends-range]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.trendsRange = Number(btn.dataset.trendsRange);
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
    resultBox.innerHTML = `<div class="notice-box ok">Hotovo! Zpracováno ${s.parsedFiles} souborů: <strong>${s.activityCount} aktivit</strong>, <strong>${s.dailyCount} denních souhrnů</strong> a <strong>${s.sleepCount} nocí spánku</strong>.</div>`;
    showToast(`Naimportováno ${s.activityCount} aktivit a ${s.dailyCount} dnů.`);
    await fetchBackendData();
  } catch (err) {
    resultBox.innerHTML = `<div class="notice-box warn">Chyba spojení se serverem: ${err.message}</div>`;
  }
}

function bindSyncEvents() {
  const form = document.getElementById("garmin-login-form");
  form?.addEventListener("submit", async (e) => {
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
      showToast("Úspěšně přihlášeno! Nyní můžeš spustit synchronizaci.");
      await fetchBackendData();
    } catch (err) {
      showToast(`Chyba: ${err.message}`);
    }
  });

  document.getElementById("btn-garmin-sync")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const days = Number(document.getElementById("sync-days")?.value || 14);
    btn.disabled = true;
    btn.textContent = `Synchronizuji posledních ${days} dní…`;
    showToast(`Synchronizuji posledních ${days} dní z Garmin Connect (může trvat 10–30 s)…`);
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
        btn.textContent = "Synchronizovat nyní";
        return;
      }
      showToast(`Hotovo! Staženo ${data.stats.dailyCount} dnů a ${data.stats.activityCount} aktivit.`);
      await fetchBackendData();
      setView("myday");
    } catch (err) {
      showToast(`Chyba synchronizace: ${err.message}`);
      btn.disabled = false;
      btn.textContent = "Synchronizovat nyní";
    }
  });

  document.getElementById("btn-garmin-logout")?.addEventListener("click", async () => {
    await fetch("/api/garmin/logout", { method: "POST" });
    showToast("Garmin účet byl odpojen.");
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

// Global navigation & modal handlers
document.querySelectorAll(".nav-item").forEach((btn) => {
  btn.addEventListener("click", () => setView(btn.dataset.view));
});
document.getElementById("source-status-card")?.addEventListener("click", () => setView("sync"));
document.getElementById("modal-close")?.addEventListener("click", closeActivityModal);
modal.addEventListener("click", (e) => {
  if (e.target === modal) closeActivityModal();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeActivityModal();
});

fetchBackendData();
