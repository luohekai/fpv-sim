# FCU 1:1 Campus 3D Model — Attribution & Build Notes

This directory contains `fcu_campus.glb`, a 1:1 scale architectural model of
**逢甲大學 (Feng Chia University, Taichung, Taiwan)** generated procedurally in
Blender 4.0 from [`src/world/fcuCampusData.js`](../../src/world/fcuCampusData.js).

## Geographic Origin & Datum

| Property | Value |
| --- | --- |
| Origin landmark | 噴水池廣場 (Fountain Plaza) `(0, 0, 0)` |
| Reference latitude | `24.17945° N` |
| Reference longitude | `120.64965° E` |
| Geodetic datum | `WGS84 / TWD97` |
| Scale | `1.0 m` per scene unit (`1:1`) |

## Coordinate Mapping

| System | Axes | Transform from Three.js |
| --- | --- | --- |
| Three.js / glTF 2.0 (`export_yup=True`) | `+X` East, `+Y` Up, `+Z` South, `-Z` North | `(x, y, z)` |
| Blender authoring space (Z-up) | `+X` East, `+Y` North, `+Z` Up | `(x_bl = x, y_bl = -z, z_bl = y)` |

The Blender glTF exporter maps `(x_bl, y_bl, z_bl) -> (x_bl, z_bl, -y_bl)`, returning
exact `(x, y, z)` coordinates aligned with the analytical collision shapes in
`src/world/fcuCampusData.js`.

## Data Sources & Licenses

- **OpenStreetMap** — campus road alignments, building placement proportions, and
  surrounding Taichung urban grid references. Licensed under **ODbL 1.0**:
  https://www.openstreetmap.org/copyright
- **NLSC Taiwan Open Data (內政部國土測繪中心開放資料參考座標)** — Taiwan
  reference coordinate datum alignment (`TWD97` / `WGS84`). Licensed under
  **Open Government Data License, version 1.0 (OGDL-Taiwan-1.0)**:
  https://data.gov.tw/license
- **Feng Chia University Public Campus Plan (逢甲大學公開校園平面圖)** — public
  bilingual building names, campus landmarks, and architectural massing references
  (including 共善樓 / Virtuosi Hall, 人言大樓, 忠勤樓, 科學與航太館, 圖書館, 綜合運動場,
  體育館, and 榕榕大道).

## Policy on Google Maps 3D Tiles

Google Maps Photorealistic 3D Tiles and Street View imagery are **intentionally NOT
used, scraped, cached, or converted** into this repository. Google Maps Platform
Terms of Service §3.2.3 prohibits scraping, bulk downloading, or creating derivative
3D models/assets from Map Content. All geometry in `fcu_campus.glb` is authored
cleanly from scratch via `scripts/blender_build_fcu.py` using open reference data.

## Hierarchy & Budgets (`fcu_campus.glb`)

All six semantic layers are parented under `FCU_Campus_Root`:

| Node | Primitives (Materials) | Vertices | Triangles | Purpose |
| --- | ---: | ---: | ---: | --- |
| `FCU_Terrain_Roads_Plazas` | 7 | 7,454 | 3,770 | Ground basin, campus lawn, sidewalks, roads, 凱旋路 median, 噴水池廣場, ponds & bridges, 中央公園 berms |
| `FCU_Landmarks_Primary` | 12 | 14,376 | 7,196 | 共善樓, 人言大樓, 忠勤樓, 科學與航太館, 圖書館, 丘逢甲紀念館, 商學大樓, 學思樓 |
| `FCU_Buildings_Academic` | 7 | 8,350 | 4,174 | Remaining 16 campus buildings (incl. hollow 工學館 quad & terracotta 第一招待所) |
| `FCU_Sports_Structures` | 7 | 3,058 | 1,564 | Vaulted 體育館, fly-under 司令台看台, 4×24 m floodlights, 50 m pool curb, 4 campus gates |
| `FCU_Detail_Tier1` | 5 | 6,348 | 3,240 | Rooftop HVAC, solar PV arrays, crosswalk stripes, soccer goals, hoops, 學思園 pavilion (hidden on `low`) |
| `FCU_Context_Tier2` | 5 | 11,668 | 5,914 | 文華路 騎樓 night-market arcades/awnings & Xitun surrounding city blocks (hidden on `low`) |
| **Total** | **43** | **51,254** | **25,858** | **`1,418,184` bytes (`1.352 MB`)**, zero embedded bitmaps |

## Rebuilding

Requires Blender 4.0+ (with `python3-numpy` available to Blender's Python runtime
on Ubuntu 24.04) and Node.js (to serialize `src/world/fcuCampusData.js`):

```bash
blender --background --python scripts/blender_build_fcu.py --python-exit-code 1
```
