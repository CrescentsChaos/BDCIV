#!/usr/bin/env python3
"""Turn the river map image (tools/source_river_map.png) into hex river tiles -> data/rivers.json.

1. Georeference: affine (px -> lon/lat) fitted so the image's cyan border/coast matches the app's coastline
   (chamfer-distance fit; see GEOREF below — re-run register() if you swap the image).
2. Classify pixels: blue = major channels (Jamuna / Padma / Meghna), black = tributaries, lilac = upper Teesta-type line.
3. Drop text, compass, scale bar, legend, inset.
4. Every pixel votes for the hex that contains it; hexes with enough votes become river tiles.

    python3 tools/rivers_from_image.py
"""
import json, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

here = os.path.dirname(os.path.abspath(__file__)); root = os.path.dirname(here)
IMG = os.path.join(here, 'source_river_map.png')
# x = TX + SX*(lon-88.0) ; y = TY + SY*(26.63-lat)      (fitted, mean border error ≈ 2.8 px ≈ 3 km)
GEOREF = dict(SX=97.52910664, SY=99.71621133, TX=22.95441123, TY=31.83012369, lon0=88.0, lat0=26.63)
MAJOR_MIN_PX = int(os.environ.get('MAJOR_MIN_PX', 6)); MINOR_MIN_PX = int(os.environ.get('MINOR_MIN_PX', 5))

a = np.array(Image.open(IMG).convert('RGB')).astype(int); r, g, b = a[..., 0], a[..., 1], a[..., 2]; H, W = r.shape
blue = (b > 190) & (r < 140) & (g < 150) & (b - g > 60)
black = (r < 125) & (g < 125) & (b < 125) & (abs(r - b) < 28) & (abs(r - g) < 28)
lilac = (b > 200) & (r > 120) & (r < 200) & (g > 120) & (g < 200) & (b - r > 40) & (abs(r - g) < 25)
navy = (r < 100) & (g < 100) & (b < 150) & (b - r >= 14) & (b - g >= 10)        # dark-navy main channel (Surma–Kushiyara → Meghna)
blue = blue | navy
black &= ~navy
# anti-aliased halo around the big blue channels must not become "tributaries"
halo = ndi.binary_dilation(blue, iterations=3)
lilac &= ~halo
body = np.zeros((H, W), bool); body[14:548, 14:472] = True; body[:150, 330:] = False
junk = [(105, 180, 168, 197), (135, 308, 188, 324), (270, 330, 332, 347), (400, 438, 445, 455),   # Jamuna, Padma, Meghna, Halda labels
        (40, 500, 80, 548), (205, 500, 315, 520),                                               # compass, "Bay of Bengal"
        (160, 172, 192, 190), (155, 300, 182, 316), (252, 332, 290, 352), (400, 440, 430, 456)]  # sampling-location markers
for x0, y0, x1, y1 in junk: body[y0:y1, x0:x1] = False
blue &= body; black &= body; lilac &= body & ~blue
black &= ~ndi.binary_dilation(blue, iterations=1)      # border pixels of blue channels
# remove tiny specks (text remnants, JPEG noise)
def clean(m, n):
    lab, k = ndi.label(m, structure=np.ones((3, 3))); sizes = ndi.sum(m, lab, range(1, k + 1))
    keep = np.isin(lab, [i + 1 for i, s in enumerate(sizes) if s >= n]); return m & keep
black = clean(black, 12); lilac = clean(lilac, 12); blue = clean(blue, 6)

meta = json.load(open(os.path.join(root, 'data', 'meta.json'))); pj = meta['projection']; R = meta['hex']['radius']; HW = np.sqrt(3) * R
def px_to_map(x, y):
    lon = GEOREF['lon0'] + (x - GEOREF['TX']) / GEOREF['SX']; lat = GEOREF['lat0'] - (y - GEOREF['TY']) / GEOREF['SY']
    return (lon - pj['originLon']) * pj['unitsPerDegree'] * pj['lonScale'], (pj['originLat'] - lat) * pj['unitsPerDegree']
def to_hex(mask):
    ys, xs = np.nonzero(mask); mx, my = px_to_map(xs + .5, ys + .5)
    r0 = np.round(my / (1.5 * R)).astype(int); best = np.full(len(mx), 1e9); bc = np.zeros(len(mx), int); br = np.zeros(len(mx), int)
    for dr in (-1, 0, 1):
        rr = r0 + dr; c0 = np.round((mx - (rr & 1) * HW / 2) / HW).astype(int)
        for dc in (-1, 0, 1):
            cc = c0 + dc; d = np.hypot(cc * HW + (rr & 1) * HW / 2 - mx, rr * 1.5 * R - my); m = d < best
            best = np.where(m, d, best); bc = np.where(m, cc, bc); br = np.where(m, rr, br)
    keys, cnt = np.unique(br * 1000 + bc, return_counts=True); return dict(zip(keys.tolist(), cnt.tolist()))
vb, vk = to_hex(blue), to_hex(black | lilac)
tiles = {}
for k, n in vk.items():
    if n >= MINOR_MIN_PX: tiles[k] = 'minor'
for k, n in vb.items():
    if n >= MAJOR_MIN_PX: tiles[k] = 'major'
# --- bridge 1-hex gaps in the major channel so the Jamuna/Padma/Meghna chain is connected -----------------
def nbrs(k):
    r, c = k // 1000, k % 1000; e = r & 1
    return [(rr * 1000 + cc) for cc, rr in [(c + 1, r), (c + e, r + 1), (c + e - 1, r + 1), (c - 1, r), (c + e - 1, r - 1), (c + e, r - 1)]]
def components(keys):
    keys = set(keys); comp = {}; n = 0
    for k in keys:
        if k in comp: continue
        n += 1; stack = [k]; comp[k] = n
        while stack:
            for q in nbrs(stack.pop()):
                if q in keys and q not in comp: comp[q] = n; stack.append(q)
    return comp, n
for _ in range(3):
    majors = [k for k, v in tiles.items() if v == 'major']; comp, n0 = components(majors); added = []
    cand = {q for k in majors for q in nbrs(k) if tiles.get(q) != 'major'}
    for q in cand:
        cs = {comp[m] for m in nbrs(q) if m in comp}
        if len(cs) >= 2: added.append(q)
    for q in added: tiles[q] = 'major'
    if not added: break
majors = [k for k, v in tiles.items() if v == 'major']; _, n1 = components(majors)
print('major components after bridging:', n1)
out = [[k // 1000, k % 1000, 1 if v == 'major' else 0] for k, v in sorted(tiles.items())]
json.dump({"source": "tools/source_river_map.png (Bangladesh river network map; traced by colour)",
           "note": "tiles are [row, col, major]; major=1 for the wide blue channels (Jamuna, Padma, Meghna, estuary), 0 for tributaries. Valid only for hex radius meta.hex.radius; tiles falling on sea are ignored at load.",
           "hexRadius": R, "georef": GEOREF,
           "labels": [{"name": "Jamuna", "lon": 89.72, "lat": 24.9}, {"name": "Padma", "lon": 90.05, "lat": 23.62},
                      {"name": "Upper Meghna", "lon": 90.95, "lat": 24.25}, {"name": "Lower Meghna", "lon": 90.72, "lat": 22.95}],
           "tiles": out}, open(os.environ.get('OUT') or os.path.join(root, 'data', 'rivers.json'), 'w'), separators=(',', ':'))
print('tiles', len(out), 'major', sum(t[2] for t in out), 'minor', sum(1 - t[2] for t in out))
