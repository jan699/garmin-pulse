/**
 * Interactive pure-SVG visualizations matching the Liquid Glass atmospheric dashboard:
 * - Multi-curve Fitness / Fatigue / Form (CTL/ATL/TSB) with interactive hover crosshair & tooltip
 * - Fitness vs Projected Target CTL Ramp chart (with pre-race taper)
 * - Sport Split Donut & animated Weekly Load / Tonnage Bar Charts with hover tooltips
 * - Sculpted Organic Front & Back Human Anatomy SVG Muscle Heatmap (clickable)
 * - Ring gauges, intraday curves, stress bars, and GPS route map
 */

function encJson(obj) {
  return encodeURIComponent(JSON.stringify(obj));
}

export function fitnessMultiCurveSVG(series, { height = 144, targetCtl = null, targetRamp = null } = {}) {
  if (!series || series.length < 2) {
    return `<div class="chart-empty" style="height:${height}px">Nedostatek dat pro křivku kondice</div>`;
  }
  const w = 480;
  const h = height;
  const padL = 26;
  const padR = 10;
  const padT = 12;
  const padB = 18;
  const usableW = w - padL - padR;
  const usableH = h - padT - padB;

  const allVals = [];
  series.forEach((p) => allVals.push(p.ctl, p.atl, p.tsb));
  if (targetCtl != null) allVals.push(targetCtl);
  if (targetRamp && targetRamp.length) targetRamp.forEach((p) => allVals.push(p.target));

  const minV = Math.min(-16, Math.floor(Math.min(...allVals) / 10) * 10);
  const maxV = Math.max(60, Math.ceil(Math.max(...allVals) / 10) * 10);
  const span = Math.max(10, maxV - minV);

  const hasRamp = Array.isArray(targetRamp) && targetRamp.length >= 2;
  const histFrac = hasRamp ? 0.64 : 1.0;

  const xOf = (i) => padL + (i / (series.length - 1)) * (usableW * histFrac);
  const xRampOf = (i) => padL + usableW * histFrac + (i / (targetRamp.length - 1)) * (usableW * (1 - histFrac));
  const yOf = (v) => padT + usableH - ((v - minV) / span) * usableH;

  const pathFor = (key) =>
    series.map((p, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)},${yOf(p[key]).toFixed(1)}`).join(" ");

  const ctlPath = pathFor("ctl");
  const atlPath = pathFor("atl");
  const tsbPath = pathFor("tsb");
  const ctlArea = `${ctlPath} L${xOf(series.length - 1).toFixed(1)},${(padT + usableH).toFixed(1)} L${padL},${(padT + usableH).toFixed(1)} Z`;

  const gridTicks = [minV, 0, Math.round(maxV * 0.5), maxV].filter((v, idx, arr) => arr.indexOf(v) === idx);
  const gridSvg = gridTicks
    .map((tick) => {
      const y = yOf(tick);
      if (y < padT - 2 || y > padT + usableH + 2) return "";
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}"
          stroke="rgba(255,255,255,${tick === 0 ? "0.18" : "0.08"})" stroke-dasharray="${tick === 0 ? "3,3" : "2,4"}" />
        <text x="${padL - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end" fill="rgba(255,255,255,0.48)"
          font-family="JetBrains Mono, monospace" font-size="8.5">${tick}</text>
      `;
    })
    .join("");

  let targetSvg = "";
  if (hasRamp) {
    const rampPath = targetRamp
      .map((p, i) => `${i === 0 ? "M" : "L"}${xRampOf(i).toFixed(1)},${yOf(p.target).toFixed(1)}`)
      .join(" ");
    const todayX = xOf(series.length - 1);
    const raceEnd = targetRamp[targetRamp.length - 1];
    targetSvg = `
      <line x1="${todayX.toFixed(1)}" y1="${padT}" x2="${todayX.toFixed(1)}" y2="${(padT + usableH).toFixed(1)}"
        stroke="rgba(255,255,255,0.22)" stroke-dasharray="2,3" />
      <path d="${rampPath}" fill="none" stroke="#7DD3FC" stroke-width="1.8" stroke-dasharray="5,4" stroke-linecap="round" />
      <circle cx="${xRampOf(targetRamp.length - 1).toFixed(1)}" cy="${yOf(raceEnd.target).toFixed(1)}" r="3.2" fill="#34D399" stroke="#fff" stroke-width="1.2" />
      <text x="${(xRampOf(targetRamp.length - 1) - 4).toFixed(1)}" y="${(yOf(raceEnd.target) - 7).toFixed(1)}" text-anchor="end"
        fill="#A7F3D0" font-family="Inter, sans-serif" font-size="8.5" font-weight="600">Závod · CTL ${targetCtl || raceEnd.target}</text>
    `;
  } else if (targetCtl != null) {
    const ty = yOf(targetCtl);
    targetSvg = `
      <line x1="${padL}" y1="${ty.toFixed(1)}" x2="${w - padR}" y2="${ty.toFixed(1)}"
        stroke="rgba(56, 189, 248, 0.62)" stroke-width="1.15" stroke-dasharray="4,4" />
      <text x="${padL + 5}" y="${(ty - 4).toFixed(1)}" text-anchor="start" fill="rgba(186,230,253,0.92)"
        font-family="Inter, sans-serif" font-size="8.5" font-weight="600">Cíl CTL ${targetCtl}</text>
    `;
  }

  const firstLbl = series[0].date.slice(5);
  const midLbl = hasRamp ? "Dnes" : series[Math.floor(series.length / 2)].date.slice(5);
  const midX = hasRamp ? xOf(series.length - 1) : padL + usableW / 2;
  const lastLbl = hasRamp ? targetRamp[targetRamp.length - 1].date.slice(5) : series[series.length - 1].date.slice(5);
  const gradId = `ctl_${Math.random().toString(36).slice(2, 7)}`;
  const lastPt = series[series.length - 1];

  const hoverMeta = {
    type: "fitness",
    w,
    h,
    padL,
    padT,
    usableH,
    points: series.map((p, i) => ({
      x: +xOf(i).toFixed(1),
      y: +yOf(p.ctl).toFixed(1),
      date: p.date,
      ctl: p.ctl,
      atl: p.atl,
      tsb: p.tsb,
      load: p.load,
    })),
  };

  return `
    <div class="interactive-chart" data-chart-meta="${encJson(hoverMeta)}">
      <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block;overflow:visible">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#38BDF8" stop-opacity="0.3" />
            <stop offset="100%" stop-color="#38BDF8" stop-opacity="0.01" />
          </linearGradient>
        </defs>
        ${gridSvg}
        ${targetSvg}
        <path d="${ctlArea}" fill="url(#${gradId})" />
        <path class="svg-line-draw" d="${tsbPath}" fill="none" stroke="#34D399" stroke-width="1.35" stroke-opacity="0.82" stroke-linejoin="round" />
        <path class="svg-line-draw" d="${atlPath}" fill="none" stroke="#A78BFA" stroke-width="1.5" stroke-opacity="0.88" stroke-linejoin="round" />
        <path class="svg-line-draw" d="${ctlPath}" fill="none" stroke="#38BDF8" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" />
        <circle cx="${xOf(series.length - 1).toFixed(1)}" cy="${yOf(lastPt.ctl).toFixed(1)}" r="3.4" fill="#38BDF8" stroke="#FFFFFF" stroke-width="1.4" />
        <line class="chart-crosshair" x1="0" y1="${padT}" x2="0" y2="${(padT + usableH).toFixed(1)}" stroke="rgba(255,255,255,0.45)" stroke-width="1" stroke-dasharray="2,2" style="display:none" />
        <circle class="chart-hover-dot" cx="0" cy="0" r="4.2" fill="#FFFFFF" stroke="#38BDF8" stroke-width="2" style="display:none" />
        <text x="${padL}" y="${h - 2}" fill="rgba(255,255,255,0.48)" font-family="JetBrains Mono, monospace" font-size="8.5">${firstLbl}</text>
        <text x="${midX.toFixed(1)}" y="${h - 2}" text-anchor="middle" fill="rgba(255,255,255,0.48)" font-family="JetBrains Mono, monospace" font-size="8.5">${midLbl}</text>
        <text x="${w - padR}" y="${h - 2}" text-anchor="end" fill="rgba(255,255,255,0.48)" font-family="JetBrains Mono, monospace" font-size="8.5">${lastLbl}</text>
      </svg>
      <div class="chart-tooltip hidden"></div>
    </div>
  `;
}

export function sportDonutSVG(segments, { size = 84, stroke = 11 } = {}) {
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const cx = size / 2;
  const cy = size / 2;

  if (!segments || !segments.length) {
    return `
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="${stroke}" />
      </svg>
    `;
  }

  const total = segments.reduce((s, d) => s + (d.value || 0), 0) || 1;
  let offset = 0;

  const arcs = segments
    .map((seg) => {
      const frac = (seg.value || 0) / total;
      const len = Math.max(0, frac * circ - (segments.length > 1 ? 2.5 : 0));
      const el = `
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none"
          stroke="${seg.color}" stroke-width="${stroke}"
          stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}"
          stroke-dashoffset="${(-offset).toFixed(2)}"
          stroke-linecap="butt"
          transform="rotate(-90 ${cx} ${cy})">
          <title>${seg.label}: ${seg.hours} h</title>
        </circle>
      `;
      offset += frac * circ;
      return el;
    })
    .join("");

  return `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="flex-shrink:0">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="${stroke}" />
      ${arcs}
    </svg>
  `;
}

export function weeklyBarsSVG(items, { height = 96, color = "#3B82F6", accent = "#38BDF8", unit = "" } = {}) {
  if (!items || !items.length) {
    return `<div class="chart-empty" style="height:${height}px">Žádná data</div>`;
  }
  const w = 260;
  const h = height;
  const padT = 8;
  const padB = 18;
  const usableH = h - padT - padB;
  const maxV = Math.max(1, ...items.map((d) => Number(d.value) || 0));
  const gap = 5;
  const barW = Math.max(8, (w - gap * (items.length - 1)) / items.length);
  const gradId = `wb_${Math.random().toString(36).slice(2, 7)}`;

  const pts = [];
  const bars = items
    .map((item, i) => {
      const v = Number(item.value) || 0;
      const bh = Math.max(3, (v / maxV) * usableH);
      const x = i * (barW + gap);
      const y = padT + usableH - bh;
      const isLast = i === items.length - 1;
      const showLbl = i === 0 || i === Math.floor(items.length / 2) || isLast;
      pts.push({ x: +(x + barW / 2).toFixed(1), y: +y.toFixed(1), label: item.label, val: Math.round(v), unit });
      return `
        <g>
          <rect class="svg-bar-rise" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}"
            rx="3.5" fill="${isLast ? accent : `url(#${gradId})`}" opacity="${isLast ? "1" : "0.86"}" />
          ${
            showLbl
              ? `<text x="${(x + barW / 2).toFixed(1)}" y="${h - 3}" text-anchor="middle"
                  fill="rgba(255,255,255,0.48)" font-family="JetBrains Mono, monospace" font-size="8">${item.label}</text>`
              : ""
          }
        </g>
      `;
    })
    .join("");

  const hoverMeta = { type: "bar", w, h, padT, usableH, points: pts };

  return `
    <div class="interactive-chart" data-chart-meta="${encJson(hoverMeta)}">
      <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${accent}" stop-opacity="0.95" />
            <stop offset="100%" stop-color="${color}" stop-opacity="0.52" />
          </linearGradient>
        </defs>
        ${bars}
        <line class="chart-crosshair" x1="0" y1="${padT}" x2="0" y2="${(padT + usableH).toFixed(1)}" stroke="rgba(255,255,255,0.4)" stroke-width="1" stroke-dasharray="2,2" style="display:none" />
        <circle class="chart-hover-dot" cx="0" cy="0" r="3.4" fill="#FFFFFF" stroke="${accent}" stroke-width="1.8" style="display:none" />
      </svg>
      <div class="chart-tooltip hidden"></div>
    </div>
  `;
}

export function muscleHeatColor(sets, peak = 20) {
  if (!sets || sets <= 0) return "rgba(148, 163, 184, 0.24)";
  const ratio = sets / Math.max(12, peak);
  if (ratio < 0.34) return "#38BDF8";
  if (ratio < 0.6) return "#F59E0B";
  if (ratio < 0.82) return "#FB7185";
  return "#EC4899";
}

/**
 * Smooth Organic Sculpted Front & Back Human Anatomy SVG Muscle Heatmap (matches video 00:07).
 * Uses contoured anatomical Bézier curves and highlights the selected muscle group.
 */
export function muscleAnatomySVG(setsMap = {}, selectedMuscle = null) {
  const peak = Math.max(12, ...Object.values(setsMap).map((v) => Number(v) || 0));
  const c = (key) => muscleHeatColor(setsMap[key] || 0, peak);
  const cls = (key) => `muscle-region${selectedMuscle === key ? " selected" : ""}`;
  const t = (key, label) => `${label}: ${setsMap[key] || 0} sérií / 28 dní`;

  return `
    <svg viewBox="0 0 430 320" class="anatomy-svg" role="img" aria-label="Organická mapa svalové zátěže – zepředu a zezadu">
      <defs>
        <filter id="softMuscleGlow" x="-15%" y="-15%" width="130%" height="130%">
          <feDropShadow dx="0" dy="0" stdDeviation="2.4" flood-color="rgba(236,72,153,0.28)" />
        </filter>
      </defs>

      <!-- ===== FRONT ANATOMY (cx = 110) ===== -->
      <g transform="translate(2, 4)" filter="url(#softMuscleGlow)">
        <!-- Head & Neck silhouette -->
        <path d="M110,8 C101,8 96,15 96,24 C96,33 101,40 110,40 C119,40 124,33 124,24 C124,15 119,8 110,8 Z"
          fill="rgba(226,236,252,0.16)" stroke="rgba(255,255,255,0.24)" stroke-width="0.9" />
        <path d="M103,39 C103,44 100,48 94,51 L126,51 C120,48 117,44 117,39 Z"
          fill="rgba(226,236,252,0.14)" />

        <!-- Deltoids (contoured shoulders) -->
        <path class="${cls("shoulders")}" data-muscle="shoulders"
          d="M93,51 C82,51 74,58 72,69 C77,73 85,73 91,68 C93,62 94,56 93,51 Z"
          fill="${c("shoulders")}"><title>${t("shoulders", "Ramena")}</title></path>
        <path class="${cls("shoulders")}" data-muscle="shoulders"
          d="M127,51 C138,51 146,58 148,69 C143,73 135,73 129,68 C127,62 126,56 127,51 Z"
          fill="${c("shoulders")}"><title>${t("shoulders", "Ramena")}</title></path>

        <!-- Pectorals (sculpted chest) -->
        <path class="${cls("chest")}" data-muscle="chest"
          d="M94,53 C99,51 105,53 109,57 L109,77 C101,80 93,77 90,71 C91,64 92,58 94,53 Z"
          fill="${c("chest")}"><title>${t("chest", "Hrudník")}</title></path>
        <path class="${cls("chest")}" data-muscle="chest"
          d="M126,53 C121,51 115,53 111,57 L111,77 C119,80 127,77 130,71 C129,64 128,58 126,53 Z"
          fill="${c("chest")}"><title>${t("chest", "Hrudník")}</title></path>

        <!-- Core / Abdominals + Obliques -->
        <path class="${cls("core")}" data-muscle="core"
          d="M95,79 C103,81 117,81 125,79 C126,97 125,115 122,130 C115,136 105,136 98,130 C95,115 94,97 95,79 Z"
          fill="${c("core")}"><title>${t("core", "Střed těla (Core)")}</title></path>
        <path d="M110,82 L110,131 M98,94 Q110,96 122,94 M98,108 Q110,110 122,108 M100,121 Q110,123 120,121"
          fill="none" stroke="rgba(8,18,36,0.42)" stroke-width="1.15" pointer-events="none" />

        <!-- Biceps -->
        <path class="${cls("biceps")}" data-muscle="biceps"
          d="M72,71 C77,74 84,74 88,71 C88,84 85,96 81,105 C75,105 70,101 69,95 C69,86 70,78 72,71 Z"
          fill="${c("biceps")}"><title>${t("biceps", "Bicepsy")}</title></path>
        <path class="${cls("biceps")}" data-muscle="biceps"
          d="M148,71 C143,74 136,74 132,71 C132,84 135,96 139,105 C145,105 150,101 151,95 C151,86 150,78 148,71 Z"
          fill="${c("biceps")}"><title>${t("biceps", "Bicepsy")}</title></path>

        <!-- Forearms -->
        <path class="${cls("forearms")}" data-muscle="forearms"
          d="M69,105 C74,107 79,107 82,107 C80,122 76,136 72,147 C68,147 65,144 64,140 C65,127 67,115 69,105 Z"
          fill="${c("forearms")}"><title>${t("forearms", "Předloktí")}</title></path>
        <path class="${cls("forearms")}" data-muscle="forearms"
          d="M151,105 C146,107 141,107 138,107 C140,122 144,136 148,147 C152,147 155,144 156,140 C155,127 153,115 151,105 Z"
          fill="${c("forearms")}"><title>${t("forearms", "Předloktí")}</title></path>

        <!-- Pelvis / Hip Bridge -->
        <path d="M93,130 C102,137 118,137 127,130 L132,144 C122,150 115,153 110,154 C105,153 98,150 88,144 Z"
          fill="rgba(226,236,252,0.14)" />

        <!-- Quadriceps (anatomical teardrop contour) -->
        <path class="${cls("quads")}" data-muscle="quads"
          d="M88,146 C96,151 104,154 108,156 C109,178 107,198 104,216 C97,219 91,217 88,212 C82,191 82,167 88,146 Z"
          fill="${c("quads")}"><title>${t("quads", "Kvadricepsy")}</title></path>
        <path class="${cls("quads")}" data-muscle="quads"
          d="M132,146 C124,151 116,154 112,156 C111,178 113,198 116,216 C123,219 129,217 132,212 C138,191 138,167 132,146 Z"
          fill="${c("quads")}"><title>${t("quads", "Kvadricepsy")}</title></path>

        <!-- Front Calves / Tibialis -->
        <path class="${cls("calves")}" data-muscle="calves"
          d="M89,221 C95,223 101,223 105,221 C106,241 104,262 101,280 L92,280 C86,260 85,239 89,221 Z"
          fill="${c("calves")}"><title>${t("calves", "Lýtka")}</title></path>
        <path class="${cls("calves")}" data-muscle="calves"
          d="M131,221 C125,223 119,223 115,221 C114,241 116,262 119,280 L128,280 C134,260 135,239 131,221 Z"
          fill="${c("calves")}"><title>${t("calves", "Lýtka")}</title></path>

        <!-- Feet -->
        <path d="M91,282 L102,282 L103,290 C97,291 90,291 85,289 Z" fill="rgba(226,236,252,0.16)" />
        <path d="M129,282 L118,282 L117,290 C123,291 130,291 135,289 Z" fill="rgba(226,236,252,0.16)" />
        <text x="110" y="309" text-anchor="middle" fill="rgba(230,242,255,0.68)" font-size="10.5" font-weight="500">Zepředu</text>
      </g>

      <!-- ===== BACK ANATOMY (cx = 318) ===== -->
      <g transform="translate(208, 4)" filter="url(#softMuscleGlow)">
        <!-- Head & Neck -->
        <path d="M110,8 C101,8 96,15 96,24 C96,33 101,40 110,40 C119,40 124,33 124,24 C124,15 119,8 110,8 Z"
          fill="rgba(226,236,252,0.16)" stroke="rgba(255,255,255,0.24)" stroke-width="0.9" />
        <path d="M103,39 L117,39 L121,49 L99,49 Z" fill="rgba(226,236,252,0.14)" />

        <!-- Trapezius & Upper Back (diamond contour) -->
        <path class="${cls("upperBack")}" data-muscle="upperBack"
          d="M100,47 L120,47 C126,53 130,61 131,72 C123,78 116,84 110,88 C104,84 97,78 89,72 C90,61 94,53 100,47 Z"
          fill="${c("upperBack")}"><title>${t("upperBack", "Horní záda & trapézy")}</title></path>

        <!-- Rear Delts -->
        <path class="${cls("shoulders")}" data-muscle="shoulders"
          d="M93,51 C82,51 74,58 72,69 C77,73 84,73 89,69 C91,62 92,56 93,51 Z"
          fill="${c("shoulders")}"><title>${t("shoulders", "Ramena")}</title></path>
        <path class="${cls("shoulders")}" data-muscle="shoulders"
          d="M127,51 C138,51 146,58 148,69 C143,73 136,73 131,69 C129,62 128,56 127,51 Z"
          fill="${c("shoulders")}"><title>${t("shoulders", "Ramena")}</title></path>

        <!-- Lats (V-taper wing contours) -->
        <path class="${cls("lats")}" data-muscle="lats"
          d="M89,74 C96,80 103,85 109,90 L109,122 C102,122 97,120 94,116 C90,103 88,88 89,74 Z"
          fill="${c("lats")}"><title>${t("lats", "Široký zádový (Lats)")}</title></path>
        <path class="${cls("lats")}" data-muscle="lats"
          d="M131,74 C124,80 117,85 111,90 L111,122 C118,122 123,120 126,116 C130,103 132,88 131,74 Z"
          fill="${c("lats")}"><title>${t("lats", "Široký zádový (Lats)")}</title></path>

        <!-- Triceps -->
        <path class="${cls("triceps")}" data-muscle="triceps"
          d="M72,71 C77,74 84,74 88,71 C88,84 85,96 81,105 C75,105 70,101 69,95 C69,86 70,78 72,71 Z"
          fill="${c("triceps")}"><title>${t("triceps", "Tricepsy")}</title></path>
        <path class="${cls("triceps")}" data-muscle="triceps"
          d="M148,71 C143,74 136,74 132,71 C132,84 135,96 139,105 C145,105 150,101 151,95 C151,86 150,78 148,71 Z"
          fill="${c("triceps")}"><title>${t("triceps", "Tricepsy")}</title></path>

        <!-- Forearms (Back) -->
        <path class="${cls("forearms")}" data-muscle="forearms"
          d="M69,105 C74,107 79,107 82,107 C80,122 76,136 72,147 C68,147 65,144 64,140 C65,127 67,115 69,105 Z"
          fill="${c("forearms")}"><title>${t("forearms", "Předloktí")}</title></path>
        <path class="${cls("forearms")}" data-muscle="forearms"
          d="M151,105 C146,107 141,107 138,107 C140,122 144,136 148,147 C152,147 155,144 156,140 C155,127 153,115 151,105 Z"
          fill="${c("forearms")}"><title>${t("forearms", "Předloktí")}</title></path>

        <!-- Glutes (contoured) -->
        <path class="${cls("glutes")}" data-muscle="glutes"
          d="M94,122 C100,125 106,126 109,126 L109,156 C98,159 88,154 87,143 C87,135 90,128 94,122 Z"
          fill="${c("glutes")}"><title>${t("glutes", "Hýždě")}</title></path>
        <path class="${cls("glutes")}" data-muscle="glutes"
          d="M126,122 C120,125 114,126 111,126 L111,156 C122,159 132,154 133,143 C133,135 130,128 126,122 Z"
          fill="${c("glutes")}"><title>${t("glutes", "Hýždě")}</title></path>

        <!-- Hamstrings -->
        <path class="${cls("hamstrings")}" data-muscle="hamstrings"
          d="M88,155 C95,159 103,160 108,158 C108,179 107,198 104,215 C97,218 91,216 88,211 C84,193 84,173 88,155 Z"
          fill="${c("hamstrings")}"><title>${t("hamstrings", "Hamstringy")}</title></path>
        <path class="${cls("hamstrings")}" data-muscle="hamstrings"
          d="M132,155 C125,159 117,160 112,158 C112,179 113,198 116,215 C123,218 129,216 132,211 C136,193 136,173 132,155 Z"
          fill="${c("hamstrings")}"><title>${t("hamstrings", "Hamstringy")}</title></path>

        <!-- Gastrocnemius / Calves (Back) -->
        <path class="${cls("calves")}" data-muscle="calves"
          d="M89,220 C95,222 101,222 105,220 C107,239 104,260 101,280 L92,280 C85,259 83,237 89,220 Z"
          fill="${c("calves")}"><title>${t("calves", "Lýtka")}</title></path>
        <path class="${cls("calves")}" data-muscle="calves"
          d="M131,220 C125,222 119,222 115,220 C113,239 116,260 119,280 L128,280 C135,259 137,237 131,220 Z"
          fill="${c("calves")}"><title>${t("calves", "Lýtka")}</title></path>

        <!-- Feet -->
        <path d="M91,282 L102,282 L103,290 C97,291 90,291 85,289 Z" fill="rgba(226,236,252,0.16)" />
        <path d="M129,282 L118,282 L117,290 C123,291 130,291 135,289 Z" fill="rgba(226,236,252,0.16)" />
        <text x="110" y="309" text-anchor="middle" fill="rgba(230,242,255,0.68)" font-size="10.5" font-weight="500">Zezadu</text>
      </g>
    </svg>
  `;
}

export function ringGaugeSVG({ value, max = 100, color = "#38BDF8", size = 80, stroke = 7, centerText = "", subText = "" }) {
  const safeVal = Math.max(0, Math.min(max, Number(value) || 0));
  const pct = max > 0 ? safeVal / max : 0;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ * (1 - pct);
  const cx = size / 2;
  const cy = size / 2;

  return `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="flex-shrink:0">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="${stroke}" />
      <circle
        cx="${cx}" cy="${cy}" r="${r}"
        fill="none"
        stroke="${color}"
        stroke-width="${stroke}"
        stroke-linecap="round"
        stroke-dasharray="${circ.toFixed(2)}"
        stroke-dashoffset="${dashOffset.toFixed(2)}"
        transform="rotate(-90 ${cx} ${cy})"
      />
      <text x="${cx}" y="${subText ? cy - 2 : cy + 5}" text-anchor="middle" fill="#FFFFFF"
        font-family="JetBrains Mono, monospace" font-size="${size > 80 ? 18 : 15}" font-weight="600">
        ${centerText !== "" ? centerText : Math.round(safeVal)}
      </text>
      ${
        subText
          ? `<text x="${cx}" y="${cy + 13}" text-anchor="middle" fill="rgba(255,255,255,0.62)" font-size="9.5" font-weight="500">${subText}</text>`
          : ""
      }
    </svg>
  `;
}

export function areaCurveSVG(values, { color = "#38BDF8", height = 84, minY = null, maxY = null, baselineBand = null, labels = null, unit = "" } = {}) {
  if (!values || values.length < 2) {
    return `<div class="chart-empty" style="height:${height}px">Nedostatek dat pro křivku</div>`;
  }
  const w = 360;
  const h = height;
  const padT = 8;
  const padB = 6;
  const usableH = h - padT - padB;

  const nums = values.map((v) => Number(v));
  const lo = minY !== null ? minY : Math.min(...nums);
  const hi = maxY !== null ? maxY : Math.max(...nums);
  const span = Math.max(1, hi - lo);

  const pts = nums.map((v, i) => {
    const x = (i / (nums.length - 1)) * w;
    const y = padT + usableH - ((v - lo) / span) * usableH;
    return [x, y];
  });

  const linePath = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${w},${h} L0,${h} Z`;
  const gradId = `g_${Math.random().toString(36).slice(2, 8)}`;

  let bandSvg = "";
  if (baselineBand && baselineBand.length === 2) {
    const yTop = padT + usableH - ((baselineBand[1] - lo) / span) * usableH;
    const yBot = padT + usableH - ((baselineBand[0] - lo) / span) * usableH;
    const clampedTop = Math.max(padT, Math.min(h - padB, yTop));
    const clampedBot = Math.max(padT, Math.min(h - padB, yBot));
    bandSvg = `<rect x="0" y="${clampedTop.toFixed(1)}" width="${w}" height="${Math.max(2, clampedBot - clampedTop).toFixed(1)}" fill="rgba(52,211,153,0.14)" />`;
  }

  const hoverMeta = {
    type: "area",
    w,
    h,
    padT,
    usableH,
    points: pts.map(([x, y], i) => ({
      x: +x.toFixed(1),
      y: +y.toFixed(1),
      label: labels?.[i] || `#${i + 1}`,
      val: +nums[i].toFixed(1),
      unit,
    })),
  };

  return `
    <div class="interactive-chart" data-chart-meta="${encJson(hoverMeta)}">
      <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" style="width:100%;height:${height}px;display:block">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${color}" stop-opacity="0.34" />
            <stop offset="100%" stop-color="${color}" stop-opacity="0.01" />
          </linearGradient>
        </defs>
        ${bandSvg}
        <path d="${areaPath}" fill="url(#${gradId})" />
        <path class="svg-line-draw" d="${linePath}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
        <line class="chart-crosshair" x1="0" y1="${padT}" x2="0" y2="${(h - padB).toFixed(1)}" stroke="rgba(255,255,255,0.42)" stroke-width="1" stroke-dasharray="2,2" style="display:none" />
        <circle class="chart-hover-dot" cx="0" cy="0" r="3.6" fill="#FFFFFF" stroke="${color}" stroke-width="1.8" style="display:none" />
      </svg>
      <div class="chart-tooltip hidden"></div>
    </div>
  `;
}

export function stressBarsSVG(values, { height = 74 } = {}) {
  if (!values || !values.length) {
    return `<div class="chart-empty" style="height:${height}px">Žádná intradenní data stresu</div>`;
  }
  const w = 360;
  const h = height;
  const gap = 2.5;
  const barW = Math.max(2, (w - gap * (values.length - 1)) / values.length);

  const bars = values
    .map((v, i) => {
      const val = Math.max(2, Math.min(100, Number(v) || 0));
      const bh = (val / 100) * (h - 6);
      const x = i * (barW + gap);
      const y = h - bh;
      const fill =
        val < 26 ? "#38BDF8" : val < 51 ? "#F59E0B" : val < 76 ? "#FB923C" : "#F43F5E";
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="${fill}" opacity="0.9" />`;
    })
    .join("");

  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" style="width:100%;height:${height}px;display:block">${bars}</svg>`;
}

export function routeMapSVG(track, { width = 560, height = 190 } = {}) {
  const gps = (track || []).filter((p) => typeof p.lat === "number" && typeof p.lng === "number");
  if (gps.length < 2) {
    return `<div class="chart-empty" style="height:104px">GPS trasa není k dispozici (synchronizuj detail z Garmin Connect nebo nahraj .fit)</div>`;
  }
  const pad = 20;
  const lats = gps.map((p) => p.lat);
  const lngs = gps.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const spanLat = Math.max(0.0005, maxLat - minLat);
  const spanLng = Math.max(0.0005, maxLng - minLng);

  const scale = Math.min((width - pad * 2) / spanLng, (height - pad * 2) / spanLat);
  const offsetX = (width - spanLng * scale) / 2;
  const offsetY = (height - spanLat * scale) / 2;

  const pts = gps.map((p) => {
    const x = offsetX + (p.lng - minLng) * scale;
    const y = height - (offsetY + (p.lat - minLat) * scale);
    return [x, y];
  });

  const d = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const start = pts[0];
  const end = pts[pts.length - 1];

  return `
    <svg viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;background:rgba(6,14,26,0.65);border-radius:12px;border:1px solid rgba(255,255,255,0.1)">
      <path d="${d}" fill="none" stroke="rgba(56,189,248,0.28)" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" />
      <path class="svg-line-draw" d="${d}" fill="none" stroke="#38BDF8" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="${start[0].toFixed(1)}" cy="${start[1].toFixed(1)}" r="5" fill="#34D399" stroke="#0B1424" stroke-width="2" />
      <circle cx="${end[0].toFixed(1)}" cy="${end[1].toFixed(1)}" r="5" fill="#F43F5E" stroke="#0B1424" stroke-width="2" />
    </svg>
  `;
}

/**
 * Wires interactive mousemove hover crosshair & floating glass tooltips on all `.interactive-chart` elements.
 */
export function attachChartTooltips(root) {
  root.querySelectorAll(".interactive-chart").forEach((wrap) => {
    const raw = wrap.dataset.chartMeta;
    if (!raw) return;
    let meta;
    try {
      meta = JSON.parse(decodeURIComponent(raw));
    } catch {
      return;
    }
    const svg = wrap.querySelector("svg");
    const crosshair = wrap.querySelector(".chart-crosshair");
    const dot = wrap.querySelector(".chart-hover-dot");
    const tip = wrap.querySelector(".chart-tooltip");
    if (!svg || !tip || !meta.points?.length) return;

    svg.addEventListener("mousemove", (e) => {
      const rect = svg.getBoundingClientRect();
      const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * meta.w;
      let nearest = meta.points[0];
      let bestDist = Infinity;
      for (const p of meta.points) {
        const d = Math.abs(p.x - relX);
        if (d < bestDist) {
          bestDist = d;
          nearest = p;
        }
      }
      if (crosshair) {
        crosshair.setAttribute("x1", nearest.x);
        crosshair.setAttribute("x2", nearest.x);
        crosshair.style.display = "block";
      }
      if (dot) {
        dot.setAttribute("cx", nearest.x);
        dot.setAttribute("cy", nearest.y);
        dot.style.display = "block";
      }
      if (meta.type === "fitness") {
        const tsbSign = nearest.tsb >= 0 ? "+" : "";
        tip.innerHTML = `<strong>${nearest.date}</strong> · CTL <span style="color:#38BDF8">${nearest.ctl}</span> · ATL <span style="color:#A78BFA">${nearest.atl}</span> · Forma <span style="color:#34D399">${tsbSign}${nearest.tsb}</span>`;
      } else {
        tip.innerHTML = `<strong>${nearest.label}</strong>: ${nearest.val}${nearest.unit ? " " + nearest.unit : ""}`;
      }
      tip.classList.remove("hidden");
      const pctX = Math.max(14, Math.min(86, (nearest.x / meta.w) * 100));
      tip.style.left = `${pctX}%`;
    });

    svg.addEventListener("mouseleave", () => {
      if (crosshair) crosshair.style.display = "none";
      if (dot) dot.style.display = "none";
      tip.classList.add("hidden");
    });
  });
}
