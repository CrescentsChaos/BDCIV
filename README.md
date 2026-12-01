# bdciv — Bangladesh as a strategy game (v2)

Hex terrain, 64 districts, city yields, lenses and resources, drawn like a 4X map.

## Run it
- **Double-click `bdciv-standalone.html`** — everything is built in.
- or `python3 serve.py` — serves this folder and opens it (needed because browsers block `fetch()` on `file://`).
- After editing anything in `data/`, run `python3 build_standalone.py` to refresh the single-file build.

## Data (`data/*.json`)
| file | contents |
|---|---|
| `meta.json` | projection, hex size, tuning knobs, sources, disclaimer |
| `terrain.json` | terrain types (colour, food/flood/population base) + ordered lon/lat classification rules |
| `landmask.json` | 450×630 run-length-encoded mask (0 outside · 1 land · 2 river · 3 sea) |
| `coastline.json` | hand-drawn coast and island rings (map units, even-odd) |
| `divisions.json` | 8 divisions, capital, display hue |
| `districts.json` | 64 districts: seat lon/lat, area km², 2022 census population |
| `cities.json` | named cities: metro population, food / industry / trade, notes |
| `resources.json` | resource sites with category |
| `lenses.json` | the lens bar (terrain, divisions, population, food, industry, flood) |
| `rivers.json` | the original unused hand-sketched river lines (`enabled: false`) |

The "Download tiles as JSON" button (Layers menu) exports the computed hex grid with all per-tile scores.

## Share a view
The URL hash stores the camera and selection: `#at=<x>,<y>,<zoom>&lens=food&d=Dhaka` (`v=` division, `r=` resource).
Coordinates are map units (0–450 × 0–630); out-of-range values fall back to the default view.

## Keys
`/` search · `1`–`6` lenses · `R` resources · `B` rankings · `T` theme · arrows pan · `+ − 0` zoom · `Esc` clear · `?` help
