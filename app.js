/* bdciv — Bangladesh as a strategy-game map.
   All geography, districts, cities and resources live in ./data/*.json; this file only builds and draws them. */
(() => {
'use strict';

/* ───────────────────────── helpers ───────────────────────── */
const $ = (s, r = document) => r.querySelector(s);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’'`]/g, '').toLowerCase();
const nf = new Intl.NumberFormat('en-US');
const fmtNum = n => nf.format(Math.round(n));
const fmtPop = n => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 1 : 2) + ' M' : Math.round(n / 1e3) + ' k';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

const ICON = {
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5"/></svg>',
  rank: '<svg viewBox="0 0 24 24"><path d="M5 20V11M12 20V4M19 20v-6"/></svg>',
  layers: '<svg viewBox="0 0 24 24"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg>',
  sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  moon: '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/></svg>',
  help: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1.1.9-1.1 1.8M12 17h.01"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  minus: '<svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>',
  home: '<svg viewBox="0 0 24 24"><path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-6h4v6"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>'
};

/* ───────────────────────── data loading ───────────────────────── */
const FILES = ['meta', 'terrain', 'landmask', 'coastline', 'divisions', 'districts', 'cities', 'resources', 'lenses', 'rivers', 'hazards'];
async function loadData() {
  if (window.BDCIV_DATA) return window.BDCIV_DATA;           // single-file build
  const out = {};
  await Promise.all(FILES.map(async f => {
    const r = await fetch(`data/${f}.json`);
    if (!r.ok) throw new Error(`data/${f}.json → HTTP ${r.status}`);
    out[f] = await r.json();
  }));
  return out;
}

/* ───────────────────────── world model ───────────────────────── */
function buildWorld(D) {
  const { meta, terrain, landmask, coastline } = D;
  const pj = meta.projection, K = pj.unitsPerDegree, XC = pj.lonScale, R = meta.hex.radius, HW = Math.sqrt(3) * R;
  const P = (lo, la) => [(lo - pj.originLon) * K * XC, (pj.originLat - la) * K];
  const ll = (x, y) => [pj.originLon + x / (K * XC), pj.originLat - y / K];
  const T = terrain.types;

  // land mask (0 outside · 1 land · 2 river-ish land · 3 sea) — rivers themselves now come from data/rivers.json
  const MW = landmask.width, MH = landmask.height, MK = new Uint8Array(MW * MH);
  { let p = 0; for (const [v, n] of landmask.rle) { MK.fill(v, p, p + n); p += n; } }
  const mk = (x, y) => { x = Math.round(x); y = Math.round(y); return x < 0 || y < 0 || x >= MW || y >= MH ? 0 : MK[y * MW + x]; };
  const S7 = [[0, 0], ...[0, 1, 2, 3, 4, 5].map(i => [.6 * R * Math.cos(i * Math.PI / 3), .6 * R * Math.sin(i * Math.PI / 3)])];
  const hash = (c, r) => (((c * 73856093) ^ (r * 19349663)) >>> 0) % 1000 / 1000;
  const inR = (v, lo, hi) => (lo == null || v > lo) && (hi == null || v < hi);
  const pipLL = (x, y, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [a, b] = poly[i], [p, q] = poly[j]; if ((b > y) !== (q > y) && x < (p - a) * (y - b) / (q - b) + a) c = !c; } return c; };
  const rules = terrain.rules.map(r => r.polygon ? { ...r, bb: [Math.min(...r.polygon.map(p => p[0])), Math.min(...r.polygon.map(p => p[1])), Math.max(...r.polygon.map(p => p[0])), Math.max(...r.polygon.map(p => p[1]))] } : r);
  const terr = (lo, la) => {
    for (const r of rules) {
      if (r.polygon) { const b = r.bb; if (lo >= b[0] && lo <= b[2] && la >= b[1] && la <= b[3] && pipLL(lo, la, r.polygon)) return r.type; }
      else if (inR(lo, r.lonMin, r.lonMax) && inR(la, r.latMin, r.latMax)) return r.type;
    }
    return terrain.default;
  };

  // hex grid
  const hexes = [];
  for (let r = 0; r * 1.5 * R < MH + 10; r++) for (let c = 0; c * HW < MW + 10; c++) {
    const x = c * HW + (r & 1) * HW / 2, y = r * 1.5 * R, [lo, la] = ll(x, y);
    const n = [0, 0, 0, 0]; for (const [a, b] of S7) n[mk(x + a, y + b)]++;
    let h = null;
    if (n[1] + n[2] >= 2) h = { x, y, lo, la, t: terr(lo, la), j: .5 * hash(c, r) + .25 + .25 * Math.sin(lo * 9.1 + la * 6.3) * Math.cos(lo * 5.3 - la * 11.7) };
    else if (n[3] >= 2) h = { x, y, lo, la, t: 'sea', j: hash(c, r), sea: true };
    if (h) { h.r = r; h.c = c; h.cc = {}; h.i = hexes.length; hexes.push(h); }
  }
  const grid = new Map(hexes.map(h => [h.r * 1000 + h.c, h]));
  // rivers: hex tiles traced from the river-network map (data/rivers.json); [row, col, major]. Tiles on sea are ignored.
  const rv = D.rivers || { tiles: [], labels: [] };
  for (const [r, c, major] of rv.tiles) { const h = grid.get(r * 1000 + c); if (h && !h.sea) { if (major) h.t = 'river'; else h.stream = true; } }
  const isWater = h => h.t === 'river';
  const land = hexes.filter(h => !h.sea), sea = hexes.filter(h => h.sea), rivH = land.filter(h => h.t === 'river');

  // divisions & districts
  const divs = D.divisions.map((d, i) => ({ ...d, idx: i, districts: [], hexes: [] }));
  const divBy = new Map(divs.map(d => [d.name, d]));
  const dists = D.districts.map((d, i) => ({ ...d, idx: i, div: divBy.get(d.division), hexes: [], nbr: new Set(), res: [], cityPlaces: [] }));
  const distBy = new Map(dists.map(d => [d.name, d]));
  dists.forEach(d => { d.div.districts.push(d); d.density = d.pop2022 / d.areaKm2; });

  // places = district seats + extra cities (e.g. the port of Mongla)
  const nearestLand = (x, y) => { let b = null, bd = 1e9; for (const h of land) { if (isWater(h)) continue; const d = (h.x - x) ** 2 + (h.y - y) ** 2; if (d < bd) { bd = d; b = h; } } return b; };
  const cityBy = new Map(D.cities.map(c => [c.name, c]));
  const dflt = meta.defaults, places = [];
  const mkPlace = o => { const [x, y] = P(o.lon, o.lat), h = nearestLand(x, y); return { ...o, x: h.x, y: h.y, h }; };
  for (const d of dists) {
    const c = cityBy.get(d.name);
    const p = mkPlace({ name: d.name, lon: d.lon, lat: d.lat, pop: c ? c.metroPopM : dflt.metroPopM, I: c ? c.industry : dflt.industry, G: c ? c.trade : dflt.trade, F: c ? c.food : null, note: c ? c.note : '', isCity: !!c, capital: !!(c && c.capital), dist: d, div: d.div });
    if (p.F == null) p.F = Math.min(9, T[p.h.t].food);
    places.push(p);
  }
  for (const c of D.cities) if (!distBy.has(c.name))
    places.push(mkPlace({ name: c.name, lon: c.lon, lat: c.lat, pop: c.metroPopM, I: c.industry, G: c.trade, F: c.food, note: c.note, isCity: true, capital: false, dist: null, div: divBy.get(c.division), adminDistrict: c.district }));
  places.sort((a, b) => b.pop - a.pop || (b.dist ? b.dist.areaKm2 : 0) - (a.dist ? a.dist.areaKm2 : 0));

  // area-weighted nearest-seat assignment → districts
  const seats = places.filter(p => p.dist);
  for (const h of land) {
    let b = null, bd = 1e9;
    for (const p of seats) { const d = (h.x - p.x) ** 2 + (h.y - p.y) ** 2 - p.dist.areaKm2 / meta.districtWeightDivisor; if (d < bd) { bd = d; b = p; } }
    h.d = b.dist; h.d.hexes.push(h); h.d.div.hexes.push(h);
  }
  // The weighted split can swallow a small district beside a big one (Jhalokathi vanished entirely in v1).
  // Give every district at least MIN tiles by claiming the nearest ones from neighbours that can spare them.
  const MIN = 3;
  for (const p of seats) {
    const d = p.dist; if (d.hexes.length >= MIN) continue;
    const cand = land.filter(h => h.d !== d).sort((a, b) => ((a.x - p.x) ** 2 + (a.y - p.y) ** 2) - ((b.x - p.x) ** 2 + (b.y - p.y) ** 2));
    for (const h of cand) {
      if (d.hexes.length >= MIN) break;
      if (h.d.hexes.length <= MIN + 2) continue;
      const o = h.d; o.hexes.splice(o.hexes.indexOf(h), 1); o.div.hexes.splice(o.div.hexes.indexOf(h), 1);
      h.d = d; d.hexes.push(h); d.div.hexes.push(h);
    }
  }
  places.forEach(p => p.h.d && (p.isCity && p.h.d.cityPlaces.push(p)));

  // hazard zones (Delta Plan 2100) and recent flood events
  const HZ = D.hazards, hm = HZ.model;
  const warnUnknown = (what, names) => names.forEach(n => { if (!distBy.has(n)) console.warn(`hazards.json: unknown district "${n}" in ${what}`); });
  for (const [id, z] of Object.entries(HZ.zones)) if (z.districts) warnUnknown('zone ' + id, z.districts);
  for (const d of dists) {
    d.zones = Object.keys(HZ.zones).filter(id => { const z = HZ.zones[id]; return (z.districts && z.districts.includes(d.name)) || (z.divisions && z.divisions.includes(d.division)); });
    d.zone = HZ.zonePriority.find(id => id === 'other' || d.zones.includes(id));
    d.events = [];
  }
  for (const ev of HZ.events) for (const lvl of ['severe', 'affected', 'warning']) { const names = ev[lvl] || []; warnUnknown(ev.id, names); for (const n of names) { const d = distBy.get(n); if (d) d.events.push({ ev, level: lvl }); } }
  for (const d of dists) d.recent = clamp(d.events.reduce((a, e) => a + hm.recent.weights[e.level], 0) / hm.recent.fullAt, 0, 1);

  // distance fields over the hex grid (in hexes) → km
  const kmHex = HW * 111.2 / K;                                        // centre-to-centre distance of neighbouring hexes, km
  const bfs = srcs => {
    const dist = new Float32Array(hexes.length).fill(1e9), q = [];
    for (const h of srcs) { dist[h.i] = 0; q.push(h); }
    for (let qi = 0; qi < q.length; qi++) {
      const h = q[qi], e = h.r & 1, c = h.c, r = h.r;
      for (const [cc, rr] of [[c + 1, r], [c + e, r + 1], [c + e - 1, r + 1], [c - 1, r], [c + e - 1, r - 1], [c + e, r - 1]]) {
        const n = grid.get(rr * 1000 + cc); if (n && dist[n.i] > dist[h.i] + 1) { dist[n.i] = dist[h.i] + 1; q.push(n); }
      }
    }
    return dist;
  };
  const dRiver = bfs(rivH), dStream = bfs(land.filter(h => h.stream)), dSea = bfs(sea);

  // per-tile yields (0–10); flood = documented inundation class + river / tributary / surge / flash / recent-event terms
  const [dLo, dHi] = meta.popDensityRangePerKm2, dw = meta.popDensityWeight;
  const densScore = d => clamp(10 * (Math.log(d.density) - Math.log(dLo)) / (Math.log(dHi) - Math.log(dLo)), 0, 10);
  dists.forEach(d => d.dens = densScore(d));
  const FC = HZ.inundationClasses.map(c => c.score), classScore = f => { const i = Math.min(3, Math.floor(f)), t = f - i; return FC[i] * (1 - t) + FC[i + 1] * t; };
  const sus = hm.susceptibility;
  for (const h of land) {
    const t = T[h.t]; let ci = 0, ind = 0;
    for (const p of places) {
      const d2 = (h.x - p.x) ** 2 + (h.y - p.y) ** 2; if (d2 > 12000) continue;      // beyond ~4σ the Gaussians are ~0
      const sp = Math.sqrt(p.pop);
      ci += 3 * sp * Math.exp(-d2 / (2 * (14 + 3 * sp) ** 2));
      ind += p.I * 1.1 * Math.exp(-d2 / (2 * (12 + p.I * 1.5) ** 2));
    }
    const f = t.f ?? 2, s0 = clamp(sus.base + sus.perClass * f, sus.base, sus.max), kmR = dRiver[h.i] * kmHex, kmS = dStream[h.i] * kmHex, kmC = Math.max(0, dSea[h.i] - .5) * kmHex;
    const coastal = h.d.zones.includes('coastal'), zs = h.d.zones;
    const fx = {
      base: classScore(f),
      river: hm.riverMajor.amp * s0 * Math.exp(-kmR / hm.riverMajor.decayKm),
      stream: hm.stream.amp * s0 * Math.exp(-kmS / hm.stream.decayKm),
      surge: hm.surge.amp * (coastal ? hm.surge.coastalZone : hm.surge.elsewhere) * Math.exp(-kmC / hm.surge.decayKm),
      flash: hm.flash.terrains.includes(h.t) && hm.flash.zones.some(z => zs.includes(z)) ? hm.flash.amp : 0,
      recent: hm.recent.amp * h.d.recent
    };
    h.fx = fx;
    const salt = coastal ? hm.salinity.foodPenalty * Math.exp(-kmC / hm.salinity.decayKm) : 0;
    h.v = {
      pop: clamp((1 - dw) * Math.min(10, t.pop + ci) + dw * h.d.dens, 0, 10),
      food: clamp(t.food + (h.stream ? .5 : 0) - ci * .12 - salt, 0, 10),
      ind: Math.min(10, ind),
      flood: clamp(fx.base + fx.river + fx.stream + fx.surge + fx.flash + fx.recent, 0, 10)
    };
  }

  // borders (district / division / selection outlines)
  const cr = (h, i) => { const a = (60 * i - 30) * Math.PI / 180; return [h.x + R * Math.cos(a), h.y + R * Math.sin(a)]; };
  const PD = new Path2D(), PV = new Path2D(), DP = new Map(), VP = new Map();
  dists.forEach(d => DP.set(d, new Path2D())); divs.forEach(v => VP.set(v, new Path2D()));
  for (const h of land) {
    const e = h.r & 1, c = h.c, r = h.r, nb = [[c + 1, r], [c + e, r + 1], [c + e - 1, r + 1], [c - 1, r], [c + e - 1, r - 1], [c + e, r - 1]];
    for (let i = 0; i < 6; i++) {
      const n = grid.get(nb[i][1] * 1000 + nb[i][0]), a = cr(h, i), b = cr(h, (i + 1) % 6);
      const seg = Q => { Q.moveTo(a[0], a[1]); Q.lineTo(b[0], b[1]); };
      if (!n || n.sea) { seg(DP.get(h.d)); seg(VP.get(h.d.div)); }
      else if (n.d.div !== h.d.div) { seg(PV); seg(DP.get(h.d)); seg(VP.get(h.d.div)); h.d.nbr.add(n.d); }
      else if (n.d !== h.d) { seg(PD); seg(DP.get(h.d)); h.d.nbr.add(n.d); }
    }
  }
  // coastline: PCO = every ring (even-odd clip); PMAIN = mainland + offshore islands; PHOLE = hand-drawn water bodies inside the mainland
  const ring0 = coastline.rings[0];
  const pip = (x, y, f) => { let c = false; for (let i = 0, j = f.length - 2; i < f.length; j = i, i += 2) { const a = f[i], b = f[i + 1], p = f[j], q = f[j + 1]; if ((b > y) !== (q > y) && x < (p - a) * (y - b) / (q - b) + a) c = !c; } return c; };
  const PCO = new Path2D(), PMAIN = new Path2D(), PHOLE = new Path2D();
  coastline.rings.forEach((r, k) => {
    const q = new Path2D(); q.moveTo(r[0], r[1]); for (let i = 2; i < r.length; i += 2) q.lineTo(r[i], r[i + 1]); q.closePath();
    PCO.addPath(q); (k === 0 || !pip(r[0], r[1], ring0) ? PMAIN : PHOLE).addPath(q);
  });

  // aggregates, anchors, bounding boxes
  const agg = (o, hs) => {
    let sx = 0, sy = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; const av = { pop: 0, food: 0, ind: 0, flood: 0 };
    for (const h of hs) { sx += h.x; sy += h.y; x0 = Math.min(x0, h.x); x1 = Math.max(x1, h.x); y0 = Math.min(y0, h.y); y1 = Math.max(y1, h.y); for (const k in av) av[k] += h.v[k]; }
    const n = hs.length; for (const k in av) av[k] /= n; o.avgBase = hs.reduce((a, h) => a + h.fx.base, 0) / n;
    let b = null, bd = 1e9; for (const h of hs) { const d = (h.x - sx / n) ** 2 + (h.y - sy / n) ** 2; if (d < bd) { bd = d; b = h; } }
    o.avg = av; o.ax = b.x; o.ay = b.y; o.box = { x0, y0, x1, y1 }; o.tiles = n;
  };
  dists.forEach(d => agg(d, d.hexes));
  divs.forEach(v => {
    agg(v, v.hexes);
    v.pop2022 = v.districts.reduce((a, d) => a + d.pop2022, 0); v.areaKm2 = v.districts.reduce((a, d) => a + d.areaKm2, 0); v.density = v.pop2022 / v.areaKm2;
  });
  [...dists].sort((a, b) => b.pop2022 - a.pop2022).forEach((d, i) => d.rankPop = i + 1);
  [...dists].sort((a, b) => b.density - a.density).forEach((d, i) => d.rankDens = i + 1);

  // resources
  const res = D.resources.map((r, i) => {
    const [x, y] = P(r.lon, r.lat); let b = null, bd = 1e9;
    for (const h of land) { const d = (h.x - x) ** 2 + (h.y - y) ** 2; if (d < bd) { bd = d; b = h; } }
    const o = { ...r, id: i, x, y, d: b.d }; b.d.res.push(o); return o;
  });

  return {
    meta, T, R, HW, MW, MH, vw: meta.map.viewWidth, vh: meta.map.viewHeight, P, ll, hexes, land, sea, rivH, grid, rivers: rv, hz: HZ, places, dists, distBy, divs, divBy, res,
    PD, PV, DP, VP, PCO, PMAIN, PHOLE, lenses: D.lenses, lensBy: Object.fromEntries(D.lenses.map(l => [l.id, l])),
    totalPop: dists.reduce((a, d) => a + d.pop2022, 0), totalArea: dists.reduce((a, d) => a + d.areaKm2, 0),
    resCats: [...new Set(res.map(r => r.category))]
  };
}

/* ───────────────────────── app state ───────────────────────── */
let WD, DATA;
const st = {
  lens: 'terrain', theme: document.documentElement.dataset.theme || 'dark',
  showRes: true, resCats: new Set(), showNames: true, showBorders: true,
  selD: null, selV: null, selRes: null, selHex: null, hovHex: null, hovRes: null,
  rankOpen: false, rankMode: 'dist', rankMetric: null, perf: 'auto'
};
let W = 0, H = 0, dpr = 1, s = 1, ox = 0, oy = 0, fitS = 1, dirty = false, anim = null, C = {};
let banners = [], resHits = [];
const cv = $('#map'), mainCtx = cv.getContext('2d', { alpha: false }), mini = $('#mini'), mg = mini.getContext('2d');
let g = mainCtx;                                    // current 2D context (main canvas, or the base layer while it paints)
const ST = { lite: false };                        // performance flags
let miniBase = null, miniOn = true;

/* ───────────────────────── camera ───────────────────────── */
const mobile = () => W < 760;
function insets() {
  if (mobile()) { const sheet = (st.selD || st.selV || st.selRes || st.rankOpen) ? Math.round(H * .4) : 0; return { t: 112, b: 64 + sheet, l: 0, r: 0 }; }
  return { t: 64, b: 84, l: st.rankOpen ? 344 : 0, r: 364 };
}
function freeRect() { const i = insets(); return { x: i.l, y: i.t, w: Math.max(200, W - i.l - i.r), h: Math.max(200, H - i.t - i.b) }; }
function fc() { const f = freeRect(); return [f.x + f.w / 2, f.y + f.h / 2]; }
function camGet() { const [fx, fy] = fc(); return { cx: (fx - ox) / s, cy: (fy - oy) / s, z: s / fitS }; }
function camSet(cx, cy, sAbs) { const [fx, fy] = fc(); s = clamp(sAbs, fitS * .7, fitS * 12); ox = fx - cx * s; oy = fy - cy * s; }
function clampCam() { const [fx, fy] = fc(), cx = (fx - ox) / s, cy = (fy - oy) / s, nx = clamp(cx, -10, WD.MW + 10), ny = clamp(cy, -10, WD.MH + 10); if (nx !== cx || ny !== cy) { ox = fx - nx * s; oy = fy - ny * s; } }
function computeFit() { const f = freeRect(); fitS = Math.min(f.w / (WD.vw + 16), f.h / (WD.vh + 16)); }
function fitView(ms = 0) { computeFit(); flyTo(WD.vw / 2, WD.vh / 2 - 2, fitS, ms); }
function cancelAnim() { if (anim) { cancelAnimationFrame(anim.id); anim = null; } }
function flyTo(cx, cy, sAbs, ms = 650) {
  cancelAnim();
  const tz = clamp(sAbs, fitS * .7, fitS * 12);
  if (reduceMotion || ms <= 0) { camSet(cx, cy, tz); requestDraw(); scheduleHash(); return; }
  const a = camGet(), t0 = performance.now(), s0 = s; anim = { id: 0 };
  const step = now => {
    const t = Math.min(1, (now - t0) / ms), e = t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    camSet(a.cx + (cx - a.cx) * e, a.cy + (cy - a.cy) * e, Math.exp(Math.log(s0) + (Math.log(tz) - Math.log(s0)) * e)); draw();
    if (t < 1) anim.id = requestAnimationFrame(step); else { anim = null; scheduleHash(); }
  };
  anim.id = requestAnimationFrame(step);
}
function fitBox(b, pad = 1.4, minS = 0) {
  const f = freeRect(), bw = (b.x1 - b.x0) * pad + 4 * WD.R, bh = (b.y1 - b.y0) * pad + 4 * WD.R;
  return Math.max(minS, Math.min(f.w / bw, f.h / bh));
}
function zoomAt(k, px, py) {
  const n = clamp(s * k, fitS * .7, fitS * 12); ox = px - (px - ox) * n / s; oy = py - (py - oy) * n / s; s = n; clampCam(); requestDraw(); scheduleHash();
}
function zoomCenter(k) { const c = camGet(); flyTo(c.cx, c.cy, s * k, 220); }

/* ───────────────────────── colours & drawing ───────────────────────── */
function readColors() {
  const cs = getComputedStyle(document.documentElement);
  C = { bg: cs.getPropertyValue('--bg').trim(), ink: cs.getPropertyValue('--ink').trim(), acc: cs.getPropertyValue('--acc').trim(), panel: cs.getPropertyValue('--panel').trim(), line: cs.getPropertyValue('--line').trim() };
}
/* Rendering is split in two so interaction stays cheap on slow devices:
     1. BASE  – sea, land, rivers, glyphs, borders. Drawn with a handful of batched Path2D fills into an offscreen
                bitmap (viewport + 20 % margin). Re-rendered only when the lens / theme / focus changes or after a
                zoom/pan settles.
     2. FRAME – blit the bitmap (scaled/translated while you gesture), then selection outlines, labels, minimap. */
const J_Q = 5;                                                         // jitter quantised to 5 shades → colours batch well
const jit = h => Math.min(J_Q - 1, Math.floor(h.j * J_Q)) / (J_Q - 1) - .5;
function hexColor(h, L = st.lens) {
  let c = h.cc[L]; if (c) return c;
  const ln = WD.lensBy[L], j = jit(h);
  if (ln.kind === 'terrain') { const t = WD.T[h.t].hsl; c = `hsl(${t[0]},${t[1]}%,${+(t[2] + j * 7).toFixed(1)}%)`; }
  else if (ln.kind === 'zones') { const z = WD.hz.zones[h.d.zone]; c = `hsl(${z.hue},${z.s}%,${+(z.l + j * 4).toFixed(1)}%)`; }
  else if (ln.kind === 'political') c = `hsl(${h.d.div.hue},46%,${+(27 + (h.d.idx % 3) * 6 + j * 4).toFixed(1)}%)`;
  else c = `hsl(${ln.hue},55%,${+(14 + h.v[L] * 4.6 + j * 2).toFixed(1)}%)`;
  return h.cc[L] = c;
}
const tName = h => h.stream ? `River · ${WD.T[h.t].name}` : WD.T[h.t].name;
const OFF = [...Array(6)].map((_, i) => { const a = (60 * i - 30) * Math.PI / 180; return [Math.cos(a), Math.sin(a)]; });
function hp(x, y, k = 1) { const R = WD.R * k; g.beginPath(); for (let i = 0; i < 6; i++) { const px = x + OFF[i][0] * R, py = y + OFF[i][1] * R; i ? g.lineTo(px, py) : g.moveTo(px, py); } g.closePath(); }
function inFocus(h) { return st.selD ? h.d === st.selD : st.selV ? h.d.div === st.selV : null; }
function resVisible(r) { return st.showRes && st.resCats.has(r.category); }

/* ---- static geometry, built once ---- */
const cache = { ready: false, lens: new Map(), focus: { key: null } };
const hexAdd = (p, x, y) => { const R = WD.R; for (let i = 0; i < 6; i++) { const X = x + OFF[i][0] * R, Y = y + OFF[i][1] * R; i ? p.lineTo(X, Y) : p.moveTo(X, Y); } p.closePath(); };
function buildStatic() {
  const c = cache; c.sea = [new Path2D(), new Path2D(), new Path2D()]; c.seaEdge = new Path2D(); c.landEdge = new Path2D(); c.rivEdge = new Path2D(); c.stream = new Path2D();
  c.glyph = { peak: new Path2D(), dots: new Path2D(), dot: new Path2D(), wave: new Path2D(), waveL: new Path2D() };
  for (const h of WD.sea) { hexAdd(c.sea[Math.min(2, Math.floor(h.j * 3))], h.x, h.y); hexAdd(c.seaEdge, h.x, h.y); }
  for (const h of WD.land) {
    const riv = h.t === 'river'; hexAdd(riv ? c.rivEdge : c.landEdge, h.x, h.y); if (h.stream) hexAdd(c.stream, h.x, h.y);
    if (riv) continue; const k = h.stream ? 'waveL' : WD.T[h.t].glyph; if (!k) continue; const p = c.glyph[k], x = h.x, y = h.y, u = .55;
    if (k === 'peak') { p.moveTo(x, y - 4 * u); p.lineTo(x + 4 * u, y + 3 * u); p.lineTo(x - 4 * u, y + 3 * u); p.closePath(); }
    else if (k === 'dots') for (const [a, b] of [[-3, 0], [2, -2], [2, 3]]) { p.moveTo(x + a * u + 1.5 * u, y + b * u); p.arc(x + a * u, y + b * u, 1.5 * u, 0, 7); }
    else if (k === 'dot') { p.moveTo(x + 2 * u, y); p.arc(x, y, 2 * u, 0, 7); }
    else { p.moveTo(x - 4 * u, y); p.quadraticCurveTo(x - 2 * u, y - 2 * u, x, y); p.quadraticCurveTo(x + 2 * u, y + 2 * u, x + 4 * u, y); }
  }
  c.ready = true;
}
function landBatch(L) {                                                // colour → Path2D, per lens
  let b = cache.lens.get(L); if (b) return b; b = { land: new Map(), riv: new Map() };
  for (const h of WD.land) { const m = h.t === 'river' ? b.riv : b.land, col = hexColor(h, L); let p = m.get(col); if (!p) m.set(col, p = new Path2D()); hexAdd(p, h.x, h.y); }
  cache.lens.set(L, b); return b;
}
const focusKey = () => st.selD ? 'd:' + st.selD.name : st.selV ? 'v:' + st.selV.name : '';
function focusPaths() {
  const key = focusKey();
  if (cache.focus.key === key) return cache.focus;
  const f = { key, dim: new Path2D(), dimR: new Path2D(), hi: new Path2D(), hiR: new Path2D() };
  if (key) for (const h of WD.land) { const inn = inFocus(h), r = h.t === 'river'; hexAdd(inn ? (r ? f.hiR : f.hi) : (r ? f.dimR : f.dim), h.x, h.y); }
  return cache.focus = f;
}

/* ---- base layer ---- */
const base = { cv: document.createElement('canvas'), ok: false, key: '', t: 0, s: 1, ox: 0, oy: 0, mx: 0, my: 0, dpr: 1 };
base.ctx = base.cv.getContext('2d');
const baseKey = () => [st.lens, st.theme, ST.lite, focusKey(), st.showBorders, W, H, dpr].join('|');
function renderBase() {
  const t0 = performance.now(); if (!cache.ready) buildStatic();
  const b = base, mx = Math.round(W * .2), my = Math.round(H * .2), k = Math.min(dpr, Math.sqrt(6e6 / ((W + 2 * mx) * (H + 2 * my))));
  b.dpr = k; b.mx = mx; b.my = my; const cw = Math.round((W + 2 * mx) * k), ch = Math.round((H + 2 * my) * k);
  if (b.cv.width !== cw || b.cv.height !== ch) { b.cv.width = cw; b.cv.height = ch; }
  const saved = g; g = b.ctx; focusPaths();
  g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = C.bg; g.fillRect(0, 0, cw, ch);
  g.setTransform(k * s, 0, 0, k * s, k * (ox + mx), k * (oy + my));
  paintBase(); g = saved;
  b.s = s; b.ox = ox; b.oy = oy; b.key = baseKey(); b.ok = true; b.t = performance.now();
  b.cost = b.t - t0;
  // slow device? switch to Lite once, automatically (unless the user pinned a mode)
  if (st.perf === 'auto' && !ST.lite && b.cost > 90 && !renderBase.warned) { renderBase.warned = true; applyPerf('lite', true); }
}
function paintBase() {
  const R = WD.R, hexPx = R * s, light = st.theme === 'light', px = n => n / s, ln = WD.lensBy[st.lens], lite = ST.lite;
  g.lineJoin = 'round'; g.lineCap = 'round';
  // sea
  for (let q = 0; q < 3; q++) { g.fillStyle = light ? `hsl(205,45%,${68 + 4 * (q + .5) / 3}%)` : `hsl(208,40%,${22 + 3 * (q + .5) / 3}%)`; g.fill(cache.sea[q]); }
  if (!lite && hexPx >= 6.5) { g.lineWidth = .6; g.strokeStyle = light ? 'rgba(20,50,80,.10)' : 'rgba(0,0,0,.2)'; g.stroke(cache.seaEdge); }
  if (!lite) { g.strokeStyle = light ? 'rgba(255,255,255,.6)' : 'rgba(120,190,235,.2)'; g.lineWidth = clamp(px(18), 1.5, 10); g.stroke(WD.PCO); }
  // water base (hand-drawn cut-outs show through as river-blue)
  const rc = WD.T.river.hsl; g.fillStyle = `hsl(${rc[0]},${rc[1]}%,${rc[2]}%)`; g.fill(WD.PMAIN);
  const lb = landBatch(st.lens), f = cache.focus, tint = ln.kind === 'terrain' ? .62 : ln.id === 'flood' ? .3 : 0;
  const edge = hexPx >= (lite ? 9 : 6.5), glyphs = ln.kind === 'terrain' && hexPx >= (lite ? 7 : 4.5);
  // land (clipped to the coastline, even-odd so the hand-drawn water bodies stay open)
  g.save(); g.clip(WD.PCO, 'evenodd');
  for (const [col, p] of lb.land) { g.fillStyle = col; g.fill(p); }
  if (tint) { g.fillStyle = `rgba(72,150,214,${tint})`; g.fill(cache.stream); }
  if (f.key) { g.fillStyle = 'rgba(8,14,22,.42)'; g.fill(f.dim); g.fillStyle = 'rgba(255,255,255,.1)'; g.fill(f.hi); }
  if (edge) { g.lineWidth = .6; g.strokeStyle = 'rgba(0,0,0,.2)'; g.stroke(cache.landEdge); }
  if (glyphs) {
    g.fillStyle = 'rgba(0,0,0,.28)'; g.strokeStyle = 'rgba(0,0,0,.28)'; g.fill(cache.glyph.peak); g.fill(cache.glyph.dots); g.fill(cache.glyph.dot);
    g.lineWidth = .5; g.strokeStyle = 'rgba(235,248,255,.8)'; g.stroke(cache.glyph.waveL); g.strokeStyle = 'rgba(0,0,0,.28)'; g.stroke(cache.glyph.wave);
  }
  g.restore();
  // major rivers on top (clipped to the outer coast only)
  g.save(); g.clip(WD.PMAIN);
  for (const [col, p] of lb.riv) { g.fillStyle = col; g.fill(p); }
  if (f.key) { g.fillStyle = 'rgba(8,14,22,.42)'; g.fill(f.dimR); g.fillStyle = 'rgba(255,255,255,.1)'; g.fill(f.hiR); }
  if (edge) { g.lineWidth = .6; g.strokeStyle = 'rgba(0,0,0,.2)'; g.stroke(cache.rivEdge); }
  g.restore();
  if (st.showBorders) {
    g.lineWidth = px(.8); g.strokeStyle = 'rgba(255,255,255,.2)'; g.stroke(WD.PD);
    g.lineWidth = px(1.6); g.strokeStyle = 'rgba(255,255,255,.6)'; g.stroke(WD.PV);
  }
  g.lineWidth = px(1); g.strokeStyle = 'rgba(190,225,255,.35)'; g.stroke(WD.PHOLE);
  g.lineWidth = px(2.4); g.strokeStyle = 'rgba(242,193,78,.95)'; g.stroke(WD.PMAIN);
}
function baseStatus() {
  const b = base; if (!b.ok || b.key !== baseKey()) return 'invalid';
  const k = s / b.s; if (k < .7 || k > 1.45) return 'stale';
  const tx = ox - k * b.ox, ty = oy - k * b.oy;                         // viewport corners in base-screen coords
  if ((0 - tx) / k < -b.mx || (W - tx) / k > W + b.mx || (0 - ty) / k < -b.my || (H - ty) / k > H + b.my) return 'stale';
  return 'ok';
}
const needsFresh = () => { const b = base, k = s / b.s; return Math.abs(k - 1) > .03 || Math.abs(ox - b.ox) > b.mx * .5 || Math.abs(oy - b.oy) > b.my * .5; };
let idleT = 0;
function requestDraw() { if (!dirty) { dirty = true; requestAnimationFrame(() => { if (dirty) draw(); }); } }
function draw() {
  dirty = false;
  const status = baseStatus();
  if (status === 'invalid' || (status === 'stale' && performance.now() - base.t > 160)) renderBase();
  g = mainCtx; const b = base, k = s / b.s;
  g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = C.bg; g.fillRect(0, 0, cv.width, cv.height);
  g.setTransform(dpr * k, 0, 0, dpr * k, dpr * (ox - k * b.ox), dpr * (oy - k * b.oy));
  g.drawImage(b.cv, -b.mx, -b.my, b.cv.width / b.dpr, b.cv.height / b.dpr);
  // overlay: selection outlines + hover (world transform)
  g.setTransform(dpr * s, 0, 0, dpr * s, dpr * ox, dpr * oy); g.lineJoin = 'round'; g.lineCap = 'round';
  const px = n => n / s;
  if (st.selV) { g.lineWidth = px(3.2); g.strokeStyle = '#fff'; g.stroke(WD.VP.get(st.selV)); }
  if (st.selD) { g.lineWidth = px(2.8); g.strokeStyle = '#fff'; g.stroke(WD.DP.get(st.selD)); }
  for (const [h, col] of [[st.hovHex, '#fff'], [st.selHex, C.acc]]) if (h && !h.sea) { hp(h.x, h.y); g.strokeStyle = col; g.lineWidth = px(1.8); g.stroke(); }
  drawLabels(); drawMini();
  clearTimeout(idleT); idleT = setTimeout(() => { if (needsFresh()) { renderBase(); requestDraw(); } }, 150);   // crisp again once things settle
}

/* labels in screen space, with simple collision avoidance */
function drawLabels() {
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.textAlign = 'center'; g.textBaseline = 'middle';
  const fs = Math.max(10, Math.min(14, 10 * Math.sqrt(s)));
  const toX = x => x * s + ox, toY = y => y * s + oy;
  // division names (watermark)
  const z = s / fitS, wm = clamp((2.4 - z) / .9, 0, 1);              // watermark fades out as you zoom in
  if (st.showNames && wm > 0) {
    g.save(); g.font = `700 ${Math.round(11 + 4 * Math.sqrt(s))}px Georgia,serif`; try { g.letterSpacing = '3px'; } catch (e) { }
    for (const v of WD.divs) { const X = toX(v.ax), Y = toY(v.ay); if (X < -80 || X > W + 80 || Y < -30 || Y > H + 30) continue; g.fillStyle = `rgba(255,255,255,${(st.selV === v ? .8 : .36) * wm})`; g.fillText(v.name.toUpperCase(), X, Y); }
    g.restore();
  }
  // river names
  if (st.showNames && z < 4 && WD.rivers.labels) {
    g.save(); g.font = `italic 600 ${Math.round(10 + 2.5 * Math.sqrt(s))}px Georgia,serif`; g.lineWidth = 3; g.lineJoin = 'round'; g.strokeStyle = 'rgba(8,14,22,.85)'; g.fillStyle = '#bfe4ff';
    for (const l of WD.rivers.labels) { const [mx, my] = WD.P(l.lon, l.lat), X = toX(mx), Y = toY(my); if (X < -80 || X > W + 80 || Y < -30 || Y > H + 30) continue; g.strokeText(l.name, X, Y); g.fillText(l.name, X, Y); }
    g.restore();
  }
  // resources
  resHits = [];
  if (st.showRes) {
    g.font = `${Math.round(fs + 4)}px system-ui,"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
    const dim = (st.selD || st.selV);
    for (const r of WD.res) {
      if (!resVisible(r)) continue; const X = toX(r.x), Y = toY(r.y); if (X < -20 || X > W + 20 || Y < -20 || Y > H + 20) continue;
      const on = st.selRes === r || st.hovRes === r;
      if (on) { g.beginPath(); g.arc(X, Y, fs + 5, 0, 7); g.fillStyle = 'rgba(10,18,28,.75)'; g.fill(); g.lineWidth = 1.5; g.strokeStyle = on && st.selRes === r ? C.acc : '#fff'; g.stroke(); }
      g.globalAlpha = dim && !on && !(st.selD ? r.d === st.selD : r.d.div === st.selV) ? .45 : 1;
      g.fillText(r.icon, X, Y + 1); g.globalAlpha = 1; resHits.push({ x: X, y: Y, r: fs + 6, res: r });
    }
  }
  // banners & district names
  banners = []; const placed = [];
  const free = (x, y, w, h) => { for (const q of placed) if (x < q[0] + q[2] + 3 && x + w + 3 > q[0] && y < q[1] + q[3] + 2 && y + h + 2 > q[1]) return false; placed.push([x, y, w, h]); return true; };
  const bs = p => (p.pop >= 1 || (p.dist && p.dist.name === p.dist.div.capital)) ? 0 : p.pop >= .3 ? 1.25 : 2.3;   // in units of the fit zoom
  const selPlaces = new Set(); if (st.selD) for (const p of WD.places) if (p.dist === st.selD) selPlaces.add(p);
  const order = [...selPlaces, ...WD.places.filter(p => !selPlaces.has(p))];
  const showY = z >= 3;
  g.lineJoin = 'round';
  for (const p of order) {
    const X = toX(p.x), Y = toY(p.y); if (X < -90 || X > W + 90 || Y < -40 || Y > H + 40) continue;
    const isSel = selPlaces.has(p), banner = st.showNames && (z >= bs(p) || isSel) || (!st.showNames && isSel);
    const focus = st.selD ? p.h.d === st.selD : st.selV ? p.h.d.div === st.selV : null;
    g.globalAlpha = focus === false ? .5 : 1;
    if (banner) {
      const rad = 4 + Math.pow(p.pop, .4), t = (p.capital ? '★ ' : '') + p.name;
      g.font = `600 ${fs}px system-ui,sans-serif`;
      const tw = g.measureText(t).width + 14, bx = X - tw / 2, by = Y + rad + 3, bh = fs + 8, bh2 = showY ? fs + 5 : 0;
      if (!isSel && !free(bx, Y - rad, tw, bh + rad + 3 + bh2)) { g.globalAlpha = 1; continue; }
      if (isSel) placed.push([bx, Y - rad, tw, bh + rad + 3 + bh2]);
      g.beginPath(); g.arc(X, Y, rad, 0, 7); g.fillStyle = '#f6f1e2'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#c0392b'; g.stroke();
      g.beginPath(); g.roundRect(bx, by, tw, bh, 5); g.fillStyle = 'rgba(10,18,28,.9)'; g.fill(); g.lineWidth = 1; g.strokeStyle = isSel ? '#fff' : '#f2c14e'; g.stroke();
      g.fillStyle = '#fff'; g.fillText(t, X, by + bh / 2 + .5);
      if (showY) {
        g.font = `500 ${fs - 1}px system-ui,"Apple Color Emoji","Segoe UI Emoji",sans-serif`;
        const yt = `🌾${p.F}  ⚙${p.I}  💰${p.G}`, yw = g.measureText(yt).width + 12, yy = by + bh + 2;
        g.beginPath(); g.roundRect(X - yw / 2, yy, yw, bh2 - 1, 4); g.fillStyle = 'rgba(10,18,28,.78)'; g.fill(); g.fillStyle = '#e8eef4'; g.fillText(yt, X, yy + (bh2 - 1) / 2 + .5);
      }
      banners.push({ x: bx, y: Y - rad, w: tw, h: bh + rad + 3, p });
    } else if (p.dist && st.showNames && z >= 1.15) {
      g.font = `500 ${Math.round(8 + 2.2 * Math.min(s, 3))}px system-ui,sans-serif`;
      const tw = g.measureText(p.name).width, hh = 11 + 2 * Math.min(s, 3);
      if (!free(X - tw / 2, Y - hh / 2, tw, hh)) { g.globalAlpha = 1; continue; }
      g.lineWidth = 3; g.strokeStyle = 'rgba(8,14,22,.82)'; g.fillStyle = '#f4f1e6'; g.strokeText(p.name, X, Y); g.fillText(p.name, X, Y);
    }
    g.globalAlpha = 1;
  }
}

/* minimap */
function buildMini() {
  const w = 126, h = 176, k = Math.min(w / WD.MW, h / WD.MH);
  mini.width = Math.round(w * dpr); mini.height = Math.round(h * dpr); mini.style.width = w + 'px'; mini.style.height = h + 'px';
  miniBase = document.createElement('canvas'); miniBase.width = mini.width; miniBase.height = mini.height;
  const b = miniBase.getContext('2d'); b.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);
  for (const h of WD.land) { b.fillStyle = `hsl(${h.d.div.hue},50%,${(h.t === 'river' || h.t === 'stream') ? 58 : 42}%)`; b.fillRect(h.x - WD.R * .9, h.y - WD.R * .9, WD.R * 1.8, WD.R * 1.8); }
  mini._k = k;
}
function drawMini() {
  if (!miniBase || !miniOn) return;
  mg.setTransform(1, 0, 0, 1, 0, 0); mg.clearRect(0, 0, mini.width, mini.height); mg.drawImage(miniBase, 0, 0);
  const f = freeRect(), k = mini._k * dpr, rx = ((f.x - ox) / s) * k, ry = ((f.y - oy) / s) * k, rw = (f.w / s) * k, rh = (f.h / s) * k;
  mg.save(); mg.beginPath(); mg.rect(0, 0, mini.width, mini.height); mg.clip();
  mg.lineWidth = 1.6 * dpr; mg.strokeStyle = C.acc; mg.fillStyle = 'rgba(242,193,78,.12)'; mg.fillRect(rx, ry, rw, rh); mg.strokeRect(rx, ry, rw, rh); mg.restore();
}
function miniMove(e) {
  const r = mini.getBoundingClientRect(), k = mini._k, x = (e.clientX - r.left) / k, y = (e.clientY - r.top) / k;
  cancelAnim(); camSet(x, y, s); clampCam(); requestDraw(); scheduleHash();
}

/* ───────────────────────── picking & selection ───────────────────────── */
function pickHex(px, py) {
  const x = (px - ox) / s, y = (py - oy) / s, R = WD.R, HW = WD.HW, r0 = Math.round(y / (1.5 * R)); let b = null, bd = 1e9;
  for (let r = r0 - 1; r <= r0 + 1; r++) { const c0 = Math.round((x - (r & 1) * HW / 2) / HW); for (let c = c0 - 1; c <= c0 + 1; c++) { const h = WD.grid.get(r * 1000 + c); if (h) { const d = Math.hypot(h.x - x, h.y - y); if (d < bd) { bd = d; b = h; } } } }
  return bd < R * 1.05 ? b : null;
}
const resAt = (px, py) => { for (let i = resHits.length - 1; i >= 0; i--) { const q = resHits[i]; if (Math.hypot(q.x - px, q.y - py) < q.r) return q.res; } return null; };
const bannerAt = (px, py) => { for (const b of banners) if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) return b.p; return null; };

function afterSel() { renderPanel(); renderRank(); updateTitle(); scheduleHash(); requestDraw(); }
function selectDistrict(d, { hex = null, fly = true } = {}) {
  st.selD = d; st.selV = null; st.selRes = null; st.selHex = hex;
  if (fly) { const sAbs = clamp(fitBox(d.box, 1.5), Math.max(fitS * 1.6, 2.2), 7); flyTo(d.ax, d.ay, sAbs); }
  afterSel();
}
function selectDivision(v, { fly = true } = {}) {
  st.selV = v; st.selD = null; st.selRes = null; st.selHex = null;
  if (fly) flyTo(v.ax, v.ay, Math.max(fitS * 1.1, fitBox(v.box, 1.3)));
  afterSel();
}
function selectResource(r, { fly = true } = {}) {
  st.selRes = r; st.selD = r.d; st.selV = null; st.selHex = null;
  if (!st.resCats.has(r.category)) { st.resCats.add(r.category); st.showRes = true; renderLayers(); }
  if (fly) flyTo(r.x, r.y, Math.max(s, 3.2));
  afterSel();
}
function clearSel() { if (!(st.selD || st.selV || st.selRes)) return false; st.selD = st.selV = st.selRes = st.selHex = null; afterSel(); return true; }
function updateTitle() { const n = st.selD ? st.selD.name : st.selV ? st.selV.name + ' division' : st.selRes ? st.selRes.name : ''; document.title = n ? `${n} — bdciv` : 'bdciv — Bangladesh as a strategy game'; }

/* ───────────────────────── inspector panel ───────────────────────── */
const BARS = [['pop', 'Settlement', 42], ['food', 'Food', 110], ['ind', 'Industry', 14], ['flood', 'Flood risk', 205]];
const bar = (label, v, hue, on) => `<div class="bar${on ? ' on' : ''}" style="--h:${hue}"><span>${label}</span><i><u style="width:${clamp(v, 0, 10) * 10}%"></u></i><b>${(+v).toFixed(1)}</b></div>`;
const stat = (v, l) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`;
const avgBars = av => BARS.map(([k, n, h]) => bar(n, av[k], h, st.lens === k)).join('');
const fClass = v => { const c = WD.hz.inundationClasses; return v >= 8.5 ? c[4] : v >= 6.25 ? c[3] : v >= 4 ? c[2] : v >= 2 ? c[1] : c[0]; };
const evDate = ev => new Date(ev.date + (ev.date.length === 7 ? '-15' : '')).toLocaleDateString('en', { month: 'short', year: 'numeric' });
function hazardSection(d) {
  const Z = WD.hz.zones, fc = fClass(d.avgBase), ids = d.zones.length ? d.zones : ['other'];
  let h = `<h3>Flood & hazard profile</h3><div class="chips">${ids.map(id => `<span class="chip static" style="border-color:hsl(${Z[id].hue} ${Z[id].s}% ${Z[id].l + 18}%)" title="${esc(Z[id].risks.join(', '))}"><i class="dot" style="background:hsl(${Z[id].hue} ${Z[id].s}% ${Z[id].l + 8}%)"></i>${esc(Z[id].name)}</span>`).join('')}</div>`;
  h += `<div class="sub" style="margin-top:6px">Typical flooding <b>${fc.id} · ${esc(fc.name)}</b> (${esc(fc.text)}). Modelled exposure ${d.avg.flood.toFixed(1)}/10 · risks: ${esc(Z[ids[0]].risks.join(', '))}</div>`;
  if (d.events.length) h += `<div class="evts">${[...d.events].sort((a, b) => b.ev.date.localeCompare(a.ev.date)).map(e => `<a class="evt ${e.level}" href="${esc(e.ev.source)}" target="_blank" rel="noopener" title="${esc(e.ev.summary)}"><b>${evDate(e.ev)}</b> ${esc(e.ev.name)} <em>${e.level === 'warning' ? 'alert' : e.level}</em></a>`).join('')}</div>`;
  else h += `<div class="sub" style="margin-top:4px">No 2024–26 flood events recorded in the dataset.</div>`;
  return h;
}
function fluxLine(h) {
  const x = h.fx, f = fClass(x.base), bit = (n, v) => v >= .15 ? `<span>${n} <b>+${v.toFixed(1)}</b></span>` : '';
  return `<div class="sub" style="margin-top:6px">Typical: ${f.id} · ${esc(f.name)} — ${esc(f.text)}</div><div class="terms"><span>land <b>${x.base.toFixed(1)}</b></span>${bit('river', x.river)}${bit('tributary', x.stream)}${bit('surge', x.surge)}${bit('flash', x.flash)}${bit('recent', x.recent)}</div>`;
}
const chip = (act, id, label, on) => `<button class="chip${on ? ' on' : ''}" data-act="${act}" data-id="${esc(id)}">${label}</button>`;

function renderPanel() {
  const el = $('#panel'); let h = '';
  const hasSel = st.selD || st.selV || st.selRes;
  el.classList.toggle('empty', !hasSel);
  if (st.selRes) h = panelResource(st.selRes);
  else if (st.selD) h = panelDistrict(st.selD, st.selHex);
  else if (st.selV) h = panelDivision(st.selV);
  else h = panelOverview();
  el.innerHTML = (hasSel ? `<button class="btn ic close" data-act="home" aria-label="Close inspector" title="Close (Esc)">${ICON.close}</button>` : '') + h;
  el.scrollTop = 0;
}
function panelOverview() {
  const rows = WD.divs.map(v => `<button class="row" data-act="div" data-id="${esc(v.name)}"><i class="sw" style="background:hsl(${v.hue} 50% 45%)"></i><span class="nm">${esc(v.name)}</span><i class="meter"><u style="width:${v.pop2022 / WD.totalPop * 300}%"></u></i><b>${fmtPop(v.pop2022)}</b></button>`).join('');
  return `<h2>Bangladesh</h2><div class="sub">${WD.divs.length} divisions · ${WD.dists.length} districts · the world’s largest delta</div>
  <div class="stats">${stat(fmtPop(WD.totalPop), 'People, 2022')}${stat(fmtNum(WD.totalArea), 'km²')}${stat(fmtNum(WD.totalPop / WD.totalArea), 'per km²')}</div>
  <h3>Divisions</h3><div class="list">${rows}</div>
  <p class="hint">Click a tile, district, city or resource to inspect it. Drag to pan; scroll or pinch to zoom. Press <kbd>?</kbd> for shortcuts.</p>
  <div class="note">${esc(DATA.meta.disclaimer)}</div>`;
}
function panelDivision(v) {
  const maxPop = Math.max(...v.districts.map(x => x.pop2022));
  const rows = [...v.districts].sort((a, b) => b.pop2022 - a.pop2022).map(d => `<button class="row" data-act="dist" data-id="${esc(d.name)}"><i class="sw" style="background:hsl(${v.hue} 50% ${34 + (d.idx % 3) * 6}%)"></i><span class="nm">${esc(d.name)}</span><i class="meter"><u style="width:${d.pop2022 / maxPop * 100}%"></u></i><b>${fmtPop(d.pop2022)}</b></button>`).join('');
  return `<button class="back" data-act="home">← Bangladesh</button><h2>${esc(v.name)} division</h2><div class="sub">Capital ${esc(v.capital)} · ${v.districts.length} districts</div>
  <div class="stats">${stat(fmtPop(v.pop2022), 'People, 2022')}${stat(fmtNum(v.areaKm2), 'km²')}${stat(fmtNum(v.density), 'per km²')}</div>
  <div class="rankline">${(v.pop2022 / WD.totalPop * 100).toFixed(1)}% of the national population</div>
  <h3>Tile averages</h3>${avgBars(v.avg)}<h3>Districts</h3><div class="list">${rows}</div>`;
}
function panelDistrict(d, hex) {
  const v = d.div, n = WD.dists.length;
  let h = `<button class="back" data-act="div" data-id="${esc(v.name)}">← ${esc(v.name)} division</button>
  <h2>${d.cityPlaces.some(p => p.capital) ? '<span class="star">★</span> ' : ''}${esc(d.name)}</h2>
  <div class="sub">${d.name === v.name ? 'Division capital · ' : ''}District · ${esc(v.name)} division</div>
  <div class="stats">${stat(fmtPop(d.pop2022), 'People, 2022')}${stat(fmtNum(d.areaKm2), 'km²')}${stat(fmtNum(d.density), 'per km²')}</div>
  <div class="rankline">#${d.rankPop} of ${n} by population · #${d.rankDens} by density</div>
  <h3>Tile averages</h3>${avgBars(d.avg)}${hazardSection(d)}`;
  for (const p of d.cityPlaces) h += `<h3>${esc(p.name)}${p.capital ? ' · national capital' : ''}</h3><div class="sub">Metro ≈ ${p.pop} M</div>${bar('Food', p.F, 110)}${bar('Industry', p.I, 14)}${bar('Trade', p.G, 42)}<p>${esc(p.note)}</p>`;
  if (d.res.length) h += `<h3>Resources</h3><div class="chips">${d.res.map(r => chip('res', r.id, `${r.icon} ${esc(r.name)}`, st.selRes === r)).join('')}</div>`;
  if (d.nbr.size) h += `<h3>Neighbours</h3><div class="chips">${[...d.nbr].sort((a, b) => a.name.localeCompare(b.name)).map(o => chip('dist', o.name, esc(o.name))).join('')}</div>`;
  if (hex) h += `<h3>Selected tile</h3><div class="sub">${esc(tName(hex))} · ${hex.la.toFixed(2)}°N ${hex.lo.toFixed(2)}°E</div>${avgBars(hex.v)}${fluxLine(hex)}`;
  return h;
}
function panelResource(r) {
  return `<button class="back" data-act="dist" data-id="${esc(r.d.name)}">← ${esc(r.d.name)} district</button><div class="big">${r.icon}</div><h2>${esc(r.name)}</h2>
  <div class="sub">${esc(r.kind)} · ${esc(r.category)}</div>
  <div class="stats">${stat(esc(r.d.name), 'District')}${stat(esc(r.d.div.name), 'Division')}${stat(r.lat.toFixed(2) + '°N', r.lon.toFixed(2) + '°E')}</div>`;
}

/* ───────────────────────── lens bar & legend ───────────────────────── */
function renderBar() {
  $('#bar').innerHTML = WD.lenses.map(l => {
    const sw = l.kind === 'scalar' ? `<i style="background:hsl(${l.hue} 55% 46%)"></i>` : l.kind === 'zones' ? '<i style="background:conic-gradient(#3a98a8,#4f56bf,#a5612e,#b09a2b,#4a7e5c)"></i>' : l.kind === 'political' ? '<i style="background:conic-gradient(#d4743c,#9a48c2,#3fa56a,#3aa7a0,#c9a92f,#c24b86,#7bb23a,#5a54d6)"></i>' : '<i style="background:linear-gradient(135deg,#6a9e3e,#9c8a4a,#3b6ea8)"></i>';
    return `<button data-lens="${l.id}" aria-pressed="${l.id === st.lens}">${sw}${esc(l.name)}<span class="k">${l.key}</span></button>`;
  }).join('');
}
function setLens(id) {
  if (!WD.lensBy[id]) return; st.lens = id;
  document.querySelectorAll('#bar button').forEach(b => b.setAttribute('aria-pressed', b.dataset.lens === id));
  const m = { pop: 'density', food: 'food', ind: 'ind', flood: 'flood' }[id]; if (m) st.rankMetric = m;
  renderLegend(); renderPanel(); renderRank(); scheduleHash(); requestDraw();
}
function renderLegend() {
  const l = WD.lensBy[st.lens], el = $('#legend'); let h = '';
  if (l.kind === 'scalar') h = `<h4>${esc(l.label)}</h4><div class="ramp" style="background:linear-gradient(90deg,hsl(${l.hue} 55% 14%),hsl(${l.hue} 55% 60%))"></div><div class="ends"><span>${esc(l.low)}</span><span>${esc(l.high)}</span></div>`;
  else if (l.kind === 'zones') h = `<h4>Delta Plan 2100 hazards</h4><div class="sws one">${WD.hz.zonePriority.map(id => { const z = WD.hz.zones[id]; return `<button><i style="background:hsl(${z.hue} ${z.s}% ${z.l}%)"></i>${esc(z.name)}</button>`; }).join('')}</div>`;
  else if (l.kind === 'political') h = `<h4>Divisions</h4><div class="sws">${WD.divs.map(v => `<button data-act="div" data-id="${esc(v.name)}"><i style="background:hsl(${v.hue} 46% 36%)"></i>${esc(v.name)}</button>`).join('')}</div>`;
  else h = `<h4>Terrain</h4><div class="sws">${Object.entries(WD.T).map(([k, t]) => `<button><i style="background:hsl(${t.hsl[0]},${t.hsl[1]}%,${t.hsl[2]}%)"></i>${esc(t.name)}</button>`).join('')}</div>`;
  el.innerHTML = h;
}

/* ───────────────────────── rankings drawer ───────────────────────── */
const METRICS = {
  pop2022: { name: 'Population (2022 census)', get: o => o.pop2022, fmt: fmtPop },
  density: { name: 'Density · people per km²', get: o => o.density, fmt: fmtNum },
  area: { name: 'Area · km²', get: o => o.areaKm2, fmt: fmtNum },
  food: { name: 'Food yield · tile average', get: o => o.avg.food, fmt: v => v.toFixed(1) },
  ind: { name: 'Industry · tile average', get: o => o.avg.ind, fmt: v => v.toFixed(1) },
  flood: { name: 'Flood risk · tile average', get: o => o.avg.flood, fmt: v => v.toFixed(1) }
};
function renderRank() {
  const el = $('#drawer'); if (!st.rankOpen) return;
  const m = METRICS[st.rankMetric || 'pop2022'], items = (st.rankMode === 'dist' ? WD.dists : WD.divs).map(o => ({ o, v: m.get(o) })).sort((a, b) => b.v - a.v), max = items[0].v;
  const keep = el.querySelector('.scroll') ? el.querySelector('.scroll').scrollTop : 0;
  el.innerHTML = `<header><h2>Rankings</h2><button class="btn ic" data-act="rank" aria-label="Close rankings">${ICON.close}</button></header>
  <div style="margin-top:10px;display:flex"><div class="seg" role="group" aria-label="Rank by">
    <button data-rm="dist" aria-pressed="${st.rankMode === 'dist'}">Districts</button><button data-rm="div" aria-pressed="${st.rankMode === 'div'}">Divisions</button></div></div>
  <select id="rmetric" aria-label="Metric">${Object.entries(METRICS).map(([k, x]) => `<option value="${k}"${k === (st.rankMetric || 'pop2022') ? ' selected' : ''}>${x.name}</option>`).join('')}</select>
  <div class="scroll"><div class="list">${items.map((it, i) => {
    const isSel = st.rankMode === 'dist' ? st.selD === it.o : st.selV === it.o, sub = st.rankMode === 'dist' ? it.o.div.name : '';
    return `<button class="row${isSel ? ' sel' : ''}" data-act="${st.rankMode === 'dist' ? 'dist' : 'div'}" data-id="${esc(it.o.name)}"><em>${i + 1}</em><span class="nm" title="${esc(sub)}">${esc(it.o.name)}</span><i class="meter"><u style="width:${it.v / max * 100}%"></u></i><b>${m.fmt(it.v)}</b></button>`;
  }).join('')}</div></div>`;
  el.querySelector('.scroll').scrollTop = keep;
  el.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { st.rankMode = b.dataset.rm; renderRank(); });
  el.querySelector('#rmetric').onchange = e => { st.rankMetric = e.target.value; renderRank(); };
}
function toggleRank(open = !st.rankOpen) {
  const c = camGet();                                   // keep the same map point centred in the (new) free area
  st.rankOpen = open; $('#drawer').hidden = !open; document.body.classList.toggle('drawer-open', open); $('#bRank').setAttribute('aria-pressed', open);
  if (!st.rankMetric) st.rankMetric = 'pop2022'; renderRank();
  flyTo(c.cx, c.cy, s, 350);
}

/* ───────────────────────── layers popover ───────────────────────── */
function renderLayers() {
  const el = $('#layers');
  el.innerHTML = `<h3>Map layers</h3>
  <label class="sw2"><input type="checkbox" id="lyRes" ${st.showRes ? 'checked' : ''}> Resources</label>
  <div class="chips" style="margin:2px 0 8px 25px">${WD.resCats.map(c => `<button class="chip${st.resCats.has(c) ? ' on' : ''}" data-rc="${c}">${c}</button>`).join('')}</div>
  <label class="sw2"><input type="checkbox" id="lyNames" ${st.showNames ? 'checked' : ''}> City banners &amp; names</label>
  <label class="sw2"><input type="checkbox" id="lyBord" ${st.showBorders ? 'checked' : ''}> District &amp; division borders</label>
  <h3 style="margin-top:12px">Performance</h3>
  <div class="seg" role="group" aria-label="Performance mode" style="margin-bottom:2px">${['auto', 'full', 'lite'].map(m => `<button data-perf="${m}" aria-pressed="${st.perf === m}">${m[0].toUpperCase() + m.slice(1)}</button>`).join('')}</div>
  <div class="sub" style="margin-top:4px">${ST.lite ? 'Lite is on: lower resolution, no glow, fewer details.' : 'Full detail. Auto switches to Lite on slow devices.'}</div>
  <div class="btns"><button id="bCopy">Copy link to this view</button><button id="bExport">Download tiles as JSON</button></div>`;
  $('#lyRes', el).onchange = e => { st.showRes = e.target.checked; requestDraw(); };
  $('#lyNames', el).onchange = e => { st.showNames = e.target.checked; requestDraw(); };
  $('#lyBord', el).onchange = e => { st.showBorders = e.target.checked; requestDraw(); };
  el.querySelectorAll('[data-rc]').forEach(b => b.onclick = () => { const c = b.dataset.rc; st.resCats.has(c) ? st.resCats.delete(c) : st.resCats.add(c); b.classList.toggle('on'); requestDraw(); });
  el.querySelectorAll('[data-perf]').forEach(b => b.onclick = () => setPerfPref(b.dataset.perf));
  $('#bCopy', el).onclick = copyLink; $('#bExport', el).onclick = exportTiles;
}
function toggleLayers(open) {
  const el = $('#layers'); open = open ?? el.hidden; el.hidden = !open; $('#bLayers').setAttribute('aria-expanded', open);
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 1800); }
function copyLink() {
  clearTimeout(hashT); syncHash();
  const url = location.href;
  (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => toast('Link copied'), () => { prompt('Copy this link', url); });
}
function exportTiles() {
  const rows = WD.land.map(h => ({ col: h.c, row: h.r, lon: +h.lo.toFixed(3), lat: +h.la.toFixed(3), terrain: h.t, district: h.d.name, division: h.d.div.name, population: +h.v.pop.toFixed(2), food: +h.v.food.toFixed(2), industry: +h.v.ind.toFixed(2), flood: +h.v.flood.toFixed(2) }));
  const blob = new Blob([JSON.stringify({ generated: new Date().toISOString().slice(0, 10), scale: '0–10 per tile', tileCount: rows.length, tiles: rows })], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'bdciv-tiles.json'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`Exported ${rows.length} tiles`);
}

/* ───────────────────────── help modal ───────────────────────── */
function renderHelp() {
  const keys = [['Drag · wheel · pinch', 'Pan and zoom'], ['Click', 'Inspect a tile, district, city or resource'], ['<kbd>/</kbd>', 'Search'], ['<kbd>1</kbd>–<kbd>7</kbd>', 'Switch lens'], ['<kbd>R</kbd>', 'Toggle resources'], ['<kbd>B</kbd>', 'Rankings'],
    ['<kbd>←↑↓→</kbd>', 'Pan'], ['<kbd>+</kbd> <kbd>−</kbd> <kbd>0</kbd>', 'Zoom in · out · reset'], ['<kbd>T</kbd>', 'Light / dark'], ['<kbd>Esc</kbd>', 'Clear selection']];
  $('#help').innerHTML = `<div class="card"><button class="btn ic close" data-act="helpclose" aria-label="Close help">${ICON.close}</button>
  <h2>★ bdciv</h2><div class="sub">Bangladesh drawn like a 4X strategy map.</div>
  <h3>Controls</h3><div class="keys">${keys.map(k => `<div>${k[0]}</div><div>${k[1]}</div>`).join('')}</div>
  <h3>Data</h3><ul>${DATA.meta.sources.map(x => `<li><b>${esc(x.what)}</b> — ${esc(x.who)}${x.note ? '. ' + esc(x.note) : ''}</li>`).join('')}</ul>
  <ul style="margin-top:10px"><li>Everything is loaded from <code>data/*.json</code>; edit those files to change the map. Share a view with the link button in Layers.</li></ul></div>`;
}
function toggleHelp(open = $('#help').hidden) { $('#help').hidden = !open; if (open) $('#help .close').focus(); else cv.focus(); }

/* ───────────────────────── search ───────────────────────── */
let sIdx = [], sRes = [], sCur = -1;
function buildSearch() {
  sIdx = [];
  for (const d of WD.dists) { const c = d.cityPlaces.find(p => p.name === d.name); sIdx.push({ k: norm(d.name), label: d.name, sub: `${c ? 'District & city' : 'District'} · ${d.div.name} division`, g: c && c.capital ? '★' : c ? '●' : '▣', go: () => selectDistrict(d) }); }
  for (const p of WD.places) if (p.isCity && !p.dist) sIdx.push({ k: norm(p.name), label: p.name, sub: `City · ${p.div.name} division`, g: '⚓', go: () => selectDistrict(p.h.d, { hex: p.h }) });
  for (const v of WD.divs) sIdx.push({ k: norm(v.name + ' division'), label: v.name + ' division', sub: `Division · ${v.districts.length} districts`, g: '◆', go: () => selectDivision(v) });
  for (const r of WD.res) sIdx.push({ k: norm(r.name + ' ' + r.kind), label: r.name, sub: `Resource · ${r.kind}`, g: r.icon, go: () => selectResource(r) });
}
function runSearch(q) {
  q = norm(q.trim()); const ul = $('#results');
  if (!q) { sRes = []; ul.hidden = true; $('#q').setAttribute('aria-expanded', 'false'); return; }
  sRes = sIdx.map(x => { const i = x.k.indexOf(q); return { x, sc: i === 0 ? 0 : x.k.includes(' ' + q) ? 1 : i > 0 ? 2 : 9 }; }).filter(r => r.sc < 9).sort((a, b) => a.sc - b.sc || a.x.label.localeCompare(b.x.label)).slice(0, 8).map(r => r.x);
  sCur = sRes.length ? 0 : -1;
  ul.innerHTML = sRes.length ? sRes.map((x, i) => {
    const L = x.label, j = norm(L).indexOf(q), lab = j >= 0 && norm(L).length === L.length ? `${esc(L.slice(0, j))}<mark>${esc(L.slice(j, j + q.length))}</mark>${esc(L.slice(j + q.length))}` : esc(L);
    return `<li role="option" id="sr${i}" data-i="${i}" aria-selected="${i === 0}"><span class="g">${x.g}</span><span class="t"><b>${lab}</b><small>${esc(x.sub)}</small></span></li>`;
  }).join('') : '<li class="none">No matches</li>';
  ul.hidden = false; $('#q').setAttribute('aria-expanded', 'true');
}
function pickSearch(i) { const x = sRes[i]; if (!x) return; $('#results').hidden = true; $('#q').value = ''; $('#q').blur(); $('#q').setAttribute('aria-expanded', 'false'); x.go(); }
function moveSearch(d) { if (!sRes.length) return; sCur = (sCur + d + sRes.length) % sRes.length; document.querySelectorAll('#results li').forEach((li, i) => li.setAttribute('aria-selected', i === sCur)); $('#q').setAttribute('aria-activedescendant', 'sr' + sCur); }

/* ───────────────────────── URL hash (shareable views) ───────────────────────── */
let hashT = 0, lastHash = '';
function serializeHash() {
  const c = camGet(), p = [`at=${c.cx.toFixed(1)},${c.cy.toFixed(1)},${c.z.toFixed(2)}`];
  if (st.lens !== 'terrain') p.push('lens=' + st.lens);
  if (st.selRes) p.push('r=' + st.selRes.id); else if (st.selD) p.push('d=' + encodeURIComponent(st.selD.name)); else if (st.selV) p.push('v=' + encodeURIComponent(st.selV.name));
  return '#' + p.join('&');
}
function syncHash() { lastHash = serializeHash(); try { history.replaceState(null, '', lastHash); } catch (e) { } }
function scheduleHash() { clearTimeout(hashT); hashT = setTimeout(syncHash, 300); }
function applyHash(animate) {
  const raw = location.hash.replace(/^#/, ''); if (!raw) return false;
  const q = new URLSearchParams(raw), lens = q.get('lens'); if (lens && WD.lensBy[lens]) { st.lens = lens; const m = { pop: 'density', food: 'food', ind: 'ind', flood: 'flood' }[lens]; if (m) st.rankMetric = m; }
  st.selD = st.selV = st.selRes = st.selHex = null;
  if (q.get('r') != null && WD.res[+q.get('r')]) { const r = WD.res[+q.get('r')]; st.selRes = r; st.selD = r.d; }
  else if (q.get('d') && WD.distBy.get(q.get('d'))) st.selD = WD.distBy.get(q.get('d'));
  else if (q.get('v') && WD.divBy.get(q.get('v'))) st.selV = WD.divBy.get(q.get('v'));
  let ok = false; const at = (q.get('at') || '').split(',').map(Number);
  if (at.length === 3 && at.every(Number.isFinite) && at[0] >= 0 && at[0] <= WD.MW && at[1] >= 0 && at[1] <= WD.MH && at[2] >= .5 && at[2] <= 20) { ok = true; flyTo(at[0], at[1], at[2] * fitS, animate ? 600 : 0); }
  else if (st.selD || st.selV) { const o = st.selD || st.selV; flyTo(o.ax, o.ay, st.selD ? clamp(fitBox(o.box, 1.5), Math.max(fitS * 1.6, 2.2), 7) : Math.max(fitS * 1.1, fitBox(o.box, 1.3)), animate ? 600 : 0); ok = true; }
  document.querySelectorAll('#bar button').forEach(b => b.setAttribute('aria-pressed', b.dataset.lens === st.lens));
  renderLegend(); renderPanel(); renderRank(); updateTitle(); requestDraw(); lastHash = location.hash;
  return ok;
}

/* ───────────────────────── pointer, wheel, keyboard ───────────────────────── */
const ptrs = new Map(); let drag = null, pinch = null, moved = 0;
function tipShow(x, y, html) { const t = $('#tip'); t.innerHTML = html; t.style.display = 'block'; t.style.left = Math.min(x + 14, W - 270) + 'px'; t.style.top = Math.min(y + 16, H - 60) + 'px'; }
const tipHide = () => { $('#tip').style.display = 'none'; };
function hoverInfo(h) {
  if (h.sea) return `<b>Bay of Bengal</b>`;
  const ln = WD.lensBy[st.lens];
  const v = ln.kind === 'scalar' ? ` · ${esc(ln.label)} ${h.v[st.lens].toFixed(1)}/10` : ln.kind === 'zones' ? ` · ${esc(WD.hz.zones[h.d.zone].name)}` : '';
  return `<b>${esc(h.d.name)}</b><span>${esc(h.d.div.name)} · ${esc(tName(h))}${v}</span>`;
}
function setupPointer() {
  cv.addEventListener('pointerdown', e => {
    cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); cancelAnim(); toggleLayers(false);
    if (ptrs.size === 1) { drag = { x: e.clientX, y: e.clientY, ox, oy }; moved = 0; }
    else if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, ox, oy }; drag = null; moved = 99; tipHide(); }
  });
  cv.addEventListener('pointermove', e => {
    if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && ptrs.size >= 2) {
      const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const n = clamp(pinch.s * d / pinch.d, fitS * .7, fitS * 12); ox = mx - (pinch.cx - pinch.ox) * n / pinch.s; oy = my - (pinch.cy - pinch.oy) * n / pinch.s; s = n; clampCam(); requestDraw(); scheduleHash(); return;
    }
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; moved = Math.max(moved, Math.abs(dx) + Math.abs(dy));
      if (moved > 4) { ox = drag.ox + dx; oy = drag.oy + dy; clampCam(); tipHide(); requestDraw(); scheduleHash(); } return;
    }
    if (e.pointerType === 'touch') return;
    const r = resAt(e.clientX, e.clientY), h = r ? null : pickHex(e.clientX, e.clientY), b = r ? null : bannerAt(e.clientX, e.clientY);
    if (h !== st.hovHex || r !== st.hovRes) { st.hovHex = h; st.hovRes = r; requestDraw(); }
    cv.style.cursor = r || b ? 'pointer' : '';
    if (r) tipShow(e.clientX, e.clientY, `<b>${r.icon} ${esc(r.name)}</b><span>${esc(r.kind)} · ${esc(r.d.name)}</span>`);
    else if (b) tipShow(e.clientX, e.clientY, `<b>${esc(b.p.name)}</b><span>≈ ${b.p.pop} M metro · food ${b.p.F} · industry ${b.p.I} · trade ${b.p.G}</span>`);
    else if (h) tipShow(e.clientX, e.clientY, hoverInfo(h)); else tipHide();
  });
  const up = e => {
    const wasPinch = !!pinch; ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch = null;
    if (ptrs.size === 1) { const [p] = [...ptrs.values()]; drag = { x: p.x, y: p.y, ox, oy }; moved = 99; return; }
    if (ptrs.size === 0) {
      const click = drag && moved < 5 && !wasPinch && e.type === 'pointerup'; drag = null;
      if (click) handleClick(e.clientX, e.clientY);
    }
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('pointerleave', () => { tipHide(); if (st.hovHex || st.hovRes) { st.hovHex = st.hovRes = null; requestDraw(); } });
  cv.addEventListener('dblclick', e => { cancelAnim(); const k = 1.9; zoomAt(k, e.clientX, e.clientY); });
  cv.addEventListener('wheel', e => { e.preventDefault(); cancelAnim(); const dy = e.deltaY * (e.deltaMode === 1 ? 16 : 1); zoomAt(Math.exp(-dy * (e.ctrlKey ? .01 : .0016)), e.clientX, e.clientY); }, { passive: false });
}
function handleClick(x, y) {
  const r = resAt(x, y); if (r) return selectResource(r, { fly: false });
  const b = bannerAt(x, y); if (b) return selectDistrict(b.p.dist || b.p.h.d, { hex: b.p.h, fly: false });
  const h = pickHex(x, y); if (!h || h.sea) { clearSel(); return; }
  selectDistrict(h.d, { hex: h, fly: false });
}
function setupKeys() {
  addEventListener('keydown', e => {
    const inField = e.target.matches && e.target.matches('input,select,textarea');
    if (e.key === 'Escape') {
      if (!$('#help').hidden) return toggleHelp(false);
      if (inField && e.target.id === 'q') { e.target.value = ''; runSearch(''); e.target.blur(); return; }
      if (!$('#layers').hidden) return toggleLayers(false);
      if (clearSel()) return; if (st.rankOpen) toggleRank(false); return;
    }
    if (inField || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key; const lens = WD.lenses.find(l => l.key === k);
    if (lens) return setLens(lens.id);
    const pan = (dx, dy) => { cancelAnim(); ox += dx; oy += dy; clampCam(); requestDraw(); scheduleHash(); };
    switch (k) {
      case '/': e.preventDefault(); $('#q').focus(); break;
      case '?': toggleHelp(); break;
      case 'r': case 'R': st.showRes = !st.showRes; renderLayers(); requestDraw(); break;
      case 'b': case 'B': toggleRank(); break;
      case 't': case 'T': setTheme(st.theme === 'dark' ? 'light' : 'dark'); break;
      case '+': case '=': zoomCenter(1.5); break;
      case '-': case '_': zoomCenter(1 / 1.5); break;
      case '0': fitView(450); break;
      case 'ArrowLeft': e.preventDefault(); pan(70, 0); break;
      case 'ArrowRight': e.preventDefault(); pan(-70, 0); break;
      case 'ArrowUp': e.preventDefault(); pan(0, 70); break;
      case 'ArrowDown': e.preventDefault(); pan(0, -70); break;
    }
  });
}

/* ───────────────────────── theme & layout ───────────────────────── */
/* ───────────────────────── performance mode ───────────────────────── */
function detectLite() {
  const mem = navigator.deviceMemory, cores = navigator.hardwareConcurrency;
  return !!((mem && mem <= 4) || (cores && cores <= 4) || matchMedia('(prefers-reduced-data: reduce)').matches);
}
function applyPerf(mode, auto) {
  const lite = mode === 'lite'; if (ST.lite === lite) return;
  ST.lite = lite; document.body.classList.toggle('lite', lite);
  if (auto) toast('Lite mode on for smoother performance (change it in Layers)');
  if (WD) { setTimeout(size, 0); }
}
function setPerfPref(p) {
  st.perf = p; try { localStorage.setItem('bdciv.perf', p); } catch (e) { }
  renderBase.warned = p !== 'auto'; applyPerf(p === 'auto' ? (detectLite() ? 'lite' : 'full') : p);
  renderLayers(); base.ok = false; requestDraw();
}
function setTheme(t) {
  st.theme = t; document.documentElement.dataset.theme = t; try { localStorage.setItem('bdciv.theme', t); } catch (e) { }
  const m = $('meta[name=theme-color]'); if (m) m.content = t === 'light' ? '#dce7ef' : '#131e2a';
  $('#bTheme').innerHTML = t === 'dark' ? ICON.sun : ICON.moon; readColors(); requestDraw();
}
function size() {
  const prev = WD && W ? camGet() : null;
  W = innerWidth; H = innerHeight; dpr = Math.min(devicePixelRatio || 1, ST.lite ? 1.25 : 2); base.ok = false;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const oldFit = fitS; computeFit();
  if (prev && Math.abs(oldFit - fitS) > 1e-6) camSet(prev.cx, prev.cy, prev.z * fitS);
  if (WD) { miniOn = getComputedStyle(mini).display !== 'none'; buildMini(); }
  requestDraw();
}

/* ───────────────────────── boot ───────────────────────── */
function wireUI() {
  $('#searchic').innerHTML = ICON.search; $('#zo').innerHTML = ICON.minus; $('#zi').innerHTML = ICON.plus; $('#zr').innerHTML = ICON.home;
  $('#bRank').innerHTML = ICON.rank; $('#bLayers').innerHTML = ICON.layers; $('#bHelp').innerHTML = ICON.help;
  $('#tagline').textContent = DATA.meta.tagline; $('#bTheme').innerHTML = st.theme === 'dark' ? ICON.sun : ICON.moon;
  $('#zi').onclick = () => zoomCenter(1.5); $('#zo').onclick = () => zoomCenter(1 / 1.5); $('#zr').onclick = () => fitView(450);
  $('#bRank').onclick = () => toggleRank(); $('#bHelp').onclick = () => toggleHelp(true); $('#bTheme').onclick = () => setTheme(st.theme === 'dark' ? 'light' : 'dark');
  $('#bLayers').onclick = e => { e.stopPropagation(); toggleLayers(); };
  document.addEventListener('click', e => { if (!e.target.closest('#layers,#bLayers')) toggleLayers(false); if (!e.target.closest('#searchwrap')) { $('#results').hidden = true; } });
  $('#help').addEventListener('click', e => { if (e.target.id === 'help' || e.target.closest('[data-act=helpclose]')) toggleHelp(false); });
  $('#bar').addEventListener('click', e => { const b = e.target.closest('[data-lens]'); if (b) setLens(b.dataset.lens); });
  const act = e => {
    const b = e.target.closest('[data-act]'); if (!b) return; const id = b.dataset.id;
    switch (b.dataset.act) {
      case 'div': selectDivision(WD.divBy.get(id)); break;
      case 'dist': selectDistrict(WD.distBy.get(id)); break;
      case 'res': selectResource(WD.res[+id]); break;
      case 'rank': toggleRank(false); break;
    }
  };
  $('#panel').addEventListener('click', e => {
    const b = e.target.closest('[data-act="home"]');
    if (b && b.classList.contains('close')) { clearSel(); return; }
    if (b) { clearSel(); fitView(500); return; }
    act(e);
  });
  $('#drawer').addEventListener('click', act); $('#legend').addEventListener('click', act);
  const q = $('#q');
  q.addEventListener('input', () => runSearch(q.value)); q.addEventListener('focus', () => q.value && runSearch(q.value));
  q.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); moveSearch(1); } else if (e.key === 'ArrowUp') { e.preventDefault(); moveSearch(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); pickSearch(Math.max(sCur, 0)); }
  });
  $('#results').addEventListener('mousedown', e => { const li = e.target.closest('li[data-i]'); if (li) { e.preventDefault(); pickSearch(+li.dataset.i); } });
  mini.addEventListener('pointerdown', e => { mini.setPointerCapture(e.pointerId); mini._d = true; miniMove(e); });
  mini.addEventListener('pointermove', e => { if (mini._d) miniMove(e); });
  mini.addEventListener('pointerup', () => { mini._d = false; });
  setupPointer(); setupKeys();
  addEventListener('resize', size);
  addEventListener('hashchange', () => { if (location.hash !== lastHash) applyHash(true); });
}

async function boot() {
  const boot = $('#boot');
  try { DATA = await loadData(); }
  catch (err) {
    boot.innerHTML = `<p><b>Couldn’t load the map data.</b><br>${esc(err.message || err)}</p>
      <p>Browsers block <code>fetch()</code> of local files, so open this folder through a tiny web server:</p>
      <pre>python3 serve.py</pre><p>…or just open <b>bdciv-standalone.html</b>, which has the data built in.</p>`;
    return;
  }
  try {
    WD = buildWorld(DATA);
    WD.resCats.forEach(c => st.resCats.add(c));
    { let p = 'auto'; try { p = localStorage.getItem('bdciv.perf') || 'auto'; } catch (e) { } st.perf = p;
      ST.lite = p === 'lite' || (p === 'auto' && detectLite()); document.body.classList.toggle('lite', ST.lite); renderBase.warned = p !== 'auto'; }
    readColors(); renderHelp(); wireUI(); renderBar(); renderLegend(); renderLayers(); buildSearch();
    size(); fitView(0);
    if (!applyHash(false)) renderPanel();
    renderRank(); requestDraw(); syncHash();
    boot.classList.add('gone'); setTimeout(() => boot.remove(), 500);
    window.bdciv = { world: WD, state: st, flyTo, selectDistrict, selectDivision, setLens, draw: () => draw(), base, ST };   // handy for the console
  } catch (err) {
    console.error(err); boot.innerHTML = `<p><b>Something went wrong building the map.</b><br>${esc(err.message || err)}</p>`;
  }
}
boot();
})();
