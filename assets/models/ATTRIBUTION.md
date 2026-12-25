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

## Hierarchy, AO & Compression (`fcu_campus.glb` / `fcu_campus.glb.gz`)

All six semantic layers are parented under `FCU_Campus_Root` (uniform scale
`[952.0, 952.0, 952.0]` for `KHR_mesh_quantization`):

| Node | Primitives (Materials) | Vertices | Triangles | Purpose |
| --- | ---: | ---: | ---: | --- |
| `FCU_Terrain_Roads_Plazas` | 7 | 3,752 | 2,050 | Ground basin, campus lawn, sidewalks, roads, 凱旋路 median, 噴水池廣場 + 6 stone/wood benches, ponds & bridges, 中央公園 berms |
| `FCU_Landmarks_Primary` | 12 | 11,543 | 5,968 | 共善樓 (breezeway mullions/doors/benches/soffit drip trim), 人言大樓, 忠勤樓, 科學與航太館, 圖書館, 丘逢甲紀念館, 商學大樓, 學思樓 (vestibules, steps, sunshades, parapet caps) |
| `FCU_Buildings_Academic` | 8 | 6,052 | 3,214 | Remaining 16 campus buildings (south sun-breakers, parapet caps, hollow 工學館 quad, overhanging-eave 第一招待所 with porch & door) |
| `FCU_Sports_Structures` | 7 | 2,802 | 1,444 | Vaulted 體育館, fly-under 司令台看台, 4×24 m floodlights, 50 m pool curb, 4 campus gates |
| `FCU_Detail_Tier1` | 5 | 3,246 | 1,650 | Rooftop HVAC, tilted solar PV panels, crosswalk stripes, soccer goals, hoops, 學思園 pavilion (hidden on `low`) |
| `FCU_Context_Tier2` | 5 | 3,772 | 1,984 | 文華路 騎樓 night-market arcades/awnings & Xitun surrounding city blocks with near-campus parapets (hidden on `low`) |
| **Total** | **44** | **31,167** | **16,310** | **`626,520` bytes (`611.8 KB`)** raw / **`93,126` bytes (`90.9 KB`)** `gzip -9`, zero embedded bitmaps |

### Optimization & Encoding Metrics

- **Analytical Per-Vertex AO (`COLOR_0`)**: Linear-space `VEC4` `UNSIGNED_BYTE` normalized
  multipliers (`min 0.714`, `max 1.000`, `mean 0.900`, alpha `255`) baked directly in Blender
  (ground contact AO, under-eave/soffit/arcade/breezeway cavity AO, vertical facade height lift,
  and terrain footprint/pond-rim contact AO).
- **`KHR_mesh_quantization`**: `POSITION` quantized to `SHORT` `VEC3` (`byteStride: 8`,
  `normalized: true`, global uniform scale `S = 952.0`, step `0.02905 m`, max rounding error
  `0.01453 m`); `NORMAL` re-normalized & quantized to `BYTE` `VEC3` (`byteStride: 4`,
  `normalized: true`); vertex-deduplicated per primitive with `UNSIGNED_SHORT` indices.
- **4 Shared Contiguous `bufferViews`**: All `POSITION`, `NORMAL`, `COLOR_0`, and `INDICES`
  packed contiguously across primitives to shrink JSON metadata (`4` bufferViews instead of `176`)
  and maximize cross-primitive `gzip -9` LZ77 compression (`243 KB -> 93 KB`).
- **Clearance Verification**: Vectorized SAT triangle-vs-AABB check confirms `0` triangles
  intrude the 共善樓 breezeway clearance volume (`x=122..258, y=0.2..8.15, z=45.6..62.4`);
  post-quantization bounds match within `0.008 m` (共善樓) and `0.014 m` (人言大樓).
- **Flat Ground Elevation Alignment**: Overlapping terrain/road/sidewalk/crosswalk layers are
  snapped to distinct multiples of `S / 32767` (`~0.02905 m`) so zero Z-fighting occurs after quantization.

## Rebuilding

Requires Blender 4.0+ (with `numpy` in Blender's Python runtime on Ubuntu 24.04) and Node.js
(to serialize `src/world/fcuCampusData.js`). The script exports raw GLB with vertex colors,
runs numpy quantization/deduplication/SAT verification, and writes both `fcu_campus.glb` and
`fcu_campus.glb.gz`:

```bash
blender --background --python scripts/blender_build_fcu.py --python-exit-code 1
```
