/**
 * Zero-dependency 60-FPS HTML5 Canvas Slippy Tile Map + Thermal GPX Heatmap Engine.
 * Supports OpenStreetMap (Dark, Standard, OpenTopoMap) out-of-the-box and
 * Mapy.com (Turistická, Základní, Zimní) via the local /api/mapy-tile proxy.
 */

export const MAP_STYLES = {
  "osm-dark": {
    label: "OSM Tmavá",
    needsMapyKey: false,
    attribution: "© OpenStreetMap contributors",
    url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    dark: true,
    tileFilter: "invert(92%) hue-rotate(180deg) brightness(86%) contrast(96%) saturate(80%)",
  },
  "osm-std": {
    label: "OpenStreetMap",
    needsMapyKey: false,
    attribution: "© OpenStreetMap contributors",
    url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    dark: false,
    tileFilter: "none",
  },
  "osm-topo": {
    label: "OpenTopoMap",
    needsMapyKey: false,
    attribution: "© OpenStreetMap · © OpenTopoMap",
    url: (z, x, y) => `https://a.tile.opentopomap.org/${z}/${x}/${y}.png`,
    dark: false,
    tileFilter: "none",
  },
  "mapy-outdoor": {
    label: "Mapy.com Turistická",
    needsMapyKey: true,
    attribution: "© Seznam.cz, a.s. · Mapy.com",
    url: (z, x, y) => `/api/mapy-tile/outdoor/${z}/${x}/${y}`,
    dark: false,
  },
  "mapy-basic": {
    label: "Mapy.com Základní",
    needsMapyKey: true,
    attribution: "© Seznam.cz, a.s. · Mapy.com",
    url: (z, x, y) => `/api/mapy-tile/basic/${z}/${x}/${y}`,
    dark: false,
  },
  "mapy-winter": {
    label: "Mapy.com Zimní",
    needsMapyKey: true,
    attribution: "© Seznam.cz, a.s. · Mapy.com",
    url: (z, x, y) => `/api/mapy-tile/winter/${z}/${x}/${y}`,
    dark: false,
  },
};

const TILE_SIZE = 256;

function latLngToWorld(lat, lng, zoom) {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const x = ((lng + 180) / 360) * scale;
  const sinLat = Math.sin((Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function worldToLatLng(x, y, zoom) {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const lng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lng };
}

export class GpxHeatmapController {
  constructor(stageEl, { style = "osm-dark", mode = "heat", tracks = [] } = {}) {
    this.stageEl = stageEl;
    this.canvas = stageEl.querySelector("canvas");
    this.ctx = this.canvas.getContext("2d");
    this.attrEl = stageEl.querySelector(".map-attribution");

    this.style = MAP_STYLES[style] ? style : "osm-dark";
    this.mode = mode; // "heat" | "sport"
    this.tracks = tracks; // [{ id, name, sport, color, points: [{lat, lng}] }]

    this.center = { lat: 50.0755, lng: 14.4378 }; // Default Prague / Czechia
    this.zoom = 9;
    this.targetZoom = 9;
    this.zoomAnchor = null;
    this.tileCache = new Map();
    this.dragging = false;
    this.lastMouse = null;
    this._raf = null;

    this._bindEvents();
    this._resize();
    this.fitTracks();
    this.requestRender();
  }

  setStyle(styleKey) {
    if (!MAP_STYLES[styleKey]) return;
    this.style = styleKey;
    this.requestRender();
  }

  setMode(mode) {
    this.mode = mode === "sport" ? "sport" : "heat";
    this.requestRender();
  }

  setTracks(tracks, refit = false) {
    this.tracks = tracks || [];
    if (refit) this.fitTracks();
    this.requestRender();
  }

  fitTracks() {
    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    let count = 0;
    for (const tr of this.tracks) {
      for (const p of tr.points) {
        if (typeof p.lat !== "number" || typeof p.lng !== "number") continue;
        if (p.lat < minLat) minLat = p.lat;
        if (p.lat > maxLat) maxLat = p.lat;
        if (p.lng < minLng) minLng = p.lng;
        if (p.lng > maxLng) maxLng = p.lng;
        count++;
      }
    }
    if (count < 2) {
      this.center = { lat: 50.0755, lng: 14.4378 };
      this.zoom = 8.5;
      this.targetZoom = 8.5;
      this.zoomAnchor = null;
      return;
    }
    this.center = { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 };
    const rect = this.stageEl.getBoundingClientRect();
    const w = Math.max(320, rect.width - 64);
    const h = Math.max(240, rect.height - 64);

    let bestZ = 14;
    for (let z = 15; z >= 4; z -= 0.5) {
      const nw = latLngToWorld(maxLat, minLng, z);
      const se = latLngToWorld(minLat, maxLng, z);
      if (Math.abs(se.x - nw.x) <= w && Math.abs(se.y - nw.y) <= h) {
        bestZ = z;
        break;
      }
    }
    this.zoom = Math.max(4, Math.min(15, bestZ));
    this.targetZoom = this.zoom;
    this.zoomAnchor = null;
  }

  zoomBy(delta, anchorPx = null) {
    const nextZ = Math.max(3, Math.min(17, this.targetZoom + delta));
    if (Math.abs(nextZ - this.targetZoom) < 0.001) return;
    this.targetZoom = nextZ;
    this.zoomAnchor = anchorPx;
    this.requestRender();
  }

  _stepSmoothZoom() {
    const diff = this.targetZoom - this.zoom;
    if (Math.abs(diff) < 0.005) {
      if (diff !== 0) {
        this._applyZoomLevel(this.targetZoom, this.zoomAnchor);
      }
      this.zoomAnchor = null;
      return false;
    }
    const nextZ = this.zoom + diff * 0.24;
    this._applyZoomLevel(nextZ, this.zoomAnchor);
    return true;
  }

  _applyZoomLevel(nextZ, anchorPx) {
    const prevZ = this.zoom;
    if (anchorPx) {
      const rect = this.stageEl.getBoundingClientRect();
      const cx = rect.width / 2;
      const cy = rect.height / 2;
      const centerW = latLngToWorld(this.center.lat, this.center.lng, prevZ);
      const targetLL = worldToLatLng(centerW.x + (anchorPx.x - cx), centerW.y + (anchorPx.y - cy), prevZ);
      const targetWNew = latLngToWorld(targetLL.lat, targetLL.lng, nextZ);
      this.center = worldToLatLng(targetWNew.x - (anchorPx.x - cx), targetWNew.y - (anchorPx.y - cy), nextZ);
    }
    this.zoom = nextZ;
  }

  _resize() {
    const rect = this.stageEl.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = Math.max(300, Math.round(rect.width));
    this.height = Math.max(260, Math.round(rect.height));
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  _bindEvents() {
    this._onResize = () => {
      this._resize();
      this.requestRender();
    };
    window.addEventListener("resize", this._onResize);

    this.canvas.addEventListener("pointerdown", (e) => {
      this.dragging = true;
      this.lastMouse = { x: e.clientX, y: e.clientY };
      this.canvas.setPointerCapture(e.pointerId);
    });

    this.canvas.addEventListener("pointermove", (e) => {
      if (!this.dragging || !this.lastMouse) return;
      const dx = e.clientX - this.lastMouse.x;
      const dy = e.clientY - this.lastMouse.y;
      this.lastMouse = { x: e.clientX, y: e.clientY };
      const cw = latLngToWorld(this.center.lat, this.center.lng, this.zoom);
      this.center = worldToLatLng(cw.x - dx, cw.y - dy, this.zoom);
      this.requestRender();
    });

    const stopDrag = () => {
      this.dragging = false;
      this.lastMouse = null;
    };
    this.canvas.addEventListener("pointerup", stopDrag);
    this.canvas.addEventListener("pointercancel", stopDrag);

    this.canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        // Gentle, proportional zoom step (smooth on both mouse wheel & trackpad)
        const rawDelta = e.deltaMode === 1 ? e.deltaY * 24 : e.deltaY;
        const step = Math.max(-0.32, Math.min(0.32, -rawDelta * 0.0018));
        this.zoomBy(step, { x: e.clientX - rect.left, y: e.clientY - rect.top });
      },
      { passive: false }
    );

    this.canvas.addEventListener("dblclick", (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.zoomBy(0.75, { x: e.clientX - rect.left, y: e.clientY - rect.top });
    });
  }

  destroy() {
    window.removeEventListener("resize", this._onResize);
    if (this._raf) cancelAnimationFrame(this._raf);
  }

  _getTile(styleKey, z, x, y) {
    const key = `${styleKey}:${z}:${x}:${y}`;
    let entry = this.tileCache.get(key);
    if (entry) return entry;

    const img = new Image();
    img.crossOrigin = "anonymous";
    entry = { img, loaded: false, failed: false };
    img.onload = () => {
      entry.loaded = true;
      this.requestRender();
    };
    img.onerror = () => {
      entry.failed = true;
    };
    img.src = MAP_STYLES[styleKey].url(z, x, y);
    if (this.tileCache.size > 320) {
      const firstKey = this.tileCache.keys().next().value;
      this.tileCache.delete(firstKey);
    }
    this.tileCache.set(key, entry);
    return entry;
  }

  requestRender() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = null;
      const animating = this._stepSmoothZoom();
      this.render();
      if (animating) this.requestRender();
    });
  }

  render() {
    const ctx = this.ctx;
    const styleDef = MAP_STYLES[this.style] || MAP_STYLES["osm-dark"];
    if (this.attrEl) this.attrEl.textContent = styleDef.attribution;

    // 1. Background fill
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = styleDef.dark ? "#091426" : "#1a2a42";
    ctx.fillRect(0, 0, this.width, this.height);

    // 2. Draw Slippy Map Tiles
    const tileZ = Math.max(0, Math.min(18, Math.round(this.zoom)));
    const scaleFactor = Math.pow(2, this.zoom - tileZ);
    const drawnTileSize = TILE_SIZE * scaleFactor;
    const centerW = latLngToWorld(this.center.lat, this.center.lng, this.zoom);
    const originX = centerW.x - this.width / 2;
    const originY = centerW.y - this.height / 2;

    const maxTileIdx = Math.pow(2, tileZ);
    const minTx = Math.floor(originX / drawnTileSize);
    const maxTx = Math.floor((originX + this.width) / drawnTileSize);
    const minTy = Math.max(0, Math.floor(originY / drawnTileSize));
    const maxTy = Math.min(maxTileIdx - 1, Math.floor((originY + this.height) / drawnTileSize));

    ctx.save();
    ctx.filter = styleDef.tileFilter || "none";
    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        const wrappedX = ((tx % maxTileIdx) + maxTileIdx) % maxTileIdx;
        const tile = this._getTile(this.style, tileZ, wrappedX, ty);
        const dx = Math.floor(tx * drawnTileSize - originX);
        const dy = Math.floor(ty * drawnTileSize - originY);
        if (tile.loaded) {
          ctx.drawImage(tile.img, dx, dy, Math.ceil(drawnTileSize) + 1, Math.ceil(drawnTileSize) + 1);
        }
      }
    }
    ctx.restore();

    // Subtle dark veil on light maps in heatmap mode so glowing routes pop crisply
    if (!styleDef.dark && this.mode === "heat") {
      ctx.fillStyle = "rgba(8, 18, 36, 0.28)";
      ctx.fillRect(0, 0, this.width, this.height);
    }

    if (!this.tracks.length) return;

    // 3. Project all visible tracks once
    const projected = [];
    for (const tr of this.tracks) {
      const pts = [];
      for (const p of tr.points) {
        if (typeof p.lat !== "number" || typeof p.lng !== "number") continue;
        const w = latLngToWorld(p.lat, p.lng, this.zoom);
        pts.push([w.x - originX, w.y - originY]);
      }
      if (pts.length >= 2) projected.push({ color: tr.color, pts });
    }

    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (this.mode === "heat") {
      // Multi-pass additive thermal glow: overlapping routes naturally burn brighter -> pink -> amber -> white!
      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      const passes = [
        { width: 11, color: "rgba(14, 165, 233, 0.14)" },
        { width: 6, color: "rgba(244, 63, 94, 0.22)" },
        { width: 2.6, color: "rgba(251, 191, 36, 0.45)" },
        { width: 1.2, color: "rgba(255, 255, 255, 0.35)" },
      ];

      for (const pass of passes) {
        ctx.strokeStyle = pass.color;
        ctx.lineWidth = pass.width;
        ctx.beginPath();
        for (const tr of projected) {
          ctx.moveTo(tr.pts[0][0], tr.pts[0][1]);
          for (let i = 1; i < tr.pts.length; i++) {
            ctx.lineTo(tr.pts[i][0], tr.pts[i][1]);
          }
        }
        ctx.stroke();
      }
      ctx.restore();
    } else {
      // Sport-colored crisp routes
      ctx.save();
      for (const tr of projected) {
        ctx.beginPath();
        ctx.moveTo(tr.pts[0][0], tr.pts[0][1]);
        for (let i = 1; i < tr.pts.length; i++) {
          ctx.lineTo(tr.pts[i][0], tr.pts[i][1]);
        }
        ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
        ctx.lineWidth = 4.5;
        ctx.stroke();

        ctx.strokeStyle = tr.color || "#38BDF8";
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }
      ctx.restore();
    }
  }
}
