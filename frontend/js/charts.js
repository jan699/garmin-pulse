/**
 * Pure SVG telemetry visualizations (rings, intraday curves, stress bars,
 * weekly volume bars, and GPS route map). Zero external chart dependencies.
 */

export function ringGaugeSVG({ value, max = 100, color = "#00A7E1", size = 92, stroke = 8, centerText = "", subText = "" }) {
  const safeVal = Math.max(0, Math.min(max, Number(value) || 0));
  const pct = max > 0 ? safeVal / max : 0;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ * (1 - pct);
  const cx = size / 2;
  const cy = size / 2;

  return `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="flex-shrink:0">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="${stroke}" />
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
      <text x="${cx}" y="${subText ? cy - 2 : cy + 5}" text-anchor="middle" fill="#F1F5F9"
        font-family="JetBrains Mono, monospace" font-size="${size > 85 ? 20 : 16}" font-weight="700">
        ${centerText !== "" ? centerText : Math.round(safeVal)}
      </text>
      ${
        subText
          ? `<text x="${cx}" y="${cy + 14}" text-anchor="middle" fill="#94A3B8" font-size="10" font-weight="500">${subText}</text>`
          : ""
      }
    </svg>
  `;
}

export function areaCurveSVG(values, { color = "#00D2FF", height = 92, minY = null, maxY = null, baselineBand = null } = {}) {
  if (!values || values.length < 2) {
    return `<div style="height:${height}px;display:grid;place-items:center;color:#64748b;font-size:12px">Nedostatek dat pro křivku</div>`;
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
    bandSvg = `<rect x="0" y="${clampedTop.toFixed(1)}" width="${w}" height="${Math.max(2, clampedBot - clampedTop).toFixed(1)}" fill="rgba(16,185,129,0.12)" />`;
  }

  return `
    <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
      <defs>
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${color}" stop-opacity="0.34" />
          <stop offset="100%" stop-color="${color}" stop-opacity="0.01" />
        </linearGradient>
      </defs>
      ${bandSvg}
      <path d="${areaPath}" fill="url(#${gradId})" />
      <path d="${linePath}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" />
    </svg>
  `;
}

export function stressBarsSVG(values, { height = 86 } = {}) {
  if (!values || !values.length) {
    return `<div style="height:${height}px;display:grid;place-items:center;color:#64748b;font-size:12px">Žádná intradenní data stresu</div>`;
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
        val < 26 ? "#38BDF8" : val < 51 ? "#F59E0B" : val < 76 ? "#FB923C" : "#EF4444";
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="${fill}" opacity="0.92" />`;
    })
    .join("");

  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${bars}</svg>`;
}

export function barChartSVG(items, { height = 132, color = "#00A7E1", unit = "" } = {}) {
  if (!items || !items.length) {
    return `<div style="height:${height}px;display:grid;place-items:center;color:#64748b;font-size:12px">Žádná data</div>`;
  }
  const w = 520;
  const h = height;
  const padT = 18;
  const padB = 22;
  const usableH = h - padT - padB;
  const maxVal = Math.max(1, ...items.map((d) => Number(d.value) || 0));
  const gap = 8;
  const barW = Math.max(8, (w - gap * (items.length - 1)) / items.length);

  const bars = items
    .map((item, i) => {
      const v = Number(item.value) || 0;
      const bh = Math.max(2, (v / maxVal) * usableH);
      const x = i * (barW + gap);
      const y = padT + usableH - bh;
      const fill = item.color || color;
      return `
        <g>
          <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="4" fill="${fill}" opacity="0.9" />
          ${
            v > 0 && items.length <= 14
              ? `<text x="${(x + barW / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" fill="#CBD5E1" font-family="JetBrains Mono, monospace" font-size="10">${Math.round(v)}${unit}</text>`
              : ""
          }
          <text x="${(x + barW / 2).toFixed(1)}" y="${h - 4}" text-anchor="middle" fill="#64748B" font-family="JetBrains Mono, monospace" font-size="10">${item.label}</text>
        </g>
      `;
    })
    .join("");

  return `<svg viewBox="0 0 ${w} ${h}">${bars}</svg>`;
}

export function routeMapSVG(track, { width = 560, height = 190 } = {}) {
  const gps = (track || []).filter((p) => typeof p.lat === "number" && typeof p.lng === "number");
  if (gps.length < 2) {
    return `<div style="height:120px;display:grid;place-items:center;color:#64748b;font-size:12px">GPS trasa není k dispozici (nahraj .fit soubor pro vykreslení trasy)</div>`;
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
    <svg viewBox="0 0 ${width} ${height}" style="background:#0c1118;border-radius:10px;border:1px solid rgba(255,255,255,0.06)">
      <path d="${d}" fill="none" stroke="rgba(0,167,225,0.22)" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" />
      <path d="${d}" fill="none" stroke="#00A7E1" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="${start[0].toFixed(1)}" cy="${start[1].toFixed(1)}" r="5" fill="#10B981" stroke="#0B0F14" stroke-width="2" />
      <circle cx="${end[0].toFixed(1)}" cy="${end[1].toFixed(1)}" r="5" fill="#EF4444" stroke="#0B0F14" stroke-width="2" />
    </svg>
  `;
}
