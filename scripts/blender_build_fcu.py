"""
Procedural 1:1 Blender 4.0 campus builder for 逢甲大學 (Feng Chia University).

Reads authoritative coordinates, building footprints, roads, gates, track,
grandstand, pool, fountain, ponds, gardens, and city blocks directly from
src/world/fcuCampusData.js via Node.js so visuals match analytical collision.

Coordinate mapping:
  Three.js / glTF (Y-up):  +X East, +Y Up, +Z South, -Z North
  Blender (Z-up):          +X East, +Y North, +Z Up
  Transform:               (x_bl, y_bl, z_bl) = (x_three, -z_three, y_three)
  glTF export (export_yup=True) maps back identically to (x_three, y_three, z_three).

Run:
  blender --background --python scripts/blender_build_fcu.py
"""

import gzip
import json
import math
import os
import random
import struct
import subprocess
import sys

import bpy
import bmesh
import numpy as np
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
OUT_DIR = os.path.join(REPO_ROOT, "assets", "models")
OUT_GLB = os.path.join(OUT_DIR, "fcu_campus.glb")
OUT_GLB_GZ = os.path.join(OUT_DIR, "fcu_campus.glb.gz")

# ---------------------------------------------------------------------------
# 1. Load live campus layout JSON from src/world/fcuCampusData.js
# ---------------------------------------------------------------------------
def load_campus_data():
    js = r"""
import {
  FCU_BOUNDS,
  FCU_GEO_ORIGIN,
  FCU_BUILDINGS,
  FCU_TRACK,
  FCU_GRANDSTAND,
  FCU_FLOODLIGHTS,
  FCU_COURTS,
  FCU_POOL,
  FCU_FOUNTAIN,
  FCU_PONDS,
  FCU_GARDENS,
  FCU_GATES,
  FCU_ROADS,
  FCU_CITY_BLOCKS,
  FCU_TREES,
  getFcuBuildingParts,
} from './src/world/fcuCampusData.js';

const buildings = FCU_BUILDINGS.map((b) => ({
  ...b,
  computedParts: getFcuBuildingParts(b),
}));

console.log(JSON.stringify({
  bounds: FCU_BOUNDS,
  geoOrigin: FCU_GEO_ORIGIN,
  buildings,
  track: FCU_TRACK,
  grandstand: FCU_GRANDSTAND,
  floodlights: FCU_FLOODLIGHTS,
  courts: FCU_COURTS,
  pool: FCU_POOL,
  fountain: FCU_FOUNTAIN,
  ponds: FCU_PONDS,
  gardens: FCU_GARDENS,
  gates: FCU_GATES,
  roads: FCU_ROADS,
  cityBlocks: FCU_CITY_BLOCKS,
  banyanTrees: FCU_TREES.filter((t) => t.kind === 'banyan'),
}));
"""
    raw = subprocess.check_output(
        ["node", "--input-type=module", "-e", js],
        cwd=REPO_ROOT,
        text=True,
    )
    return json.loads(raw)


# ---------------------------------------------------------------------------
# 2. Material palette (shared across semantic layers; kept compact <= 45 prims)
# ---------------------------------------------------------------------------
def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(h, a=1.0):
    h = h.lstrip("#")
    r = srgb_to_linear(int(h[0:2], 16) / 255.0)
    g = srgb_to_linear(int(h[2:4], 16) / 255.0)
    b = srgb_to_linear(int(h[4:6], 16) / 255.0)
    return (r, g, b, a)


def make_pbr_mat(name, color_hex, roughness=0.8, metallic=0.0, emission_hex=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_rgba(color_hex)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.5 if metallic > 0.1 else 0.38
    if emission_hex and emission_strength > 0.0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = hex_rgba(emission_hex)
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def build_materials():
    return {
        "Grass_Lawn": make_pbr_mat("Mat_Grass_Lawn", "#628649", roughness=0.93),
        "Grass_Park": make_pbr_mat("Mat_Grass_Park", "#4d733a", roughness=0.95),
        "Asphalt": make_pbr_mat("Mat_Asphalt", "#3b4047", roughness=0.88),
        "Paving_Stone": make_pbr_mat("Mat_Paving_Stone", "#ccc7bb", roughness=0.82),
        "Paving_Warm": make_pbr_mat("Mat_Paving_Warm", "#b8a790", roughness=0.80),
        "Marking_White": make_pbr_mat("Mat_Marking_White", "#e6e5e0", roughness=0.76),
        "Water": make_pbr_mat("Mat_Water", "#2d7e9c", roughness=0.10, metallic=0.18),
        "Concrete_Light": make_pbr_mat("Mat_Concrete_Light", "#e4e0d7", roughness=0.76),
        "Concrete_Mid": make_pbr_mat("Mat_Concrete_Mid", "#a9aeb2", roughness=0.84),
        "Tile_Sandstone": make_pbr_mat("Mat_Tile_Sandstone", "#d0baa0", roughness=0.74),
        "Brick_Burgundy": make_pbr_mat("Mat_Brick_Burgundy", "#7c2d33", roughness=0.78),
        "Terracotta_Roof": make_pbr_mat("Mat_Terracotta_Roof", "#a45138", roughness=0.72),
        "Glass_Blue": make_pbr_mat("Mat_Glass_Blue", "#335c75", roughness=0.14, metallic=0.40),
        "Glass_Teal": make_pbr_mat("Mat_Glass_Teal", "#4f8591", roughness=0.11, metallic=0.34),
        "Hinoki_Wood": make_pbr_mat("Mat_Hinoki_Wood", "#b7824a", roughness=0.66),
        "Green_Roof": make_pbr_mat("Mat_Green_Roof", "#588442", roughness=0.90),
        "Metal_Dark": make_pbr_mat("Mat_Metal_Dark", "#313a44", roughness=0.42, metallic=0.68),
        "Metal_Silver": make_pbr_mat("Mat_Metal_Silver", "#949fa8", roughness=0.33, metallic=0.74),
        "Seat_Blue": make_pbr_mat("Mat_Seat_Blue", "#2b6191", roughness=0.62),
        "Solar_PV": make_pbr_mat("Mat_Solar_PV", "#1b2e4c", roughness=0.22, metallic=0.58),
        "Lamp_Emissive": make_pbr_mat(
            "Mat_Lamp_Emissive", "#fff4d6", roughness=0.25,
            emission_hex="#ffebb5", emission_strength=2.2,
        ),
        "City_Light": make_pbr_mat("Mat_City_Light", "#d3cec3", roughness=0.85),
        "City_Cool": make_pbr_mat("Mat_City_Cool", "#b9c1c7", roughness=0.84),
        "Awning_Night": make_pbr_mat("Mat_Awning_Night", "#b85940", roughness=0.82),
        "Awning_Sage": make_pbr_mat("Mat_Awning_Sage", "#4a756f", roughness=0.82),
    }


# ---------------------------------------------------------------------------
# 3. Coordinate + bmesh LayerBuilder helpers
# ---------------------------------------------------------------------------
def t2b(tx, ty, tz):
    """Three.js/glTF Y-up -> Blender Z-up."""
    return (float(tx), float(-tz), float(ty))


class LayerBuilder:
    """Batches geometry into one Blender Mesh object per semantic layer."""

    # Semantic AO face tags:
    # 0 = standard exterior walls/columns/piers (ground contact + under-eave + height lift)
    # 1 = terrain / lawn / roads / plaza (bright base, subtle footprint & pond rim contact AO)
    # 2 = recessed glazing / vestibule cavity / mullion inner faces (cavity AO)
    # 3 = soffit / under-eave / arcade / breezeway / grandstand under-canopy (soft shadow AO)
    # 4 = emissive / lamps / road markings / water (stay crisp & bright)
    # 5 = roof deck / skylight / parapet cap top (sky-exposed bright)
    AO_EXTERIOR = 0
    AO_TERRAIN = 1
    AO_CAVITY = 2
    AO_SOFFIT = 3
    AO_BRIGHT = 4
    AO_ROOF = 5

    def __init__(self, name, mats_dict, root_obj, ao_context=None):
        self.name = name
        self.mats_dict = mats_dict
        self.root_obj = root_obj
        self.ao_context = ao_context
        self.bm = bmesh.new()
        self.ao_layer = self.bm.faces.layers.int.new("ao_tag")
        self.mat_order = []
        self.mat_index_map = {}

    def mat_idx(self, mat_key):
        idx = self.mat_index_map.get(mat_key)
        if idx is None:
            idx = len(self.mat_order)
            self.mat_order.append(mat_key)
            self.mat_index_map[mat_key] = idx
        return idx

    def _auto_ao(self, mat_key, ao_tag):
        if ao_tag is not None:
            return ao_tag
        if mat_key in ("Lamp_Emissive", "Marking_White", "Water"):
            return self.AO_BRIGHT
        if mat_key in ("Glass_Blue", "Glass_Teal"):
            return self.AO_CAVITY
        return self.AO_EXTERIOR

    def quad(self, p0, p1, p2, p3, mat_key, smooth=False, ao_tag=None):
        v0 = self.bm.verts.new(p0)
        v1 = self.bm.verts.new(p1)
        v2 = self.bm.verts.new(p2)
        v3 = self.bm.verts.new(p3)
        f = self.bm.faces.new((v0, v1, v2, v3))
        f.material_index = self.mat_idx(mat_key)
        f.smooth = smooth
        f[self.ao_layer] = self._auto_ao(mat_key, ao_tag)
        return f

    def tri(self, p0, p1, p2, mat_key, smooth=False, ao_tag=None):
        v0 = self.bm.verts.new(p0)
        v1 = self.bm.verts.new(p1)
        v2 = self.bm.verts.new(p2)
        f = self.bm.faces.new((v0, v1, v2))
        f.material_index = self.mat_idx(mat_key)
        f.smooth = smooth
        f[self.ao_layer] = self._auto_ao(mat_key, ao_tag)
        return f

    def ngon(self, pts, mat_key, smooth=False, ao_tag=None):
        verts = [self.bm.verts.new(p) for p in pts]
        f = self.bm.faces.new(verts)
        f.material_index = self.mat_idx(mat_key)
        f.smooth = smooth
        f[self.ao_layer] = self._auto_ao(mat_key, ao_tag)
        return f

    def box(self, cx, cz, w, d, y0, y1, mat_key, skip_bottom=True, skip_top=False,
            sides_only=False, skip_faces=(), ao_tag=None, bottom_ao=None, top_ao=None):
        """Axis-aligned box in Three.js coordinates (cx, cz center, w along X, d along Z, y0..y1 up)."""
        x0, x1 = cx - w * 0.5, cx + w * 0.5
        by0, by1 = -(cz + d * 0.5), -(cz - d * 0.5)
        bz0, bz1 = y0, y1

        p000 = (x0, by0, bz0)
        p100 = (x1, by0, bz0)
        p110 = (x1, by1, bz0)
        p010 = (x0, by1, bz0)
        p001 = (x0, by0, bz1)
        p101 = (x1, by0, bz1)
        p111 = (x1, by1, bz1)
        p011 = (x0, by1, bz1)

        if "east" not in skip_faces:
            self.quad(p100, p110, p111, p101, mat_key, ao_tag=ao_tag)  # +X East
        if "west" not in skip_faces:
            self.quad(p010, p000, p001, p011, mat_key, ao_tag=ao_tag)  # -X West
        if "north" not in skip_faces:
            self.quad(p110, p010, p011, p111, mat_key, ao_tag=ao_tag)  # +Y_bl (North, -Z_three)
        if "south" not in skip_faces:
            self.quad(p000, p100, p101, p001, mat_key, ao_tag=ao_tag)  # -Y_bl (South, +Z_three)
        if not sides_only:
            if not skip_top and "top" not in skip_faces:
                ta = top_ao if top_ao is not None else ao_tag
                self.quad(p001, p101, p111, p011, mat_key, ao_tag=ta)  # +Z_bl (Up)
            if not skip_bottom and "bottom" not in skip_faces:
                ba = bottom_ao if bottom_ao is not None else (self.AO_SOFFIT if ao_tag is None else ao_tag)
                self.quad(p010, p110, p100, p000, mat_key, ao_tag=ba)  # -Z_bl (Down)

    def rotated_box(self, cx, cz, w, d, y0, y1, yaw_rad, mat_key, skip_bottom=True, ao_tag=None):
        """Box rotated around Three.js +Y (Blender +Z) by yaw_rad."""
        c = math.cos(yaw_rad)
        s = math.sin(yaw_rad)
        hw, hd = w * 0.5, d * 0.5

        def pt(lx, lz, y):
            tx = cx + c * lx + s * lz
            tz = cz - s * lx + c * lz
            return t2b(tx, y, tz)

        p000 = pt(-hw, hd, y0)
        p100 = pt(hw, hd, y0)
        p110 = pt(hw, -hd, y0)
        p010 = pt(-hw, -hd, y0)
        p001 = pt(-hw, hd, y1)
        p101 = pt(hw, hd, y1)
        p111 = pt(hw, -hd, y1)
        p011 = pt(-hw, -hd, y1)

        self.quad(p100, p110, p111, p101, mat_key, ao_tag=ao_tag)
        self.quad(p010, p000, p001, p011, mat_key, ao_tag=ao_tag)
        self.quad(p110, p010, p011, p111, mat_key, ao_tag=ao_tag)
        self.quad(p000, p100, p101, p001, mat_key, ao_tag=ao_tag)
        self.quad(p001, p101, p111, p011, mat_key, ao_tag=ao_tag)
        if not skip_bottom:
            ba = self.AO_SOFFIT if ao_tag is None else ao_tag
            self.quad(p010, p110, p100, p000, mat_key, ao_tag=ba)

    def rotated_box_oriented(self, center_tx, center_ty, center_tz, fwd_x, fwd_y, fwd_z,
                             sx, sy, sz, mat_key, ao_tag=None):
        """Arbitrarily oriented box where sz aligns with fwd vector, sy is world-projected up."""
        fwd = Vector((fwd_x, -fwd_z, fwd_y)).normalized()
        up_ref = Vector((0, 0, 1))
        if abs(fwd.dot(up_ref)) > 0.98:
            up_ref = Vector((1, 0, 0))
        right = fwd.cross(up_ref).normalized()
        up = right.cross(fwd).normalized()
        ctr = Vector(t2b(center_tx, center_ty, center_tz))
        hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5

        def c(dx, dy, dz):
            return tuple(ctr + right * dx + up * dy + fwd * dz)

        p000 = c(-hx, -hy, -hz)
        p100 = c(hx, -hy, -hz)
        p110 = c(hx, -hy, hz)
        p010 = c(-hx, -hy, hz)
        p001 = c(-hx, hy, -hz)
        p101 = c(hx, hy, -hz)
        p111 = c(hx, hy, hz)
        p011 = c(-hx, hy, hz)
        self.quad(p100, p110, p111, p101, mat_key, ao_tag=ao_tag)
        self.quad(p010, p000, p001, p011, mat_key, ao_tag=ao_tag)
        self.quad(p110, p010, p011, p111, mat_key, ao_tag=ao_tag)
        self.quad(p000, p100, p101, p001, mat_key, ao_tag=ao_tag)
        self.quad(p001, p101, p111, p011, mat_key, ao_tag=ao_tag)
        self.quad(p010, p110, p100, p000, mat_key, ao_tag=ao_tag)

    def plane_rect(self, cx, cz, w, d, y, mat_key, ao_tag=None):
        x0, x1 = cx - w * 0.5, cx + w * 0.5
        by0, by1 = -(cz + d * 0.5), -(cz - d * 0.5)
        self.quad((x0, by0, y), (x1, by0, y), (x1, by1, y), (x0, by1, y), mat_key, ao_tag=ao_tag)

    def road_strip(self, x0, z0, x1, z1, width, y, mat_key, ao_tag=1):
        dx = x1 - x0
        dz = z1 - z0
        ln = math.hypot(dx, dz)
        if ln < 0.01:
            return
        nx = -dz / ln * (width * 0.5)
        nz = dx / ln * (width * 0.5)
        p0 = t2b(x0 + nx, y, z0 + nz)
        p1 = t2b(x1 + nx, y, z1 + nz)
        p2 = t2b(x1 - nx, y, z1 - nz)
        p3 = t2b(x0 - nx, y, z0 - nz)
        e1 = Vector(p1) - Vector(p0)
        e2 = Vector(p2) - Vector(p0)
        if e1.cross(e2).z < 0:
            self.quad(p0, p3, p2, p1, mat_key, ao_tag=ao_tag)
        else:
            self.quad(p0, p1, p2, p3, mat_key, ao_tag=ao_tag)

    def parapet_rim(self, cx, cz, w, d, y0, h, thick, mat_key, ao_tag=None, top_ao=5, cap_mat=None):
        """Continuous hollow perimeter parapet wall (12 quads / 24 tris vs 40 tris for 4 boxes)."""
        t = min(thick, w * 0.2, d * 0.2)
        y1 = y0 + h
        ox0, ox1 = cx - w * 0.5, cx + w * 0.5
        oby0, oby1 = -(cz + d * 0.5), -(cz - d * 0.5)
        ix0, ix1 = ox0 + t, ox1 - t
        iby0, iby1 = oby0 + t, oby1 - t
        top_m = cap_mat if cap_mat else mat_key

        # Outer 4 walls (outward CCW in Blender Z-up)
        self.quad((ox0, oby0, y0), (ox1, oby0, y0), (ox1, oby0, y1), (ox0, oby0, y1), mat_key, ao_tag=ao_tag)  # South
        self.quad((ox1, oby0, y0), (ox1, oby1, y0), (ox1, oby1, y1), (ox1, oby0, y1), mat_key, ao_tag=ao_tag)  # East
        self.quad((ox1, oby1, y0), (ox0, oby1, y0), (ox0, oby1, y1), (ox1, oby1, y1), mat_key, ao_tag=ao_tag)  # North
        self.quad((ox0, oby1, y0), (ox0, oby0, y0), (ox0, oby0, y1), (ox0, oby1, y1), mat_key, ao_tag=ao_tag)  # West

        # Inner 4 walls (inward CCW facing the roof deck)
        ia = ao_tag if ao_tag is not None else self.AO_CAVITY
        self.quad((ix1, iby0, y0), (ix0, iby0, y0), (ix0, iby0, y1), (ix1, iby0, y1), mat_key, ao_tag=ia)
        self.quad((ix1, iby1, y0), (ix1, iby0, y0), (ix1, iby0, y1), (ix1, iby1, y1), mat_key, ao_tag=ia)
        self.quad((ix0, iby1, y0), (ix1, iby1, y0), (ix1, iby1, y1), (ix0, iby1, y1), mat_key, ao_tag=ia)
        self.quad((ix0, iby0, y0), (ix0, iby1, y0), (ix0, iby1, y1), (ix0, iby0, y1), mat_key, ao_tag=ia)

        # 4 non-overlapping mitered top cap quads (+Z normal)
        self.quad((ox0, oby0, y1), (ox1, oby0, y1), (ix1, iby0, y1), (ix0, iby0, y1), top_m, ao_tag=top_ao)
        self.quad((ox1, oby0, y1), (ox1, oby1, y1), (ix1, iby1, y1), (ix1, iby0, y1), top_m, ao_tag=top_ao)
        self.quad((ox1, oby1, y1), (ox0, oby1, y1), (ix0, iby1, y1), (ix1, iby1, y1), top_m, ao_tag=top_ao)
        self.quad((ox0, oby1, y1), (ox0, oby0, y1), (ix0, iby0, y1), (ix0, iby1, y1), top_m, ao_tag=top_ao)

    def parapet_cap(self, cx, cz, w, d, y0, h, thick, wall_mat, cap_mat="Concrete_Light", cap_h=0.22):
        """Crisp parapet wall with contrasting coping-cap top (12 quads / 24 tris vs 48 tris)."""
        self.parapet_rim(cx, cz, w + 0.10, d + 0.10, y0, h + cap_h, thick + 0.08,
                         wall_mat, top_ao=self.AO_ROOF, cap_mat=cap_mat)

    def city_block_with_parapet(self, cx, cz, w, d, y_roof, par_h, thick, wall_mat, roof_mat="Concrete_Mid"):
        """Unified city block + recessed roof + parapet lip (13 quads / 26 tris vs 34 tris)."""
        t = min(thick, w * 0.2, d * 0.2)
        y1 = y_roof + par_h
        ox0, ox1 = cx - w * 0.5, cx + w * 0.5
        oby0, oby1 = -(cz + d * 0.5), -(cz - d * 0.5)
        ix0, ix1 = ox0 + t, ox1 - t
        iby0, iby1 = oby0 + t, oby1 - t
        # Outer 4 full-height walls
        self.quad((ox0, oby0, 0.0), (ox1, oby0, 0.0), (ox1, oby0, y1), (ox0, oby0, y1), wall_mat)
        self.quad((ox1, oby0, 0.0), (ox1, oby1, 0.0), (ox1, oby1, y1), (ox1, oby0, y1), wall_mat)
        self.quad((ox1, oby1, 0.0), (ox0, oby1, 0.0), (ox0, oby1, y1), (ox1, oby1, y1), wall_mat)
        self.quad((ox0, oby1, 0.0), (ox0, oby0, 0.0), (ox0, oby0, y1), (ox0, oby1, y1), wall_mat)
        # Inner 4 parapet walls down to recessed roof
        self.quad((ix1, iby0, y_roof), (ix0, iby0, y_roof), (ix0, iby0, y1), (ix1, iby0, y1), roof_mat, ao_tag=self.AO_CAVITY)
        self.quad((ix1, iby1, y_roof), (ix1, iby0, y_roof), (ix1, iby0, y1), (ix1, iby1, y1), roof_mat, ao_tag=self.AO_CAVITY)
        self.quad((ix0, iby1, y_roof), (ix1, iby1, y_roof), (ix1, iby1, y1), (ix0, iby1, y1), roof_mat, ao_tag=self.AO_CAVITY)
        self.quad((ix0, iby0, y_roof), (ix0, iby1, y_roof), (ix0, iby1, y1), (ix0, iby0, y1), roof_mat, ao_tag=self.AO_CAVITY)
        # Top coping lip (4 mitered quads) + recessed flat roof
        self.quad((ox0, oby0, y1), (ox1, oby0, y1), (ix1, iby0, y1), (ix0, iby0, y1), roof_mat, ao_tag=self.AO_ROOF)
        self.quad((ox1, oby0, y1), (ox1, oby1, y1), (ix1, iby1, y1), (ix1, iby0, y1), roof_mat, ao_tag=self.AO_ROOF)
        self.quad((ox1, oby1, y1), (ox0, oby1, y1), (ix0, iby1, y1), (ix1, iby1, y1), roof_mat, ao_tag=self.AO_ROOF)
        self.quad((ox0, oby1, y1), (ox0, oby0, y1), (ix0, iby0, y1), (ix0, iby1, y1), roof_mat, ao_tag=self.AO_ROOF)
        self.quad((ix0, iby0, y_roof), (ix1, iby0, y_roof), (ix1, iby1, y_roof), (ix0, iby1, y_roof), roof_mat, ao_tag=self.AO_ROOF)

    def cylinder(self, cx, cz, r_bot, r_top, y0, y1, segs, mat_key, cap_top=True, cap_bot=False,
                 smooth=True, ao_tag=None):
        by = -cz
        bot = []
        top = []
        for i in range(segs):
            a = (i / segs) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            bot.append((cx + ca * r_bot, by + sa * r_bot, y0))
            top.append((cx + ca * r_top, by + sa * r_top, y1))
        for i in range(segs):
            j = (i + 1) % segs
            self.quad(bot[i], bot[j], top[j], top[i], mat_key, smooth=smooth, ao_tag=ao_tag)
        if cap_top and r_top > 0.001:
            self.ngon(top, mat_key, smooth=False, ao_tag=self.AO_ROOF if ao_tag is None else ao_tag)
        if cap_bot and r_bot > 0.001:
            self.ngon(list(reversed(bot)), mat_key, smooth=False, ao_tag=self.AO_SOFFIT if ao_tag is None else ao_tag)

    def ring_disc(self, cx, cz, r_in, r_out, y, segs, mat_key, ao_tag=1):
        by = -cz
        for i in range(segs):
            a0 = (i / segs) * math.tau
            a1 = ((i + 1) / segs) * math.tau
            p0 = (cx + math.cos(a0) * r_out, by + math.sin(a0) * r_out, y)
            p1 = (cx + math.cos(a1) * r_out, by + math.sin(a1) * r_out, y)
            p2 = (cx + math.cos(a1) * r_in, by + math.sin(a1) * r_in, y)
            p3 = (cx + math.cos(a0) * r_in, by + math.sin(a0) * r_in, y)
            self.quad(p0, p1, p2, p3, mat_key, ao_tag=ao_tag)

    def ring_wall(self, cx, cz, r_in, r_out, y0, y1, segs, mat_key, smooth=True, ao_tag=None):
        by = -cz
        for i in range(segs):
            a0 = (i / segs) * math.tau
            a1 = ((i + 1) / segs) * math.tau
            c0, s0 = math.cos(a0), math.sin(a0)
            c1, s1 = math.cos(a1), math.sin(a1)
            ob0, ob1 = (cx + c0 * r_out, by + s0 * r_out, y0), (cx + c1 * r_out, by + s1 * r_out, y0)
            ot0, ot1 = (cx + c0 * r_out, by + s0 * r_out, y1), (cx + c1 * r_out, by + s1 * r_out, y1)
            ib0, ib1 = (cx + c0 * r_in, by + s0 * r_in, y0), (cx + c1 * r_in, by + s1 * r_in, y0)
            it0, it1 = (cx + c0 * r_in, by + s0 * r_in, y1), (cx + c1 * r_in, by + s1 * r_in, y1)
            self.quad(ob0, ob1, ot1, ot0, mat_key, smooth=smooth, ao_tag=ao_tag)
            self.quad(ib1, ib0, it0, it1, mat_key, smooth=smooth, ao_tag=ao_tag)
            self.quad(ot0, ot1, it1, it0, mat_key, smooth=False, ao_tag=self.AO_ROOF if ao_tag is None else ao_tag)

    def ellipse_disc(self, cx, cz, rx, rz, y, segs, mat_key, ao_tag=None):
        by = -cz
        pts = []
        for i in range(segs):
            a = (i / segs) * math.tau
            pts.append((cx + math.cos(a) * rx, by + math.sin(a) * rz, y))
        self.ngon(pts, mat_key, ao_tag=ao_tag)

    def ellipse_rim(self, cx, cz, rx_in, rz_in, rx_out, rz_out, y0, y1, segs, mat_key, ao_tag=None):
        by = -cz
        for i in range(segs):
            a0 = (i / segs) * math.tau
            a1 = ((i + 1) / segs) * math.tau
            c0, s0 = math.cos(a0), math.sin(a0)
            c1, s1 = math.cos(a1), math.sin(a1)
            ob0 = (cx + c0 * rx_out, by + s0 * rz_out, y0)
            ob1 = (cx + c1 * rx_out, by + s1 * rz_out, y0)
            ot0 = (cx + c0 * rx_out, by + s0 * rz_out, y1)
            ot1 = (cx + c1 * rx_out, by + s1 * rz_out, y1)
            ib0 = (cx + c0 * rx_in, by + s0 * rz_in, y0)
            ib1 = (cx + c1 * rx_in, by + s1 * rz_in, y0)
            it0 = (cx + c0 * rx_in, by + s0 * rz_in, y1)
            it1 = (cx + c1 * rx_in, by + s1 * rz_in, y1)
            self.quad(ob0, ob1, ot1, ot0, mat_key, smooth=True, ao_tag=ao_tag)
            self.quad(ib1, ib0, it0, it1, mat_key, smooth=True, ao_tag=ao_tag)
            self.quad(ot0, ot1, it1, it0, mat_key, smooth=False, ao_tag=self.AO_ROOF if ao_tag is None else ao_tag)

    def pitched_roof(self, cx, cz, w, d, y_eave, y_ridge, mat_key, along_x=True, overhang=0.6,
                     soffit=False, soffit_mat="Hinoki_Wood"):
        hw = w * 0.5 + overhang
        hd = d * 0.5 + overhang
        by0, by1 = -(cz + hd), -(cz - hd)
        x0, x1 = cx - hw, cx + hw
        if along_x:
            ym = -cz
            p_sw = (x0, by0, y_eave)
            p_se = (x1, by0, y_eave)
            p_ne = (x1, by1, y_eave)
            p_nw = (x0, by1, y_eave)
            p_rw = (x0, ym, y_ridge)
            p_re = (x1, ym, y_ridge)
            self.quad(p_sw, p_se, p_re, p_rw, mat_key, ao_tag=self.AO_ROOF)
            self.quad(p_ne, p_nw, p_rw, p_re, mat_key, ao_tag=self.AO_ROOF)
            self.tri(p_nw, p_sw, p_rw, mat_key, ao_tag=self.AO_EXTERIOR)
            self.tri(p_se, p_ne, p_re, mat_key, ao_tag=self.AO_EXTERIOR)
            if soffit:
                self.quad(p_nw, p_ne, p_se, p_sw, soffit_mat, ao_tag=self.AO_SOFFIT)
        else:
            p_sw = (x0, by0, y_eave)
            p_se = (x1, by0, y_eave)
            p_ne = (x1, by1, y_eave)
            p_nw = (x0, by1, y_eave)
            p_rs = (cx, by0, y_ridge)
            p_rn = (cx, by1, y_ridge)
            self.quad(p_nw, p_sw, p_rs, p_rn, mat_key, ao_tag=self.AO_ROOF)
            self.quad(p_se, p_ne, p_rn, p_rs, mat_key, ao_tag=self.AO_ROOF)
            self.tri(p_sw, p_se, p_rs, mat_key, ao_tag=self.AO_EXTERIOR)
            self.tri(p_ne, p_nw, p_rn, mat_key, ao_tag=self.AO_EXTERIOR)
            if soffit:
                self.quad(p_nw, p_ne, p_se, p_sw, soffit_mat, ao_tag=self.AO_SOFFIT)

    def finalize(self):
        self.bm.faces.ensure_lookup_table()
        face_ao_tags = [f[self.ao_layer] for f in self.bm.faces]
        mesh = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(mesh)
        self.bm.free()
        for mk in self.mat_order:
            mesh.materials.append(self.mats_dict[mk])
        bake_vertex_ao(mesh, face_ao_tags, self.ao_context)
        mesh.update()
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        obj.parent = self.root_obj
        return obj, len(self.mat_order), len(mesh.vertices), sum(len(p.vertices) - 2 for p in mesh.polygons)


def smoothstep(edge0, edge1, x):
    t = max(0.0, min(1.0, (x - edge0) / max(1e-6, edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def build_ao_context(data):
    """Precompute building footprint AABBs, pond ellipses, and fountain rim for terrain contact AO."""
    bldg_rects = []
    for b in data["buildings"]:
        for p in b["computedParts"]:
            if p["y0"] <= 1.0:
                bldg_rects.append((p["x"] - p["w"] * 0.5, p["x"] + p["w"] * 0.5,
                                   p["z"] - p["d"] * 0.5, p["z"] + p["d"] * 0.5))
    pond_ellipses = [(pd["x"], pd["z"], pd["rx"] + 1.2, pd["rz"] + 1.2) for pd in data["ponds"]]
    pond_ellipses.append((340.0, -10.0, 13.5, 24.5))  # Central Park pond
    f = data["fountain"]
    return {
        "bldg_rects": bldg_rects,
        "pond_ellipses": pond_ellipses,
        "fountain": (f["x"], f["z"], f["basinR"]),
    }


def _terrain_contact_ao(tx, tz, ao_ctx):
    """Fast analytical ground contact AO near building footprints, pond rims, and fountain basin."""
    if not ao_ctx:
        return 1.0
    min_d = 99.0
    for x0, x1, z0, z1 in ao_ctx["bldg_rects"]:
        dx = max(x0 - tx, 0.0, tx - x1)
        dz = max(z0 - tz, 0.0, tz - z1)
        if dx < 3.6 and dz < 3.6:
            d = math.hypot(dx, dz)
            if d < min_d:
                min_d = d
    ao = 0.84 + 0.16 * smoothstep(0.0, 3.6, min_d) if min_d < 3.6 else 1.0
    for px, pz, rx, rz in ao_ctx["pond_ellipses"]:
        ex = (tx - px) / rx
        ez = (tz - pz) / rz
        ed = math.hypot(ex, ez)
        if 0.90 <= ed <= 1.35:
            pao = 0.86 + 0.14 * smoothstep(1.0, 1.35, ed)
            if pao < ao:
                ao = pao
    fx, fz, fr = ao_ctx["fountain"]
    fd = abs(math.hypot(tx - fx, tz - fz) - fr)
    if fd < 2.2:
        fao = 0.84 + 0.16 * smoothstep(0.0, 2.2, fd)
        if fao < ao:
            ao = fao
    return ao


def bake_vertex_ao(mesh, face_ao_tags, ao_ctx):
    """Bake analytical linear-space per-vertex AO into mesh Color attribute (exported as COLOR_0)."""
    ca = mesh.color_attributes.new(name="Color", type="FLOAT_COLOR", domain="CORNER")
    mesh.color_attributes.active_color = ca
    mesh.color_attributes.render_color_index = 0

    verts = mesh.vertices
    loops = mesh.loops
    # Map polygon corner colors cleanly
    for poly in mesh.polygons:
        tag = face_ao_tags[poly.index] if poly.index < len(face_ao_tags) else 0
        nx, ny, nz = poly.normal.x, poly.normal.y, poly.normal.z
        abs_nz = abs(nz)
        for li in poly.loop_indices:
            co = verts[loops[li].vertex_index].co
            tx, ty, tz = co.x, co.z, -co.y  # Three.js Y-up coords

            if tag == LayerBuilder.AO_BRIGHT:
                r = g = b = 1.0
            elif tag == LayerBuilder.AO_TERRAIN:
                # Keep lawns/roads bright (0.94..1.0), gently darkening right next to footprints & pond rims
                c = _terrain_contact_ao(tx, tz, ao_ctx)
                ao = max(0.80, min(1.0, 0.97 * c + 0.02))
                r = g = b = ao
            elif tag == LayerBuilder.AO_ROOF:
                # Sky-exposed horizontal tops stay crisp and slightly lifted
                ao = 0.97 + 0.03 * smoothstep(0.0, 35.0, ty)
                r, g, b = ao * 0.995, ao, min(1.0, ao * 1.008)
            elif tag == LayerBuilder.AO_SOFFIT:
                # Under-eave / arcade / breezeway / grandstand soffit cavity AO
                ao = 0.76 + 0.10 * smoothstep(0.0, 14.0, ty)
                if nz < -0.5:
                    ao = min(ao, 0.80)
                ao = max(0.72, min(0.88, ao))
                r, g, b = min(1.0, ao * 1.015), ao, ao * 0.96
            elif tag == LayerBuilder.AO_CAVITY:
                # Recessed glazing / vestibule / mullion cavity AO + contact + height lift
                base = 0.88
                ground = (0.80 + 0.20 * smoothstep(0.0, 2.8, ty)) if abs_nz < 0.65 and ty < 2.8 else 1.0
                lift = 0.95 + 0.05 * smoothstep(2.8, 44.0, ty)
                ao = max(0.72, min(0.96, base * ground * lift))
                r, g, b = ao * 0.99, ao, min(1.0, ao * 1.01)
            else:
                # Exterior vertical walls, columns, piers, overhangs
                ao = 1.0
                if abs_nz < 0.65 and ty < 2.8:
                    ao *= 0.76 + 0.24 * smoothstep(0.0, 2.8, ty)
                if nz < -0.5 and ty < 14.0:
                    ao *= 0.78 + 0.10 * smoothstep(0.0, 14.0, ty)
                if ty >= 2.8:
                    ao *= 0.95 + 0.05 * smoothstep(2.8, 46.0, ty)
                ao = max(0.70, min(1.0, ao))
                if ty > 16.0:
                    r, g, b = ao * 0.996, ao, min(1.0, ao * 1.008)
                else:
                    r = g = b = ao
            ca.data[li].color = (r, g, b, 1.0)


# ---------------------------------------------------------------------------
# 4. Facade detailing helpers (3D mullion bands, recessed glazing, sunshades)
# ---------------------------------------------------------------------------
# Quantization grid step when global uniform scale S = 952.0 (outer apron ±950 m)
QSTEP = 952.0 / 32767.0


def add_facade_bands(L, cx, cz, w, d, y0, y1, wall_mat, trim_mat, glass_mat, floors,
                     band_h=0.55, skip_faces=(), sill_offset=0.22, sunshades=False,
                     sunshade_mat=None, sunshade_faces=("south", "north")):
    """Articulated building mass with recessed curtain/window band floors & projecting spandrels."""
    inset = sill_offset
    # Core glazed interior box (cavity AO)
    L.box(cx, cz, w - inset * 2, d - inset * 2, y0, y1, glass_mat,
          skip_bottom=True, skip_top=True, ao_tag=L.AO_CAVITY)
    # Flat roof cap spanning full footprint (landable exact top y1)
    L.plane_rect(cx, cz, w, d, y1, trim_mat, ao_tag=L.AO_ROOF)

    # Ground plinth base band
    h_tot = y1 - y0
    fh = h_tot / max(1, floors)
    L.box(cx, cz, w, d, y0, y0 + min(0.8, fh * 0.25), trim_mat, skip_bottom=True, skip_top=True)

    # Horizontal floor slab/spandrel bands (projecting cleanly outside glazing)
    sh_mat = sunshade_mat if sunshade_mat else trim_mat
    for i in range(1, floors + 1):
        sy1 = y0 + i * fh
        sy0 = max(y0, sy1 - band_h)
        if i == floors:
            L.box(cx, cz, w, d, y1 - max(band_h, 0.75), y1, wall_mat,
                  skip_bottom=False, skip_top=True, bottom_ao=L.AO_SOFFIT)
        else:
            L.box(cx, cz, w, d, sy0, sy1, wall_mat,
                  skip_bottom=False, skip_top=False, bottom_ao=L.AO_SOFFIT, top_ao=L.AO_ROOF)
            if sunshades and i >= 1:
                sh_y0 = sy0 - 0.16
                sh_y1 = sy0 + 0.04
                if "south" in sunshade_faces and "south" not in skip_faces:
                    L.box(cx, cz + d * 0.5 + 0.24, w + 0.2, 0.48, sh_y0, sh_y1, sh_mat,
                          skip_bottom=False, skip_top=False, skip_faces=("north", "east", "west"),
                          bottom_ao=L.AO_SOFFIT)
                if "north" in sunshade_faces and "north" not in skip_faces:
                    L.box(cx, cz - d * 0.5 - 0.24, w + 0.2, 0.48, sh_y0, sh_y1, sh_mat,
                          skip_bottom=False, skip_top=False, skip_faces=("south", "east", "west"),
                          bottom_ao=L.AO_SOFFIT)

    # Corner structural piers (cull inner buried faces)
    pw = min(1.8, w * 0.08, d * 0.12)
    for sx in (-1, 1):
        for sz in (-1, 1):
            px = cx + sx * (w * 0.5 - pw * 0.5)
            pz = cz + sz * (d * 0.5 - pw * 0.5)
            sf = ("west" if sx > 0 else "east", "north" if sz > 0 else "south")
            L.box(px, pz, pw, pw, y0, y1, wall_mat, skip_bottom=True, skip_top=True, skip_faces=sf)

    # Rhythmic vertical piers along long faces (cull hidden interior face against glazing)
    if w >= 26 and "south" not in skip_faces:
        n_piers = max(2, int(w / 12.5))
        for k in range(1, n_piers):
            px = cx - w * 0.5 + (k / n_piers) * w
            L.box(px, cz + d * 0.5 - 0.15, 0.72, 0.55, y0, y1, wall_mat,
                  skip_bottom=True, skip_top=True, skip_faces=("north",))
    if w >= 26 and "north" not in skip_faces:
        n_piers = max(2, int(w / 12.5))
        for k in range(1, n_piers):
            px = cx - w * 0.5 + (k / n_piers) * w
            L.box(px, cz - d * 0.5 + 0.15, 0.72, 0.55, y0, y1, wall_mat,
                  skip_bottom=True, skip_top=True, skip_faces=("south",))
    if d >= 24 and "east" not in skip_faces:
        n_piers = max(2, int(d / 12.5))
        for k in range(1, n_piers):
            pz = cz - d * 0.5 + (k / n_piers) * d
            L.box(cx + w * 0.5 - 0.15, pz, 0.55, 0.72, y0, y1, wall_mat,
                  skip_bottom=True, skip_top=True, skip_faces=("west",))
    if d >= 24 and "west" not in skip_faces:
        n_piers = max(2, int(d / 12.5))
        for k in range(1, n_piers):
            pz = cz - d * 0.5 + (k / n_piers) * d
            L.box(cx - w * 0.5 + 0.15, pz, 0.55, 0.72, y0, y1, wall_mat,
                  skip_bottom=True, skip_top=True, skip_faces=("east",))


def add_entrance_canopy(L, cx, cz, w, d, y_top, mat_key, col_mat=None, col_h=None):
    L.box(cx, cz, w, d, y_top - 0.45, y_top, mat_key,
          skip_bottom=False, bottom_ao=L.AO_SOFFIT, top_ao=L.AO_ROOF)
    if col_mat and col_h:
        for sx in (-1, 1):
            L.box(cx + sx * (w * 0.42), cz, 0.45, 0.45, y_top - 0.45 - col_h, y_top - 0.45,
                  col_mat, skip_bottom=True, skip_top=True)


def add_entrance_vestibule(L, cx, cz, span, depth, h, face="south", frame_mat="Metal_Dark",
                           glass_mat="Glass_Teal", step_mat="Concrete_Mid", steps=2):
    """Recessed ground-floor glass entrance vestibule frame with stepped plinth approach."""
    if face in ("south", "north"):
        sgn = 1.0 if face == "south" else -1.0
        back_skip = "north" if face == "south" else "south"
        # Stepped approach risers in front of doorway
        for s in range(steps):
            sh = (steps - s) * 0.16
            sd = 0.75 + s * 0.55
            L.box(cx, cz + sgn * (0.45 + sd * 0.5), span + 2.0 + s * 0.8, sd,
                  0.0, sh, step_mat, skip_bottom=True, skip_faces=(back_skip,), top_ao=L.AO_ROOF)
        # Framed portal jambs & transom lintel flanking recessed glazing
        for sx in (-1, 1):
            L.box(cx + sx * (span * 0.5 - 0.22), cz + sgn * depth * 0.5, 0.44, depth,
                  0.0, h, frame_mat, skip_bottom=True, skip_top=True, skip_faces=(back_skip,))
        L.box(cx, cz + sgn * depth * 0.5, span, depth, h - 0.42, h, frame_mat,
              skip_bottom=False, skip_faces=(back_skip,), bottom_ao=L.AO_SOFFIT)
        # Recessed center mullion & glazed doors
        L.box(cx, cz + sgn * 0.16, 0.22, 0.30, 0.0, h - 0.42, frame_mat,
              skip_bottom=True, skip_top=True, skip_faces=(back_skip,))
        L.box(cx, cz + sgn * 0.08, span - 0.88, 0.16, 0.0, h - 0.42, glass_mat,
              skip_bottom=True, skip_top=True, skip_faces=(back_skip,), ao_tag=L.AO_CAVITY)
    else:
        sgn = 1.0 if face == "east" else -1.0
        back_skip = "west" if face == "east" else "east"
        for s in range(steps):
            sh = (steps - s) * 0.16
            sd = 0.75 + s * 0.55
            L.box(cx + sgn * (0.45 + sd * 0.5), cz, sd, span + 2.0 + s * 0.8,
                  0.0, sh, step_mat, skip_bottom=True, skip_faces=(back_skip,), top_ao=L.AO_ROOF)
        for sz in (-1, 1):
            L.box(cx + sgn * depth * 0.5, cz + sz * (span * 0.5 - 0.22), depth, 0.44,
                  0.0, h, frame_mat, skip_bottom=True, skip_top=True, skip_faces=(back_skip,))
        L.box(cx + sgn * depth * 0.5, cz, depth, span, h - 0.42, h, frame_mat,
              skip_bottom=False, skip_faces=(back_skip,), bottom_ao=L.AO_SOFFIT)
        L.box(cx + sgn * 0.16, cz, 0.30, 0.22, 0.0, h - 0.42, frame_mat,
              skip_bottom=True, skip_top=True, skip_faces=(back_skip,))
        L.box(cx + sgn * 0.08, cz, 0.16, span - 0.88, 0.0, h - 0.42, glass_mat,
              skip_bottom=True, skip_top=True, skip_faces=(back_skip,), ao_tag=L.AO_CAVITY)


def add_stone_bench(L, cx, cz, length=2.8, depth=0.68, yaw_rad=0.0, seat_mat="Hinoki_Wood", base_mat="Paving_Stone"):
    """Low stone-plinth / hinoki-slat plaza bench."""
    L.rotated_box(cx, cz, length * 0.86, depth * 0.82, 0.0, 0.36, yaw_rad, base_mat, skip_bottom=True)
    L.rotated_box(cx, cz, length, depth, 0.36, 0.48, yaw_rad, seat_mat, skip_bottom=False)


# ---------------------------------------------------------------------------
# 5. Layer Builders
# ---------------------------------------------------------------------------
def build_terrain_roads_plazas(L, data):
    # Snap flat overlapping ground sheets to clean multiples of QSTEP (~0.02905 m) so zero z-fight post-quantization
    y_apron = -3 * QSTEP     # -0.0872 (above Three.js outerGround -0.14)
    y_pad = -1 * QSTEP       # -0.0291
    y_lawn = 0.0             #  0.0000
    y_layer1 = 1 * QSTEP     # +0.0291 (parks, asphalt roads, avenues, fountain base)
    y_layer2 = 2 * QSTEP     # +0.0581 (sidewalks, walks, fountain warm rings, promenade)
    y_layer3 = 3 * QSTEP     # +0.0872 (fountain inner stone ring)
    y_water = 4 * QSTEP      # +0.1162 (ponds)

    # Outer basin ground apron out to distant hills ring (±950 m)
    L.plane_rect(0, 0, 1900, 1900, y_apron, "Grass_Park", ao_tag=L.AO_TERRAIN)

    # Main campus lawn apron
    L.plane_rect(56, -38, 420, 502, y_lawn, "Grass_Lawn", ao_tag=L.AO_TERRAIN)

    # Sidewalk / urban concrete pads flanking surrounding city blocks
    L.plane_rect(-274, 0, 212, 720, y_pad, "Paving_Stone", ao_tag=L.AO_TERRAIN)
    L.plane_rect(58, 290, 420, 140, y_pad, "Paving_Stone", ao_tag=L.AO_TERRAIN)
    L.plane_rect(58, -330, 420, 62, y_pad, "Paving_Stone", ao_tag=L.AO_TERRAIN)

    # Campus perimeter roads
    for r in data["roads"]:
        if r["kind"] == "road":
            L.road_strip(r["x0"], r["z0"], r["x1"], r["z1"], r["width"], y_layer1, "Asphalt", ao_tag=L.AO_TERRAIN)
            dx, dz = r["x1"] - r["x0"], r["z1"] - r["z0"]
            ln = math.hypot(dx, dz) or 1.0
            nx, nz = -dz / ln, dx / ln
            for side in (-1, 1):
                off = r["width"] * 0.5 + 1.3
                L.road_strip(
                    r["x0"] + nx * off * side, r["z0"] + nz * off * side,
                    r["x1"] + nx * off * side, r["z1"] + nz * off * side,
                    2.4, y_layer2, "Paving_Stone", ao_tag=L.AO_TERRAIN,
                )
        elif r["kind"] == "avenue":
            L.road_strip(r["x0"], r["z0"], r["x1"], r["z1"], r["width"], y_layer1, "Paving_Warm", ao_tag=L.AO_TERRAIN)
        else:
            if r["id"] == "fountainAxis":
                # Split cleanly outside fountain warm ring (r=22.5) and 榕榕大道 (z=69..81)
                L.road_strip(4, 30.0, 4, 69.0, r["width"], y_layer2, "Paving_Stone", ao_tag=L.AO_TERRAIN)
                L.road_strip(4, 81.0, 4, 86.0, r["width"], y_layer2, "Paving_Stone", ao_tag=L.AO_TERRAIN)
            else:
                L.road_strip(r["x0"], r["z0"], r["x1"], r["z1"], r["width"], y_layer2, "Paving_Stone", ao_tag=L.AO_TERRAIN)

    # 凱旋路 planted central median with intersection breaks
    for z0, z1 in [(-350, -304), (-286, 44), (66, 208), (228, 350)]:
        zm = (z0 + z1) * 0.5
        zl = z1 - z0
        L.box(275, zm, 2.8, zl, 0.0, 0.15, "Paving_Stone", skip_bottom=True)
        L.box(275, zm, 2.0, max(1.0, zl - 1.2), 0.15, 0.23, "Grass_Park", skip_bottom=True, ao_tag=L.AO_TERRAIN)

    # 榕榕大道 stone tree-planter borders (clean curb box + inset lawn pad)
    for x in range(-124, 28, 12):
        for side in (-1, 1):
            pz = 75 + side * 9.2
            L.box(x, pz, 3.6, 2.8, 0.0, 0.23, "Paving_Warm", skip_bottom=True, top_ao=L.AO_ROOF)
            L.plane_rect(x, pz, 3.04, 2.24, 0.23 + QSTEP, "Grass_Lawn", ao_tag=L.AO_TERRAIN)

    # 噴水池廣場 (0, 0) concentric stone rings + tiered stone fountain basin & column
    f = data["fountain"]
    L.cylinder(f["x"], f["z"], f["plazaR"], f["plazaR"], 0.0, y_layer1, 24, "Paving_Stone", cap_top=True, ao_tag=L.AO_TERRAIN)
    L.ring_disc(f["x"], f["z"], 18.0, 22.5, y_layer2, 24, "Paving_Warm", ao_tag=L.AO_TERRAIN)
    L.ring_disc(f["x"], f["z"], 9.5, 13.0, y_layer2, 20, "Paving_Warm", ao_tag=L.AO_TERRAIN)
    L.ring_disc(f["x"], f["z"], 7.2, 8.2, y_layer3, 20, "Paving_Stone", ao_tag=L.AO_TERRAIN)

    # Stone benches around 噴水池廣場 (on r=14.8 m stone band, >= 3.5 m clear of ALL buildings/porch & >= 11 m from spawns!)
    for deg in (140, 165, 264, 296, 328, 355):
        ang = math.radians(deg)
        bx = f["x"] + math.cos(ang) * 14.8
        bz = f["z"] + math.sin(ang) * 14.8
        yaw = math.atan2(-(f["x"] - bx), -(f["z"] - bz))
        add_stone_bench(L, bx, bz, length=2.8, depth=0.68, yaw_rad=yaw,
                        seat_mat="Hinoki_Wood", base_mat="Paving_Stone")

    # Tiered fountain basin (matches collision cylinder basinR=7, basinH=0.7, columnR=0.6, columnH=2.4)
    L.ring_wall(f["x"], f["z"], f["basinR"] - 0.65, f["basinR"], 0.0, f["basinH"], 20, "Paving_Stone")
    L.ring_wall(f["x"], f["z"], f["basinR"] - 0.15, f["basinR"] + 0.35, 0.0, 0.29, 20, "Paving_Warm")
    L.cylinder(f["x"], f["z"], f["basinR"] - 0.62, f["basinR"] - 0.62, 0.0, f["basinH"] - 0.08, 18, "Water", ao_tag=L.AO_BRIGHT)
    L.cylinder(f["x"], f["z"], f["columnR"] * 1.15, f["columnR"] * 0.72, 0.0, f["columnH"], 12, "Paving_Stone")
    L.cylinder(f["x"], f["z"], 1.35, 2.05, 1.05, 1.35, 12, "Paving_Warm")
    L.cylinder(f["x"], f["z"], 0.65, 1.15, 1.85, 2.1, 10, "Paving_Stone")

    # Gardens (學思園 & 中央公園)
    for gd in data["gardens"]:
        if gd["id"] == "xuesiGarden":
            L.plane_rect(gd["x"], gd["z"], gd["w"], gd["d"], y_layer1, "Grass_Park", ao_tag=L.AO_TERRAIN)
            L.parapet_rim(gd["x"], gd["z"], gd["w"], gd["d"], 0.0, 0.15, 0.55, "Paving_Warm", top_ao=L.AO_ROOF)
        elif gd["id"] == "centralPark":
            L.plane_rect(gd["x"], gd["z"], gd["w"], gd["d"], y_layer1, "Grass_Park", ao_tag=L.AO_TERRAIN)
            berms = [
                (342, -260, 18, 42, 3.6),
                (322, -165, 14, 34, 2.4),
                (348, -95, 20, 48, 3.8),
                (325, 45, 16, 38, 2.8),
                (346, 150, 22, 54, 4.2),
                (326, 250, 18, 44, 3.2),
                (348, 315, 16, 32, 2.6),
            ]
            for bx, bz, rx, rz, bh in berms:
                segs = 8
                by = -bz
                ring1 = [(bx + math.cos(i / segs * math.tau) * rx,
                          by + math.sin(i / segs * math.tau) * rz, 0.0) for i in range(segs)]
                ring2 = [(bx + math.cos(i / segs * math.tau) * rx * 0.58,
                          by + math.sin(i / segs * math.tau) * rz * 0.58, bh * 0.72) for i in range(segs)]
                apex = (bx, by, bh)
                for i in range(segs):
                    j = (i + 1) % segs
                    L.quad(ring1[i], ring1[j], ring2[j], ring2[i], "Grass_Park", smooth=True, ao_tag=L.AO_TERRAIN)
                    L.tri(ring2[i], ring2[j], apex, "Grass_Park", smooth=True, ao_tag=L.AO_TERRAIN)

            # Curved stone promenade meandering north-south
            steps = 20
            prev_x = None
            prev_z = None
            for i in range(steps + 1):
                z = -345 + (i / steps) * 690
                x = 316 + math.sin(z * 0.017) * 9.5 + math.cos(z * 0.008) * 3.5
                if prev_x is not None:
                    L.road_strip(prev_x, prev_z, x, z, 4.4, y_layer2, "Paving_Stone", ao_tag=L.AO_TERRAIN)
                prev_x, prev_z = x, z

            # Central Park detention pond
            L.ellipse_rim(340, -10, 11.5, 22.0, 13.5, 24.5, 0.0, 0.25, 16, "Paving_Warm")
            L.ellipse_disc(340, -10, 11.8, 22.3, y_water, 16, "Water", ao_tag=L.AO_BRIGHT)

    # Ponds (春雨塘 & 學思園) + stone rims + low arched wooden bridge decks
    for pd in data["ponds"]:
        px, pz, rx, rz = pd["x"], pd["z"], pd["rx"], pd["rz"]
        L.ellipse_rim(px, pz, rx - 0.3, rz - 0.3, rx + 1.3, rz + 1.3, 0.0, 0.24, 16, "Paving_Warm")
        L.ellipse_disc(px, pz, rx, rz, y_water, 16, "Water", ao_tag=L.AO_BRIGHT)
        b_len = rz * 2.0 + 3.0 if pd["id"] == "chunyu" else rx * 2.0 + 2.4
        segs = 5
        for i in range(segs):
            t0 = i / segs
            t1 = (i + 1) / segs
            tm = (t0 + t1) * 0.5
            arch = math.sin(tm * math.pi) * 0.55
            if pd["id"] == "chunyu":
                z0 = pz - b_len * 0.5 + t0 * b_len
                z1 = pz - b_len * 0.5 + t1 * b_len
                L.box(px, (z0 + z1) * 0.5, 2.2, abs(z1 - z0) + 0.08, 0.18 + arch, 0.34 + arch,
                      "Hinoki_Wood", skip_bottom=False, bottom_ao=L.AO_SOFFIT)
                for sx in (-1, 1):
                    L.box(px + sx * 1.0, (z0 + z1) * 0.5, 0.12, abs(z1 - z0) * 0.9, 0.34 + arch, 0.95 + arch,
                          "Hinoki_Wood", skip_bottom=True)
            else:
                x0 = px - b_len * 0.5 + t0 * b_len
                x1 = px - b_len * 0.5 + t1 * b_len
                L.box((x0 + x1) * 0.5, pz, abs(x1 - x0) + 0.08, 2.0, 0.18 + arch, 0.34 + arch,
                      "Hinoki_Wood", skip_bottom=False, bottom_ao=L.AO_SOFFIT)
                for sz in (-1, 1):
                    L.box((x0 + x1) * 0.5, pz + sz * 0.92, abs(x1 - x0) * 0.9, 0.12, 0.34 + arch, 0.95 + arch,
                          "Hinoki_Wood", skip_bottom=True)


def build_virtuosi_hall(L, b):
    """共善樓 (Kengo Kuma): sweeping flying eaves, 3D hinoki louvers, breezeway mullions/doors/benches, green roof."""
    # North wing (z=23..45) & South wing (z=63..85), y=0..11.0
    for wz, inner_z, back_skip in ((34, 44.65, "north"), (74, 63.35, "south")):
        outer_z = wz - 10.6 if wz == 34 else wz + 10.6
        outer_skip = "south" if wz == 34 else "north"
        # Recessed low-iron teal glass curtain wall
        L.box(190, wz, 136.6, 20.6, 0.0, 11.0, "Glass_Teal",
              skip_bottom=True, skip_top=True, ao_tag=L.AO_CAVITY)
        # Mid-floor slab overhang & plinth
        L.box(190, wz, 138.0, 22.0, 0.0, 0.55, "Concrete_Mid", skip_bottom=True)
        L.box(190, wz, 138.2, 22.2, 5.2, 5.75, "Hinoki_Wood",
              skip_bottom=False, bottom_ao=L.AO_SOFFIT, top_ao=L.AO_ROOF)

        # Structural aluminum vertical mullions along outer & breezeway glass faces
        # Breezeway mullions sit at z=44.65 / z=63.35 (outside z=45.6..62.4 clearance!)
        for k in range(13):
            mx = 123.0 + (k / 12.0) * 134.0
            L.box(mx, outer_z, 0.30, 0.36, 0.55, 11.0, "Metal_Dark",
                  skip_bottom=True, skip_top=True, skip_faces=(outer_skip,))
            L.box(mx, inner_z, 0.30, 0.36, 0.55, 8.20, "Metal_Dark",
                  skip_bottom=True, skip_top=True, skip_faces=(back_skip,))

        # Horizontal breezeway glass wall mullions / transom rails (strictly outside z=45.6..62.4!)
        for my in (2.8, 5.5, 7.6):
            L.box(190, inner_z, 136.6, 0.28, my - 0.10, my + 0.10, "Metal_Dark",
                  skip_bottom=False, skip_top=False, skip_faces=(back_skip, "east", "west"),
                  bottom_ao=L.AO_SOFFIT)

        # Recessed entrance door frames facing the breezeway (x=152, 190, 228)
        door_face = "south" if wz == 34 else "north"
        for dx in (152, 190, 228):
            add_entrance_vestibule(L, dx, inner_z - (0.35 if wz == 34 else -0.35),
                                   span=5.6, depth=0.45, h=3.6, face=door_face,
                                   frame_mat="Metal_Dark", glass_mat="Glass_Teal",
                                   step_mat="Concrete_Mid", steps=0)

        # Low stone/wood planter benches tightly flanking wings outside z=45.6..62.4
        bench_z = 44.85 if wz == 34 else 63.15
        for bx in (136, 171, 209, 244):
            add_stone_bench(L, bx, bench_z, length=4.2, depth=0.62, yaw_rad=0.0,
                            seat_mat="Hinoki_Wood", base_mat="Concrete_Mid")

        # Sweeping multi-tiered cantilevered flying eave (大鵬展翅飛簷) + finer soffit drip trim
        L.box(190, wz, 139.2, 22.8, 10.48, 10.65, "Metal_Dark",
              skip_bottom=False, skip_top=True, bottom_ao=L.AO_SOFFIT)
        L.box(190, wz, 140.0, 23.6, 10.65, 11.0, "Hinoki_Wood",
              skip_bottom=False, bottom_ao=L.AO_SOFFIT)
        L.box(190, wz, 142.0, 25.0, 11.0, 11.45, "Hinoki_Wood",
              skip_bottom=False, bottom_ao=L.AO_SOFFIT)
        L.box(190, wz, 144.4, 26.8, 11.45, 11.8, "Hinoki_Wood",
              skip_bottom=False, bottom_ao=L.AO_SOFFIT, top_ao=L.AO_ROOF)

        # Wing-tip upward sweep accents (East & West ends)
        for sx in (-1, 1):
            L.box(190 + sx * 70.8, wz, 4.2, 27.2, 11.65, 12.05, "Hinoki_Wood",
                  skip_bottom=False, bottom_ao=L.AO_SOFFIT, top_ao=L.AO_ROOF)

        # Undulating creeping-fig green roof terrace + skylight monitors
        L.box(190, wz, 136.0, 21.0, 11.8, 12.02, "Green_Roof", skip_bottom=True, ao_tag=L.AO_ROOF)
        for i in range(5):
            rx = 136 + i * 27.0
            rh = 0.45 + 0.25 * math.sin(i * 1.2 + (0 if wz == 34 else 1.4))
            L.box(rx, wz, 18.0, 15.0, 12.0, 12.0 + rh, "Green_Roof", skip_bottom=True, top_ao=L.AO_ROOF)
        for sx_pos in (152, 190, 228):
            L.box(sx_pos, wz, 14.0, 4.4, 12.0, 12.95, "Glass_Teal", skip_bottom=True, ao_tag=L.AO_CAVITY)
            L.parapet_rim(sx_pos, wz, 14.4, 4.8, 12.0, 0.28, 0.25, "Metal_Dark")

    # West & East breezeway portal planter benches (outside x=122..258 & z=45.6..62.4!)
    for px in (118.2, 261.8):
        for pz in (43.2, 64.8):
            L.box(px, pz, 2.8, 1.4, 0.0, 0.50, "Concrete_Mid", skip_bottom=True)
            L.plane_rect(px, pz, 2.3, 0.9, 0.50, "Green_Roof", ao_tag=L.AO_TERRAIN)
            add_stone_bench(L, px, pz + (1.1 if pz < 54 else -1.1), length=2.4, depth=0.58, yaw_rad=0.0,
                            seat_mat="Hinoki_Wood", base_mat="Concrete_Mid")

    # 3D vertical Japanese Hinoki timber louver fins wrapping outer facades (back-face culled!)
    for fz, y_lo, y_hi, bskip in (
        (22.2, 0.55, 11.0, "north"),
        (85.8, 0.55, 11.0, "south"),
    ):
        for i in range(28):
            fx = 122.0 + (i / 27.0) * 136.0
            L.box(fx, fz, 0.30, 0.65, y_lo, y_hi, "Hinoki_Wood",
                  skip_bottom=True, skip_top=True, skip_faces=(bskip,))

    # Outer eave fascia fins (all 4 horizontal wing edges, back-face culled)
    for fz, bskip in ((20.5, "north"), (47.4, "south"), (60.6, "north"), (87.5, "south")):
        for i in range(18):
            fx = 119.5 + (i / 17.0) * 141.0
            L.box(fx, fz, 0.28, 0.50, 11.0, 11.88, "Hinoki_Wood",
                  skip_bottom=True, skip_top=True, skip_faces=(bskip,))

    # Central fly-through breezeway canopy (y=8.2..9.2, z=44.5..63.5; CLEAR y < 8.2, z=45.6..62.4!)
    L.box(190, 54, 142.0, 19.0, 8.38, 9.2, "Hinoki_Wood",
          skip_bottom=False, bottom_ao=L.AO_SOFFIT, top_ao=L.AO_ROOF)
    L.box(190, 54, 136.0, 13.0, 9.2, 9.34, "Green_Roof", skip_bottom=True, top_ao=L.AO_ROOF)
    # Exposed steel/timber rafters spanning z=45..63 with underside flush at y=8.2
    for i in range(14):
        rx = 122.5 + (i / 13.0) * 135.0
        L.box(rx, 54, 0.44, 18.6, 8.20, 8.38, "Hinoki_Wood",
              skip_bottom=False, skip_top=True, skip_faces=("north", "south"), bottom_ao=L.AO_SOFFIT)
    # Flush structural portal columns outside clear breezeway (z=45.15 & z=62.85 -> edges <=45.43 / >=62.57)
    for i in range(11):
        cx = 122.5 + (i / 10.0) * 135.0
        for cz in (45.15, 62.85):
            L.box(cx, cz, 0.55, 0.55, 0.0, 8.20, "Metal_Dark", skip_bottom=True, skip_top=True)

    # Sunken plaza approach steps along south side (outside breezeway!)
    for s in range(3):
        L.box(190, 87.2 + s * 1.1, 66.0, 1.1, 0.0, 0.45 - s * 0.14, "Concrete_Mid", skip_bottom=True)


def build_renyan_bldg(L, b):
    """人言大樓 (11F 46m): recessed colonnade, vestibule, curtain wall mullions, corner core towers, crown, mast, B1 pond."""
    cx, cz, w, d, h = b["x"], b["z"], b["w"], b["d"], b["h"]
    # Recessed ground-floor colonnade arcade (y=0..5.2)
    L.box(cx, cz, w - 4.4, d - 4.4, 0.0, 5.2, "Glass_Teal",
          skip_bottom=True, skip_top=True, ao_tag=L.AO_CAVITY)
    add_entrance_vestibule(L, cx + 6.0, cz + d * 0.5 - 2.2, span=10.0, depth=1.6, h=4.2,
                           face="south", frame_mat="Metal_Dark", glass_mat="Glass_Teal",
                           step_mat="Concrete_Mid", steps=2)
    for k in range(7):
        px = cx - w * 0.5 + 1.2 + (k / 6.0) * (w - 2.4)
        for pz in (cz - d * 0.5 + 0.9, cz + d * 0.5 - 0.9):
            L.box(px, pz, 1.5, 1.5, 0.0, 5.2, "Concrete_Light", skip_bottom=True, skip_top=True)
    L.box(cx, cz, w, d, 5.0, 5.8, "Concrete_Light", skip_bottom=False, bottom_ao=L.AO_SOFFIT)

    # Main 10F glass curtain wall tower (y=5.8..46.0)
    L.box(cx, cz, w - 0.9, d - 0.9, 5.8, h, "Glass_Blue",
          skip_bottom=True, skip_top=True, ao_tag=L.AO_CAVITY)
    L.plane_rect(cx, cz, w, d, h, "Concrete_Mid", ao_tag=L.AO_ROOF)
    for fl in range(1, 11):
        fy = 5.8 + (fl / 10.0) * (h - 5.8)
        L.box(cx, cz, w + 0.15, d + 0.15, fy - 0.52, fy, "Metal_Silver",
              skip_bottom=False, skip_top=False, bottom_ao=L.AO_SOFFIT, top_ao=L.AO_ROOF)
    for i in range(1, 9):
        mx = cx - w * 0.5 + (i / 9.0) * w
        for sz, bs in ((-1, "south"), (1, "north")):
            L.box(mx, cz + sz * (d * 0.5 - 0.25), 0.35, 0.48, 5.8, h, "Metal_Dark",
                  skip_bottom=True, skip_top=True, skip_faces=(bs,))
    for j in range(1, 5):
        mz = cz - d * 0.5 + (j / 5.0) * d
        for sx, bs in ((-1, "east"), (1, "west")):
            L.box(cx + sx * (w * 0.5 - 0.25), mz, 0.48, 0.35, 5.8, h, "Metal_Dark",
                  skip_bottom=True, skip_top=True, skip_faces=(bs,))

    # Articulated corner stair/elevator core towers
    for sx in (-1, 1):
        for sz in (-1, 1):
            L.box(cx + sx * (w * 0.5 - 2.6), cz + sz * (d * 0.5 - 2.6), 5.6, 5.6, 0.0, h + 1.8,
                  "Concrete_Light", skip_bottom=True, top_ao=L.AO_ROOF)

    # Stepped mechanical crown with crisp coping cap & rooftop antenna mast
    L.parapet_cap(cx, cz, w + 0.6, d + 0.6, h, 1.35, 0.85, "Concrete_Light", "Metal_Silver", 0.22)
    L.box(cx, cz, 20.0, 11.0, h, h + 3.2, "Concrete_Mid", skip_bottom=True, top_ao=L.AO_ROOF)
    L.box(cx, cz, 12.0, 6.5, h + 3.2, h + 4.9, "Metal_Dark", skip_bottom=True, top_ao=L.AO_ROOF)
    L.cylinder(cx + 3.0, cz, 0.32, 0.08, h + 4.9, h + 14.5, 8, "Metal_Silver")
    L.cylinder(cx + 3.0, cz, 0.16, 0.16, h + 14.5, h + 14.95, 6, "Lamp_Emissive", ao_tag=L.AO_BRIGHT)

    # B1 sunken ecological pond forecourt & wooden bridge deck
    L.box(cx - 12.0, cz + d * 0.5 + 3.4, 16.0, 5.2, 0.0, 0.28, "Concrete_Mid", skip_bottom=True)
    L.plane_rect(cx - 12.0, cz + d * 0.5 + 3.4, 14.4, 3.8, 0.30, "Water", ao_tag=L.AO_BRIGHT)
    L.box(cx - 12.0, cz + d * 0.5 + 3.4, 2.8, 5.6, 0.32, 0.46, "Hinoki_Wood", skip_bottom=False, bottom_ao=L.AO_SOFFIT)


def build_zhongqin_hall(L, b):
    """忠勤樓 (8F 32.5m): FCU burgundy brick piers, deeper white precast sunshades, vestibule, portico."""
    cx, cz, w, d, h = b["x"], b["z"], b["w"], b["d"], b["h"]
    add_facade_bands(L, cx, cz, w, d, 0.0, h, "Brick_Burgundy", "Concrete_Light", "Glass_Blue", floors=8, band_h=0.65)
    for fl in range(1, 8):
        fy = fl * (h / 8.0) - 0.52
        L.box(cx, cz + d * 0.5 + 0.42, w + 0.9, 0.88, fy - 0.24, fy, "Concrete_Light",
              skip_bottom=False, skip_faces=("north", "east", "west"), bottom_ao=L.AO_SOFFIT)
        L.box(cx, cz - d * 0.5 - 0.42, w + 0.9, 0.88, fy - 0.24, fy, "Concrete_Light",
              skip_bottom=False, skip_faces=("south", "east", "west"), bottom_ao=L.AO_SOFFIT)
    add_entrance_vestibule(L, cx, cz + d * 0.5, span=11.0, depth=1.2, h=4.4,
                           face="south", frame_mat="Metal_Dark", glass_mat="Glass_Teal", steps=3)
    add_entrance_canopy(L, cx, cz + d * 0.5 + 2.6, 20.0, 5.2, 6.2, "Concrete_Light", "Brick_Burgundy", 5.75)
    for k in (-6, -2, 2, 6):
        L.box(cx + k, cz + d * 0.5 + 4.4, 0.75, 0.75, 0.0, 5.75, "Concrete_Light", skip_bottom=True, skip_top=True)
    L.parapet_cap(cx, cz, w + 0.6, d + 0.6, h, 1.2, 0.8, "Concrete_Light", "Metal_Dark", 0.20)
    L.box(cx - 12, cz, 9.0, 7.0, h, h + 3.0, "Concrete_Mid", skip_bottom=True)
    L.box(cx + 14, cz, 7.5, 6.0, h, h + 2.4, "Concrete_Mid", skip_bottom=True)


def build_aero_bldg(L, b):
    """科學與航太館 (U-shape 8F 33.5m): deep aluminum sun-louvers, vestibule, glass stair tower, courtyard canopy."""
    parts = b["computedParts"]
    for p in parts:
        add_facade_bands(L, p["x"], p["z"], p["w"], p["d"], p["y0"], p["y1"],
                         "Concrete_Light", "Concrete_Mid", "Glass_Blue", floors=8, band_h=0.58)
        L.parapet_cap(p["x"], p["z"], p["w"] + 0.4, p["d"] + 0.4, p["y1"], 1.0, 0.65, "Concrete_Light", "Metal_Dark", 0.20)
    cx, cz, w, d, h = b["x"], b["z"], b["w"], b["d"], b["h"]
    for fl in range(2, 8):
        fy = fl * (h / 8.0) - 0.95
        L.box(cx, cz + d * 0.5 + 0.52, w + 0.5, 0.78, fy, fy + 0.26, "Metal_Silver",
              skip_bottom=False, skip_faces=("north", "east", "west"), bottom_ao=L.AO_SOFFIT)
        L.box(cx - w * 0.5 - 0.52, cz, 0.78, d + 0.5, fy, fy + 0.26, "Metal_Silver",
              skip_bottom=False, skip_faces=("east", "north", "south"), bottom_ao=L.AO_SOFFIT)
        L.box(cx + w * 0.5 + 0.52, cz, 0.78, d + 0.5, fy, fy + 0.26, "Metal_Silver",
              skip_bottom=False, skip_faces=("west", "north", "south"), bottom_ao=L.AO_SOFFIT)
    L.cylinder(cx + w * 0.5 - 1.5, cz - d * 0.5 + 1.5, 3.6, 3.6, 0.0, h + 2.8, 8, "Glass_Teal", ao_tag=L.AO_CAVITY)
    L.cylinder(cx + w * 0.5 - 1.5, cz - d * 0.5 + 1.5, 3.9, 3.9, h + 2.6, h + 3.2, 8, "Metal_Dark")
    L.plane_rect(cx, cz - 7.0, 27.6, 19.6, QSTEP, "Concrete_Mid", ao_tag=L.AO_TERRAIN)
    add_entrance_vestibule(L, cx, cz + 3.0, span=9.6, depth=1.2, h=4.2,
                           face="north", frame_mat="Metal_Dark", glass_mat="Glass_Teal", steps=2)
    add_entrance_canopy(L, cx, cz + 1.2, 16.0, 4.0, 5.2, "Metal_Silver", "Metal_Dark", 4.75)


def build_library(L, b):
    """圖書館 (5F 21.5m): entrance colonnade & vestibule, deeper sunshades, recessed curtain wall, skylight."""
    cx, cz, w, d, h = b["x"], b["z"], b["w"], b["d"], b["h"]
    add_facade_bands(L, cx, cz, w, d, 0.0, h, "Concrete_Light", "Concrete_Mid", "Glass_Teal",
                     floors=5, band_h=0.72, sunshades=True, sunshade_mat="Concrete_Light")
    add_entrance_vestibule(L, cx, cz + d * 0.5, span=14.0, depth=1.4, h=4.5,
                           face="south", frame_mat="Metal_Dark", glass_mat="Glass_Teal", steps=3)
    add_entrance_canopy(L, cx, cz + d * 0.5 + 3.0, 26.0, 6.0, 6.0, "Concrete_Light", "Concrete_Mid", 5.55)
    for k in (-10, -5, 0, 5, 10):
        L.box(cx + k, cz + d * 0.5 + 5.2, 0.85, 0.85, 0.0, 5.55, "Concrete_Light", skip_bottom=True, skip_top=True)
    L.parapet_cap(cx, cz, w + 0.6, d + 0.6, h, 1.0, 0.75, "Concrete_Light", "Metal_Dark", 0.22)
    L.box(cx, cz - 3.0, 24.0, 12.0, h, h + 2.4, "Glass_Teal", skip_bottom=True, ao_tag=L.AO_CAVITY)
    L.box(cx, cz - 3.0, 24.6, 12.6, h + 2.2, h + 2.8, "Metal_Dark", skip_bottom=False, bottom_ao=L.AO_SOFFIT)
    L.box(cx + 18.0, cz + 8.0, 10.0, 8.0, h, h + 3.0, "Concrete_Mid", skip_bottom=True)


def build_qiu_hall(L, b):
    """丘逢甲紀念館 (14.5m): ceremonial auditorium colonnade, pitched roof fascia, 鷹揚廣場 plinth."""
    cx, cz, w, d, h = b["x"], b["z"], b["w"], b["d"], b["h"]
    L.box(cx, cz, w + 7.0, d + 7.0, 0.0, 0.55, "Concrete_Mid", skip_bottom=True, top_ao=L.AO_ROOF)
    add_facade_bands(L, cx, cz, w, d, 0.55, h, "Tile_Sandstone", "Concrete_Light", "Glass_Blue", floors=3, band_h=0.9)
    for k in range(7):
        px = cx - 18 + k * 6.0
        L.box(px, cz - d * 0.5 - 2.0, 1.05, 1.05, 0.55, h - 1.2, "Concrete_Light", skip_bottom=True, skip_top=True)
    L.box(cx, cz - d * 0.5 - 1.6, 40.0, 4.2, h - 1.2, h + 0.4, "Concrete_Light",
          skip_bottom=False, bottom_ao=L.AO_SOFFIT)
    L.pitched_roof(cx, cz, w, d, h, h + 4.4, "Metal_Dark", along_x=True, overhang=1.2, soffit=True, soffit_mat="Concrete_Mid")


def build_business_bldg(L, b):
    """商學大樓 (12F 45m): 2F podium, vestibule, vertical fin curtain wall, setback tier, crown cap."""
    cx, cz, w, d, h = b["x"], b["z"], b["w"], b["d"], b["h"]
    L.box(cx, cz, w, d, 0.0, 8.2, "Concrete_Light", skip_bottom=True, top_ao=L.AO_ROOF)
    L.box(cx, cz, w - 1.0, d - 1.0, 0.4, 7.6, "Glass_Blue",
          skip_bottom=True, skip_top=True, ao_tag=L.AO_CAVITY)
    add_entrance_vestibule(L, cx - w * 0.5, cz, span=11.0, depth=1.2, h=4.8,
                           face="west", frame_mat="Metal_Dark", glass_mat="Glass_Teal", steps=2)
    add_entrance_canopy(L, cx - w * 0.5 - 2.6, cz, 5.2, 16.0, 6.4, "Metal_Silver", "Metal_Dark", 5.95)
    L.box(cx, cz, w - 2.4, d - 2.4, 8.2, h - 6.0, "Glass_Blue",
          skip_bottom=True, skip_top=True, ao_tag=L.AO_CAVITY)
    for fl in range(1, 10):
        fy = 8.2 + fl * ((h - 14.2) / 10.0)
        L.box(cx, cz, w - 1.3, d - 1.3, fy - 0.38, fy, "Metal_Silver",
              skip_bottom=False, skip_top=False, bottom_ao=L.AO_SOFFIT, top_ao=L.AO_ROOF)
    for i in range(12):
        fx = cx - (w - 3.0) * 0.5 + (i / 11.0) * (w - 3.0)
        L.box(fx, cz + (d - 2.0) * 0.5, 0.28, 0.65, 8.2, h - 6.0, "Metal_Silver",
              skip_bottom=True, skip_top=True, skip_faces=("north",))
        L.box(fx, cz - (d - 2.0) * 0.5, 0.28, 0.65, 8.2, h - 6.0, "Metal_Silver",
              skip_bottom=True, skip_top=True, skip_faces=("south",))
    L.box(cx, cz, w - 6.8, d - 6.8, h - 6.0, h, "Glass_Teal", skip_bottom=True, ao_tag=L.AO_CAVITY)
    L.parapet_cap(cx, cz, w - 6.2, d - 6.2, h, 2.2, 0.9, "Metal_Dark", "Metal_Silver", 0.24)
    L.box(cx, cz, w - 18.0, d - 14.0, h, h + 3.2, "Concrete_Mid", skip_bottom=True)


def build_xuesi_hall(L, b):
    """學思樓 (L-shape stepped 36.5/28.0/20.0m): recessed window bands, sunshades, balconies, parapet caps."""
    for p in b["computedParts"]:
        h = p["y1"] - p["y0"]
        floors = max(4, round(h / 4.2))
        add_facade_bands(L, p["x"], p["z"], p["w"], p["d"], p["y0"], p["y1"],
                         "Concrete_Light", "Concrete_Mid", "Glass_Blue", floors=floors,
                         band_h=0.55, sunshades=True, sunshade_mat="Concrete_Mid")
        L.parapet_cap(p["x"], p["z"], p["w"] + 0.4, p["d"] + 0.4, p["y1"], 0.95, 0.6, "Concrete_Light", "Metal_Dark", 0.18)
    for by in (12, 18, 24, 30):
        L.box(-128.0, -214.0, 4.2, 3.8, by, by + 0.45, "Concrete_Light",
              skip_bottom=False, bottom_ao=L.AO_SOFFIT)
        L.parapet_rim(-128.0, -214.0, 4.2, 3.8, by + 0.45, 0.95, 0.18, "Metal_Dark")


def build_landmarks_primary(L, data):
    builders = {
        "virtuosi": build_virtuosi_hall,
        "renyan": build_renyan_bldg,
        "zhongqin": build_zhongqin_hall,
        "aero": build_aero_bldg,
        "library": build_library,
        "qiu": build_qiu_hall,
        "business": build_business_bldg,
        "xuesi": build_xuesi_hall,
    }
    for b in data["buildings"]:
        fn = builders.get(b["id"])
        if fn:
            fn(L, b)


def build_buildings_academic(L, data):
    primary_ids = {"virtuosi", "renyan", "zhongqin", "aero", "library", "qiu", "business", "xuesi", "gym"}
    style_map = {
        "white": ("Concrete_Light", "Concrete_Mid", "Glass_Blue"),
        "tile": ("Tile_Sandstone", "Concrete_Light", "Glass_Blue"),
        "brick": ("Brick_Burgundy", "Concrete_Light", "Glass_Blue"),
        "glass": ("Metal_Dark", "Concrete_Light", "Glass_Blue"),
        "concrete": ("Concrete_Mid", "Concrete_Light", "Glass_Blue"),
        "sport": ("Concrete_Light", "Metal_Dark", "Glass_Blue"),
    }
    sunshade_ids = {"adb", "adb2", "engineering", "eecs", "language", "humanities", "ece", "civil", "science"}
    for b in data["buildings"]:
        if b["id"] in primary_ids:
            continue
        wall_m, trim_m, glass_m = style_map.get(b["style"], style_map["concrete"])
        parts = b["computedParts"]
        if b["id"] == "guesthouse":
            # 第一招待所: charming pitched terracotta roof cottage with overhanging eaves & front porch posts!
            cx, cz, w, d, h = b["x"], b["z"], b["w"], b["d"], b["h"]
            add_facade_bands(L, cx, cz, w, d, 0.0, h - 1.4, "Concrete_Light", "Tile_Sandstone", "Glass_Blue", floors=1, band_h=0.45)
            L.pitched_roof(cx, cz, w, d, h - 1.4, h + 1.85, "Terracotta_Roof",
                           along_x=True, overhang=1.18, soffit=True, soffit_mat="Hinoki_Wood")
            # Fascia edge trim under eaves
            L.box(cx, cz, w + 2.36, d + 2.36, h - 1.56, h - 1.40, "Hinoki_Wood", skip_bottom=True, skip_top=True)
            # Front south porch terrace step, wood deck overhang, 4 porch posts & recessed door frame
            L.box(cx, cz + d * 0.5 + 1.15, 11.2, 2.3, 0.0, 0.28, "Tile_Sandstone", skip_bottom=True, top_ao=L.AO_ROOF)
            L.box(cx, cz + d * 0.5 + 1.25, 11.4, 2.5, h - 1.85, h - 1.56, "Terracotta_Roof",
                  skip_bottom=False, bottom_ao=L.AO_SOFFIT, top_ao=L.AO_ROOF)
            for px in (-4.8, -1.6, 1.6, 4.8):
                L.box(cx + px, cz + d * 0.5 + 2.15, 0.26, 0.26, 0.28, h - 1.85, "Hinoki_Wood",
                      skip_bottom=True, skip_top=True)
            add_entrance_vestibule(L, cx, cz + d * 0.5, span=2.8, depth=0.35, h=2.6,
                                   face="south", frame_mat="Hinoki_Wood", glass_mat="Glass_Blue", steps=1)
            continue

        use_sunshades = b["id"] in sunshade_ids
        for p in parts:
            h = p["y1"] - p["y0"]
            floors = max(2, round(h / 4.0))
            add_facade_bands(L, p["x"], p["z"], p["w"], p["d"], p["y0"], p["y1"],
                             wall_m, trim_m, glass_m, floors=floors, band_h=0.52,
                             sunshades=use_sunshades, sunshade_mat=trim_m,
                             sunshade_faces=("south",))
            if h >= 10:
                L.parapet_cap(p["x"], p["z"], p["w"] + 0.3, p["d"] + 0.3, p["y1"], 0.85, 0.55,
                              wall_m, trim_m, 0.16)
            if p["w"] >= 30 and p["d"] >= 18 and h >= 14:
                L.box(p["x"] - p["w"] * 0.24, p["z"], 6.0, 5.0, p["y1"], p["y1"] + 2.6,
                      "Concrete_Mid", skip_bottom=True)

        if b["id"] == "engineering":
            L.plane_rect(b["x"], b["z"], b["courtW"], b["courtD"], QSTEP, "Concrete_Mid", ao_tag=L.AO_TERRAIN)
            add_entrance_canopy(L, b["x"], b["z"] + b["d"] * 0.5 + 1.8, 12.0, 3.6, 4.6,
                                "Concrete_Light", "Tile_Sandstone", 4.15)
        elif b["id"] == "recreation":
            cx, cz, w, d, h = b["x"], b["z"], b["w"], b["d"], b["h"]
            for fy in (5.0, 7.8, 10.6, 13.4):
                L.box(cx, cz + d * 0.5 + 0.35, w + 0.5, 0.45, fy, fy + 0.55, "Metal_Dark",
                      skip_bottom=False, skip_faces=("north",), bottom_ao=L.AO_SOFFIT)
                L.box(cx, cz - d * 0.5 - 0.35, w + 0.5, 0.45, fy, fy + 0.55, "Metal_Dark",
                      skip_bottom=False, skip_faces=("south",), bottom_ao=L.AO_SOFFIT)
        elif b["id"] in sunshade_ids:
            add_entrance_canopy(L, b["x"], b["z"] + b["d"] * 0.5 + 1.6, min(14.0, b["w"] * 0.35), 3.2, 4.5,
                                trim_m, "Metal_Dark", 4.05)


def build_sports_structures(L, data):
    # 體育館 Gymnasium: vaulted barrel steel roof with ribs, clerestory glazing & buttress piers
    gym = next((b for b in data["buildings"] if b["id"] == "gym"), None)
    if gym:
        cx, cz, w, d, h = gym["x"], gym["z"], gym["w"], gym["d"], gym["h"]
        base_h = h - 3.5
        L.box(cx, cz, w, d, 0.0, base_h - 4.2, "Concrete_Light", skip_bottom=True)
        L.box(cx, cz, w - 0.9, d - 0.9, base_h - 4.2, base_h, "Glass_Blue",
              skip_bottom=True, skip_top=True, ao_tag=L.AO_CAVITY)
        for i in range(9):
            px = cx - w * 0.5 + 3.0 + (i / 8.0) * (w - 6.0)
            for sz, bs in ((-1, "south"), (1, "north")):
                L.box(px, cz + sz * (d * 0.5 + 0.9), 1.4, 2.0, 0.0, base_h, "Concrete_Light",
                      skip_bottom=True, skip_faces=(bs,))
        segs = 14
        arch_r = d * 0.5 + 1.2
        arch_rise = 8.4
        x0, x1 = cx - w * 0.5 - 0.8, cx + w * 0.5 + 0.8
        by_center = -cz
        prev_pts = None
        for i in range(segs + 1):
            a = (i / segs) * math.pi
            by = by_center - math.cos(a) * arch_r
            bz = base_h + math.sin(a) * arch_rise
            curr = ((x0, by, bz), (x1, by, bz))
            if prev_pts:
                L.quad(prev_pts[0], curr[0], curr[1], prev_pts[1], "Metal_Silver", smooth=True, ao_tag=L.AO_ROOF)
            prev_pts = curr
        for gx, rev in ((x0, True), (x1, False)):
            pts = [(gx, by_center - math.cos(i / segs * math.pi) * arch_r,
                    base_h + math.sin(i / segs * math.pi) * arch_rise) for i in range(segs + 1)]
            L.ngon(list(reversed(pts)) if rev else pts, "Concrete_Light")
        for i in range(7):
            rx = cx - w * 0.5 + 3.0 + (i / 6.0) * (w - 6.0)
            prev_r = None
            for k in range(segs + 1):
                a = (k / segs) * math.pi
                by = by_center - math.cos(a) * (arch_r + 0.35)
                bz = base_h + math.sin(a) * (arch_rise + 0.45)
                c_pt = ((rx - 0.45, by, bz), (rx + 0.45, by, bz))
                if prev_r:
                    L.quad(prev_r[0], c_pt[0], c_pt[1], prev_r[1], "Metal_Dark", smooth=True, ao_tag=L.AO_ROOF)
                prev_r = c_pt

    # 司令台看台 Covered Grandstand (fly-under clear y < 8.0)
    g = data["grandstand"]
    back = g["x"] - g["depth"] * 0.5
    front = g["x"] + g["depth"] * 0.5
    tier_d = g["depth"] / (g["tiers"] + 1)
    for k in range(g["tiers"]):
        tx0 = back
        tx1 = front - tier_d * (k + 1)
        top = g["tierRise"] * (k + 1)
        L.box((tx0 + tx1) * 0.5, g["z"], tx1 - tx0, g["length"], 0.0, top, "Concrete_Light", skip_bottom=True)
        L.box(tx1 - 0.45, g["z"], 0.65, g["length"] - 0.8, top, top + 0.22, "Seat_Blue", skip_bottom=True)
    L.box(back + 0.3, g["z"], 0.65, g["length"], 0.0, g["canopyY0"], "Concrete_Light", skip_bottom=True)
    for i in range(7):
        pz = g["z"] - g["length"] * 0.48 + (i / 6.0) * (g["length"] * 0.96)
        L.box(back + 0.9, pz, 0.55, 0.55, 0.0, g["canopyY0"], "Metal_Dark", skip_bottom=True)
    L.box(back + 2.4, g["z"], 4.4, 14.0, g["canopyY1"], g["canopyY1"] + 2.6, "Concrete_Light", skip_bottom=True)
    L.box(back + 4.55, g["z"], 0.22, 11.5, g["canopyY1"] + 0.6, g["canopyY1"] + 2.1,
          "Glass_Blue", skip_bottom=True, skip_top=True, skip_faces=("west",), ao_tag=L.AO_CAVITY)
    cx0 = back
    cx1 = front + g["canopyOverhang"]
    L.box((cx0 + cx1) * 0.5, g["z"], cx1 - cx0, g["length"] + 2.0, g["canopyY0"], g["canopyY1"],
          "Metal_Dark", skip_bottom=False, bottom_ao=L.AO_SOFFIT, top_ao=L.AO_ROOF)
    for i in range(9):
        tz = g["z"] - g["length"] * 0.48 + (i / 8.0) * (g["length"] * 0.96)
        L.box((cx0 + cx1) * 0.5, tz, cx1 - cx0 - 0.6, 0.28, g["canopyY0"] - 0.22, g["canopyY0"],
              "Metal_Silver", skip_bottom=False, skip_top=True, bottom_ao=L.AO_SOFFIT)

    # 4×24m Floodlight towers aimed toward track center
    trk = data["track"]
    for fl in data["floodlights"]:
        fx, fz, fh = fl["x"], fl["z"], fl["h"]
        L.cylinder(fx, fz, 0.95, 0.85, 0.0, 0.65, 8, "Concrete_Light")
        L.cylinder(fx, fz, 0.50, 0.26, 0.65, fh, 8, "Metal_Silver")
        dx, dz = trk["x"] - fx, trk["z"] - fz
        ln = math.hypot(dx, dz) or 1.0
        ux, uz = dx / ln, dz / ln
        L.rotated_box_oriented(fx, fh + 0.2, fz, ux, 0.0, uz, 5.8, 0.35, 1.3, "Metal_Dark")
        L.rotated_box_oriented(fx, fh + 1.8, fz, ux, -0.25, uz, 5.4, 3.0, 0.85, "Metal_Dark")
        L.rotated_box_oriented(fx + ux * 0.46, fh + 1.7, fz + uz * 0.46, ux, -0.25, uz, 4.6, 2.3, 0.14,
                               "Lamp_Emissive", ao_tag=L.AO_BRIGHT)

    # 50m Pool deck & raised perimeter coping curb (inner floor at 2*QSTEP < poolWater 0.16)
    pl = data["pool"]
    px, pz, pw, pd = pl["x"], pl["z"], pl["w"], pl["d"]
    L.parapet_rim(px, pz, pw + 8.0, pd + 8.0, 0.0, 0.22, 1.2, "Concrete_Light")
    L.parapet_rim(px, pz, pw + 5.6, pd + 5.6, 0.0, 0.12, 2.8, "Concrete_Light")
    L.plane_rect(px, pz, pw, pd, 2 * QSTEP, "Concrete_Light", ao_tag=L.AO_TERRAIN)

    # 4 Campus Gates (正門 / 東門 / 南門 / 北門)
    for gt in data["gates"]:
        yaw = math.radians(gt["yawDeg"])
        c, s = math.cos(yaw), math.sin(yaw)
        off = gt["span"] * 0.5 + gt["pillar"] * 0.5
        for side in (-1, 1):
            lx = side * off
            gx = gt["x"] + c * lx
            gz = gt["z"] - s * lx
            L.rotated_box(gx, gz, gt["pillar"] + 0.5, gt["pillar"] + 0.5, 0.0, 0.9, yaw, "Concrete_Light")
            L.rotated_box(gx, gz, gt["pillar"], gt["pillar"], 0.9, gt["h"] - gt["beamH"], yaw, "Concrete_Light")
            L.rotated_box(gx, gz, gt["pillar"] + 0.35, gt["pillar"] + 0.35, gt["h"] - gt["beamH"], gt["h"] + 0.2, yaw, "Concrete_Light")
        L.rotated_box(gt["x"], gt["z"], off * 2 + gt["pillar"], gt["pillar"] * 0.9,
                      gt["h"] - gt["beamH"], gt["h"], yaw, "Brick_Burgundy", skip_bottom=False)
        L.rotated_box(gt["x"], gt["z"], off * 2 + gt["pillar"] + 1.2, gt["pillar"] * 1.25,
                      gt["h"], gt["h"] + 0.35, yaw, "Concrete_Light", skip_bottom=False)
        if gt["id"] == "gateMain":
            L.box(-136.0, 89.2, 4.2, 3.6, 0.0, 3.0, "Concrete_Light", skip_bottom=True)
            L.box(-136.0, 89.2, 4.8, 4.2, 3.0, 3.35, "Brick_Burgundy", skip_bottom=False)
            L.box(-133.85, 89.2, 0.18, 2.2, 1.1, 2.3, "Glass_Blue",
                  skip_bottom=True, skip_top=True, skip_faces=("west",), ao_tag=L.AO_CAVITY)


def build_detail_tier1(L, data):
    """Fine rooftop HVAC, solar PV arrays, crosswalk zebra stripes, soccer goals, hoops, 學思園 pavilion."""
    solar_ids = {"library", "eecs", "engineering", "civil", "science", "ihub", "adb"}
    for b in data["buildings"]:
        if b["id"] in ("virtuosi", "gym", "guesthouse", "qiu"):
            continue
        for p in b["computedParts"]:
            y1 = p["y1"]
            if p["w"] >= 26 and p["d"] >= 16 and y1 >= 11.5:
                L.box(p["x"] + p["w"] * 0.18, p["z"] - p["d"] * 0.16, 4.2, 2.8, y1, y1 + 1.85, "Concrete_Mid", skip_bottom=True)
                L.cylinder(p["x"] + p["w"] * 0.18, p["z"] - p["d"] * 0.16, 1.05, 1.05, y1 + 1.85, y1 + 2.08, 6, "Metal_Dark")
            if b["id"] in solar_ids and p["w"] >= 28 and p["d"] >= 16:
                rows = 2
                cols = max(2, int((p["w"] - 14) / 8.0))
                for r in range(rows):
                    for col in range(cols):
                        sx = p["x"] - p["w"] * 0.28 + col * 7.2
                        sz = p["z"] + (r - 0.5) * 4.6 + 2.5
                        if abs(sx - p["x"]) > p["w"] * 0.36 or abs(sz - p["z"]) > p["d"] * 0.36:
                            continue
                        L.box(sx, sz, 4.6, 0.25, y1, y1 + 0.55, "Metal_Dark",
                              skip_bottom=True, skip_top=True, skip_faces=("east", "west"))
                        # Crisp tilted flat solar panel quad facing South + Up (verified CCW normal)
                        c_pt = Vector(t2b(sx, y1 + 0.85, sz))
                        # South edge (lower, +Z_three = -Y_bl), North edge (higher, -Z_three = +Y_bl)
                        fwd = Vector((0.0, 0.95, 0.32)).normalized()
                        right = Vector((1.0, 0.0, 0.0))
                        hx, hz = 2.4, 1.1
                        q0 = tuple(c_pt - right * hx - fwd * hz)
                        q1 = tuple(c_pt + right * hx - fwd * hz)
                        q2 = tuple(c_pt + right * hx + fwd * hz)
                        q3 = tuple(c_pt - right * hx + fwd * hz)
                        L.quad(q0, q1, q2, q3, "Solar_PV", ao_tag=L.AO_ROOF)
                        L.quad(q3, q2, q1, q0, "Metal_Dark", ao_tag=L.AO_SOFFIT)

    # Crosswalk zebra stripes strictly one QSTEP above Asphalt roads (2*QSTEP > 1*QSTEP)
    y_mark = 2 * QSTEP

    def crosswalk_x(cx, cz, width, n=5):
        for i in range(n):
            off = -width * 0.42 + (i / (n - 1)) * (width * 0.84)
            L.plane_rect(cx + off, cz, 0.78, 3.2, y_mark, "Marking_White", ao_tag=L.AO_BRIGHT)

    def crosswalk_z(cx, cz, width, n=5):
        for i in range(n):
            off = -width * 0.42 + (i / (n - 1)) * (width * 0.84)
            L.plane_rect(cx, cz + off, 3.2, 0.78, y_mark, "Marking_White", ao_tag=L.AO_BRIGHT)

    crosswalk_z(-169.5, 75, 11)
    crosswalk_z(-150.5, 75, 11)
    crosswalk_x(-160, 65.5, 11)
    crosswalk_x(-160, 84.5, 11)
    crosswalk_x(-160, 209.5, 11)
    crosswalk_x(-160, 226.5, 11)
    crosswalk_x(-160, -286.5, 11)
    crosswalk_x(-160, -303.5, 11)
    crosswalk_z(262.5, 54, 13)
    crosswalk_x(275, 208.5, 17, n=7)
    crosswalk_x(275, -286.5, 17, n=7)

    for z in range(-340, 340, 22):
        if abs(z - 75) > 14 and abs(z - 218) > 14 and abs(z + 295) > 14:
            L.plane_rect(-160, z, 0.28, 5.5, y_mark, "Marking_White", ao_tag=L.AO_BRIGHT)
        if abs(z - 54) > 14 and abs(z - 218) > 14 and abs(z + 295) > 14:
            L.plane_rect(275 - 5.2, z, 0.26, 5.5, y_mark, "Marking_White", ao_tag=L.AO_BRIGHT)
            L.plane_rect(275 + 5.2, z, 0.26, 5.5, y_mark, "Marking_White", ao_tag=L.AO_BRIGHT)

    # Soccer goals on the 400m track infield
    trk = data["track"]
    for sz in (trk["z"] - 40.0, trk["z"] + 40.0):
        L.box(trk["x"] - 3.66, sz, 0.16, 0.16, 0.05, 2.49, "Marking_White", skip_bottom=True)
        L.box(trk["x"] + 3.66, sz, 0.16, 0.16, 0.05, 2.49, "Marking_White", skip_bottom=True)
        L.box(trk["x"], sz, 7.48, 0.16, 2.34, 2.50, "Marking_White", skip_bottom=False)
        back_z = sz - 1.6 if sz < trk["z"] else sz + 1.6
        for sx in (-3.66, 3.66):
            L.box(trk["x"] + sx, (sz + back_z) * 0.5, 0.10, 1.6, 0.05, 0.18, "Metal_Dark", skip_bottom=True)
            L.box(trk["x"] + sx, back_z, 0.10, 0.10, 0.05, 1.85, "Metal_Dark", skip_bottom=True)

    # Basketball hoops along court dividers
    for hz in (-162, -138, -112, -88):
        for hx, dir_x in ((64.5, 1.0), (95.5, -1.0)):
            L.box(hx, hz, 0.22, 0.22, 0.05, 3.4, "Metal_Dark", skip_bottom=True)
            L.box(hx + dir_x * 0.9, hz, 0.14, 1.8, 2.85, 3.9, "Marking_White", skip_bottom=False)
            L.box(hx + dir_x * 1.25, hz, 0.55, 0.55, 2.98, 3.08, "Metal_Dark", skip_bottom=False)

    # 學思園 traditional wooden pavilion
    pvx, pvz = -99.5, -201.0
    L.box(pvx, pvz, 5.2, 5.2, 0.0, 0.35, "Concrete_Mid", skip_bottom=True)
    for sx in (-1, 1):
        for sz in (-1, 1):
            L.box(pvx + sx * 1.9, pvz + sz * 1.9, 0.30, 0.30, 0.35, 3.3, "Hinoki_Wood", skip_bottom=True, skip_top=True)
    r_hw = 3.6
    p0 = t2b(pvx - r_hw, 3.15, pvz + r_hw)
    p1 = t2b(pvx + r_hw, 3.15, pvz + r_hw)
    p2 = t2b(pvx + r_hw, 3.15, pvz - r_hw)
    p3 = t2b(pvx - r_hw, 3.15, pvz - r_hw)
    apex = t2b(pvx, 5.2, pvz)
    L.tri(p0, p1, apex, "Hinoki_Wood", ao_tag=L.AO_ROOF)
    L.tri(p1, p2, apex, "Hinoki_Wood", ao_tag=L.AO_ROOF)
    L.tri(p2, p3, apex, "Hinoki_Wood", ao_tag=L.AO_ROOF)
    L.tri(p3, p0, apex, "Hinoki_Wood", ao_tag=L.AO_ROOF)
    L.quad(p3, p2, p1, p0, "Hinoki_Wood", ao_tag=L.AO_SOFFIT)


def build_context_tier2(L, data):
    """Fengjia Night Market 騎樓 arcades/awnings along 文華路 + unified Xitun city blocks."""
    rand = random.Random(202612)
    for i, cb in enumerate(data["cityBlocks"]):
        mat = "City_Light" if cb["tint"] < 0.55 else "City_Cool"
        x, z, w, d, h = cb["x"], cb["z"], cb["w"], cb["d"], cb["h"]
        near_campus = (abs(x) <= 265 and abs(z) <= 290)
        if near_campus and h >= 12.0 and w >= 10.0 and d >= 10.0:
            L.city_block_with_parapet(x, z, w, d, h, 0.85, 0.5, mat, "Concrete_Mid")
            if rand.random() < 0.35:
                L.box(x + (rand.random() - 0.5) * w * 0.35, z + (rand.random() - 0.5) * d * 0.35,
                      min(5.0, w * 0.32), min(4.2, d * 0.32), h, h + 2.6, "Concrete_Mid", skip_bottom=True)
            if rand.random() < 0.25:
                tx = x + (rand.random() - 0.5) * w * 0.45
                tz = z + (rand.random() - 0.5) * d * 0.45
                L.cylinder(tx, tz, 0.85, 0.85, h, h + 1.9, 6, "Concrete_Mid")
        else:
            L.box(x, z, w, d, 0.0, h, mat, skip_bottom=True, top_ao=L.AO_ROOF)

        east_edge = x + w * 0.5
        if -178.0 <= east_edge <= -166.0 and -265.0 <= z <= 210.0:
            aw_mat = "Awning_Night" if (i % 2 == 0) else "Awning_Sage"
            L.box(east_edge + 1.35, z, 2.7, d - 0.4, 3.6, 4.15, "Concrete_Mid",
                  skip_bottom=False, skip_faces=("west",), bottom_ao=L.AO_SOFFIT)
            for cz_off in (-d * 0.38, d * 0.38):
                L.box(east_edge + 2.45, z + cz_off, 0.45, 0.45, 0.0, 3.6, "Concrete_Mid",
                      skip_bottom=True, skip_top=True)
            # Single sloped awning quad pair facing East (+X) + Up (+Z_bl)
            ctr = Vector(t2b(east_edge + 2.95, 3.15, z))
            fwd = Vector((0.92, 0.0, -0.39)).normalized()
            right = Vector((0.0, 1.0, 0.0))
            hx, hz = (d - 1.2) * 0.5, 0.9
            q0 = tuple(ctr - right * hx - fwd * hz)
            q1 = tuple(ctr + right * hx - fwd * hz)
            q2 = tuple(ctr + right * hx + fwd * hz)
            q3 = tuple(ctr - right * hx + fwd * hz)
            L.quad(q0, q3, q2, q1, aw_mat, ao_tag=L.AO_ROOF)
            L.quad(q1, q2, q3, q0, aw_mat, ao_tag=L.AO_SOFFIT)


# ---------------------------------------------------------------------------
# 6. GLB KHR_mesh_quantization + Deduplication + gzip -9 + Verification
# ---------------------------------------------------------------------------
_COMP_DTYPE = {
    5120: np.int8,
    5121: np.uint8,
    5122: np.int16,
    5123: np.uint16,
    5125: np.uint32,
    5126: np.float32,
}
_TYPE_COUNT = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def _read_accessor(doc, bin_bytes, acc_idx):
    acc = doc["accessors"][acc_idx]
    bv = doc["bufferViews"][acc["bufferView"]]
    dt = _COMP_DTYPE[acc["componentType"]]
    ncomp = _TYPE_COUNT[acc["type"]]
    count = acc["count"]
    elem_size = np.dtype(dt).itemsize * ncomp
    stride = bv.get("byteStride", elem_size)
    offset = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    if stride == elem_size:
        arr = np.frombuffer(bin_bytes, dtype=dt, count=count * ncomp, offset=offset).reshape(count, ncomp)
    else:
        raw = np.frombuffer(bin_bytes, dtype=np.uint8, count=count * stride, offset=offset).reshape(count, stride)
        arr = np.frombuffer(raw[:, :elem_size].tobytes(), dtype=dt).reshape(count, ncomp)
    arr = arr.copy()
    if acc.get("normalized"):
        if acc["componentType"] == 5121:
            return arr.astype(np.float32) / 255.0
        if acc["componentType"] == 5123:
            return arr.astype(np.float32) / 65535.0
        if acc["componentType"] == 5122:
            return np.maximum(arr.astype(np.float32) / 32767.0, -1.0)
        if acc["componentType"] == 5120:
            return np.maximum(arr.astype(np.float32) / 127.0, -1.0)
    return arr


def _tri_aabb_overlap_batch(tris, box_min, box_max):
    """Exact vectorized SAT test: returns count of triangles intersecting AABB [box_min, box_max]."""
    center = 0.5 * (box_min + box_max)
    half = 0.5 * (box_max - box_min)
    t = tris - center[None, None, :]
    v0, v1, v2 = t[:, 0, :], t[:, 1, :], t[:, 2, :]

    # Quick AABB reject
    tmin = np.minimum(np.minimum(v0, v1), v2)
    tmax = np.maximum(np.maximum(v0, v1), v2)
    mask = np.all(tmin <= half[None, :], axis=1) & np.all(tmax >= -half[None, :], axis=1)
    if not np.any(mask):
        return 0
    v0, v1, v2 = v0[mask], v1[mask], v2[mask]

    e0, e1, e2 = v1 - v0, v2 - v1, v0 - v2
    # Triangle normal axis
    n = np.cross(e0, v2 - v0)
    r = np.sum(half[None, :] * np.abs(n), axis=1)
    d = np.sum(n * v0, axis=1)
    mask2 = np.abs(d) <= r
    if not np.any(mask2):
        return 0
    v0, v1, v2 = v0[mask2], v1[mask2], v2[mask2]
    e0, e1, e2 = e0[mask2], e1[mask2], e2[mask2]

    # 9 edge x world-axis cross products
    axes_e = (e0, e1, e2)
    alive = np.ones(len(v0), dtype=bool)
    for e in axes_e:
        ex, ey, ez = np.abs(e[:, 0]), np.abs(e[:, 1]), np.abs(e[:, 2])
        # axis = (1,0,0) x e = (0, -ez, ey)
        for ax in (
            np.stack([np.zeros_like(ez), -e[:, 2], e[:, 1]], axis=1),
            np.stack([e[:, 2], np.zeros_like(ez), -e[:, 0]], axis=1),
            np.stack([-e[:, 1], e[:, 0], np.zeros_like(ez)], axis=1),
        ):
            p0 = np.sum(v0 * ax, axis=1)
            p1 = np.sum(v1 * ax, axis=1)
            p2 = np.sum(v2 * ax, axis=1)
            rr = np.sum(half[None, :] * np.abs(ax), axis=1)
            lo = np.minimum(np.minimum(p0, p1), p2)
            hi = np.maximum(np.maximum(p0, p1), p2)
            alive &= (lo <= rr) & (hi >= -rr)
            if not np.any(alive):
                return 0
    return int(np.sum(alive))


def _pack_glb_bytes(doc, bin_buf):
    json_bytes = json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    json_pad = (-len(json_bytes)) % 4
    if json_pad:
        json_bytes += b" " * json_pad
    bin_pad = (-len(bin_buf)) % 4
    if bin_pad:
        bin_buf = bin_buf + (b"\x00" * bin_pad)
    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_buf)
    header = struct.pack("<III", 0x46546C67, 2, total_len)
    j_hdr = struct.pack("<II", len(json_bytes), 0x4E4F534A)
    b_hdr = struct.pack("<II", len(bin_buf), 0x004E4942)
    return header + j_hdr + json_bytes + b_hdr + bin_buf


def quantize_and_compress_glb(raw_path, out_glb, out_gz, sort_verts=True):
    with open(raw_path, "rb") as f:
        magic, version, length = struct.unpack("<III", f.read(12))
        assert magic == 0x46546C67 and version == 2
        j_len, j_type = struct.unpack("<II", f.read(8))
        assert j_type == 0x4E4F534A
        doc = json.loads(f.read(j_len).decode("utf-8"))
        b_len, b_type = struct.unpack("<II", f.read(8))
        assert b_type == 0x004E4942
        bin_in = f.read(b_len)

    # 1. Compute global uniform scale S over all POSITION accessors
    max_abs = 0.0
    for mesh in doc["meshes"]:
        for prim in mesh["primitives"]:
            pos = _read_accessor(doc, bin_in, prim["attributes"]["POSITION"])
            m = float(np.max(np.abs(pos)))
            if m > max_abs:
                max_abs = m
    S = float(math.ceil(max_abs) + 2.0)
    step = S / 32767.0

    # 2. Quantize & deduplicate all primitives in memory first so we can pack
    #    POSITION, NORMAL, COLOR_0, and INDICES into 4 contiguous bufferViews!
    #    (Dramatically shrinks JSON bufferViews metadata AND unlocks cross-primitive gzip LZ77.)
    max_pos_err = 0.0
    total_verts = 0
    total_tris = 0
    col_sum = 0.0
    col_cnt = 0
    col_min = 1.0
    col_max = 0.0
    breezeway_hits = 0
    bw_min = np.array([122.0, 0.2, 45.6], dtype=np.float32)
    bw_max = np.array([258.0, 8.15, 62.4], dtype=np.float32)

    virt_bounds = [[1e9, 1e9, 1e9], [-1e9, -1e9, -1e9]]
    renyan_bounds = [[1e9, 1e9, 1e9], [-1e9, -1e9, -1e9]]

    packed_prims = []

    for mesh in doc["meshes"]:
        mesh_name = mesh.get("name", "")
        for prim in mesh["primitives"]:
            attrs = prim["attributes"]
            pos = _read_accessor(doc, bin_in, attrs["POSITION"]).astype(np.float32)
            nrm = _read_accessor(doc, bin_in, attrs["NORMAL"]).astype(np.float32)
            if "COLOR_0" in attrs:
                col_raw = _read_accessor(doc, bin_in, attrs["COLOR_0"]).astype(np.float32)
                col_rgb = col_raw[:, :3]
            else:
                col_rgb = np.ones((len(pos), 3), dtype=np.float32)

            if "indices" in prim:
                indices = _read_accessor(doc, bin_in, prim["indices"]).reshape(-1).astype(np.int64)
            else:
                indices = np.arange(len(pos), dtype=np.int64)

            # Quantize POSITION -> int16[4] (padding 0)
            pos_q3 = np.clip(np.round((pos / S) * 32767.0), -32767, 32767).astype(np.int16)
            pos_dq = (pos_q3.astype(np.float32) / 32767.0) * S
            err = float(np.max(np.abs(pos_dq - pos))) if len(pos) else 0.0
            if err > max_pos_err:
                max_pos_err = err

            # Re-normalize NORMAL -> int8[4] (padding 0)
            nrm_len = np.linalg.norm(nrm, axis=1, keepdims=True)
            bad = nrm_len[:, 0] < 1e-8
            nrm_unit = np.divide(nrm, np.where(nrm_len < 1e-8, 1.0, nrm_len))
            if np.any(bad):
                nrm_unit[bad] = np.array([0.0, 1.0, 0.0], dtype=np.float32)
            nrm_q3 = np.clip(np.round(nrm_unit * 127.0), -127, 127).astype(np.int8)

            # Quantize COLOR_0 -> uint8[4] (alpha 255)
            col_q3 = np.clip(np.round(col_rgb * 255.0), 0, 255).astype(np.uint8)
            col_q4 = np.empty((len(col_q3), 4), dtype=np.uint8)
            col_q4[:, :3] = col_q3
            col_q4[:, 3] = 255

            # Deduplicate identical (int16[3], int8[3], uint8[4]) tuples
            if sort_verts:
                keys = np.empty(len(pos_q3), dtype=[
                    ("nx", "i1"), ("ny", "i1"), ("nz", "i1"),
                    ("r", "u1"), ("g", "u1"), ("b", "u1"), ("a", "u1"),
                    ("px", "i2"), ("py", "i2"), ("pz", "i2"),
                ])
                keys["nx"], keys["ny"], keys["nz"] = nrm_q3[:, 0], nrm_q3[:, 1], nrm_q3[:, 2]
                keys["r"], keys["g"], keys["b"], keys["a"] = col_q4[:, 0], col_q4[:, 1], col_q4[:, 2], col_q4[:, 3]
                keys["px"], keys["py"], keys["pz"] = pos_q3[:, 0], pos_q3[:, 1], pos_q3[:, 2]
                _, uniq_idx, inv = np.unique(keys, return_index=True, return_inverse=True)
            else:
                packed = np.hstack([
                    pos_q3.view(np.uint8).reshape(len(pos_q3), 6),
                    nrm_q3.view(np.uint8).reshape(len(nrm_q3), 3),
                    col_q4,
                ])
                row_view = np.ascontiguousarray(packed).view(np.dtype((np.void, 13))).ravel()
                _, uniq_idx, inv = np.unique(row_view, return_index=True, return_inverse=True)
                order = np.argsort(uniq_idx)
                remap = np.empty_like(order)
                remap[order] = np.arange(len(order))
                uniq_idx = uniq_idx[order]
                inv = remap[inv]

            u_pos3 = pos_q3[uniq_idx]
            u_nrm3 = nrm_q3[uniq_idx]
            u_col4 = col_q4[uniq_idx]
            new_idx = inv[indices].reshape(-1, 3)

            # Drop degenerate triangles created by quantization/dedup
            valid_tri = (new_idx[:, 0] != new_idx[:, 1]) & (new_idx[:, 1] != new_idx[:, 2]) & (new_idx[:, 0] != new_idx[:, 2])
            new_idx = new_idx[valid_tri]

            # Track AO stats across unique verts
            cf = u_col4[:, :3].astype(np.float64) / 255.0
            col_sum += float(np.sum(cf))
            col_cnt += cf.size
            col_min = min(col_min, float(np.min(cf)))
            col_max = max(col_max, float(np.max(cf)))

            # Post-quantization geometry checks for primary landmarks
            u_pos_world = (u_pos3.astype(np.float32) / 32767.0) * S
            if mesh_name == "FCU_Landmarks_Primary":
                vm = (u_pos_world[:, 0] >= 115) & (u_pos_world[:, 0] <= 265) & (u_pos_world[:, 2] >= 18) & (u_pos_world[:, 2] <= 90)
                if np.any(vm):
                    virt_bounds[0] = np.minimum(virt_bounds[0], u_pos_world[vm].min(axis=0)).tolist()
                    virt_bounds[1] = np.maximum(virt_bounds[1], u_pos_world[vm].max(axis=0)).tolist()
                rm = (u_pos_world[:, 0] >= -76) & (u_pos_world[:, 0] <= -16) & (u_pos_world[:, 2] >= -46) & (u_pos_world[:, 2] <= -12)
                if np.any(rm):
                    renyan_bounds[0] = np.minimum(renyan_bounds[0], u_pos_world[rm].min(axis=0)).tolist()
                    renyan_bounds[1] = np.maximum(renyan_bounds[1], u_pos_world[rm].max(axis=0)).tolist()
                if len(new_idx):
                    breezeway_hits += _tri_aabb_overlap_batch(u_pos_world[new_idx], bw_min, bw_max)

            n_u = len(u_pos3)
            pos_pad = np.zeros((n_u, 4), dtype=np.int16)
            pos_pad[:, :3] = u_pos3
            nrm_pad = np.zeros((n_u, 4), dtype=np.int8)
            nrm_pad[:, :3] = u_nrm3
            if n_u < 65535:
                idx_arr = new_idx.reshape(-1).astype(np.uint16)
                idx_ct = 5123
            else:
                idx_arr = new_idx.reshape(-1).astype(np.uint32)
                idx_ct = 5125

            packed_prims.append((prim, n_u, pos_pad, nrm_pad, u_col4, idx_arr, idx_ct, u_pos3))
            total_verts += n_u
            total_tris += len(new_idx)

    # Assemble 4 contiguous shared bufferViews: POSITION, NORMAL, COLOR_0, INDICES
    pos_buf = bytearray()
    nrm_buf = bytearray()
    col_buf = bytearray()
    idx_buf = bytearray()
    pos_offs, nrm_offs, col_offs, idx_offs = [], [], [], []
    for _, n_u, pos_pad, nrm_pad, u_col4, idx_arr, _, _ in packed_prims:
        pos_offs.append(len(pos_buf))
        pos_buf.extend(pos_pad.tobytes())
        nrm_offs.append(len(nrm_buf))
        nrm_buf.extend(nrm_pad.tobytes())
        col_offs.append(len(col_buf))
        col_buf.extend(u_col4.tobytes())
        pad_i = (-len(idx_buf)) % 4
        if pad_i:
            idx_buf.extend(b"\x00" * pad_i)
        idx_offs.append(len(idx_buf))
        idx_buf.extend(idx_arr.tobytes())

    bin_out = bytearray()
    new_bvs = []
    for buf_part, target, stride in (
        (pos_buf, 34962, 8),
        (nrm_buf, 34962, 4),
        (col_buf, 34962, 4),
        (idx_buf, 34963, None),
    ):
        pad = (-len(bin_out)) % 4
        if pad:
            bin_out.extend(b"\x00" * pad)
        bv = {"buffer": 0, "byteOffset": len(bin_out), "byteLength": len(buf_part), "target": target}
        if stride is not None:
            bv["byteStride"] = stride
        new_bvs.append(bv)
        bin_out.extend(buf_part)

    new_accs = []
    for pi, (prim, n_u, _, _, _, idx_arr, idx_ct, u_pos3) in enumerate(packed_prims):
        pos_acc_i = len(new_accs)
        new_accs.append({
            "bufferView": 0,
            "byteOffset": pos_offs[pi],
            "componentType": 5122,
            "count": n_u,
            "type": "VEC3",
            "normalized": True,
            "min": [int(x) for x in u_pos3.min(axis=0)],
            "max": [int(x) for x in u_pos3.max(axis=0)],
        })
        nrm_acc_i = len(new_accs)
        new_accs.append({
            "bufferView": 1,
            "byteOffset": nrm_offs[pi],
            "componentType": 5120,
            "count": n_u,
            "type": "VEC3",
            "normalized": True,
        })
        col_acc_i = len(new_accs)
        new_accs.append({
            "bufferView": 2,
            "byteOffset": col_offs[pi],
            "componentType": 5121,
            "count": n_u,
            "type": "VEC4",
            "normalized": True,
        })
        idx_acc_i = len(new_accs)
        new_accs.append({
            "bufferView": 3,
            "byteOffset": idx_offs[pi],
            "componentType": idx_ct,
            "count": int(idx_arr.size),
            "type": "SCALAR",
        })
        prim["attributes"] = {
            "POSITION": pos_acc_i,
            "NORMAL": nrm_acc_i,
            "COLOR_0": col_acc_i,
        }
        prim["indices"] = idx_acc_i

    # Round material float precision to 4 decimals (zero visual difference, leaner JSON)
    for mat in doc.get("materials", []):
        pbr = mat.get("pbrMetallicRoughness", {})
        if "baseColorFactor" in pbr:
            pbr["baseColorFactor"] = [round(x, 4) for x in pbr["baseColorFactor"]]
        for k in ("metallicFactor", "roughnessFactor"):
            if k in pbr:
                pbr[k] = round(pbr[k], 4)
        if "emissiveFactor" in mat:
            mat["emissiveFactor"] = [round(x, 4) for x in mat["emissiveFactor"]]
        for ext_name, ext_obj in mat.get("extensions", {}).items():
            for ek, ev in list(ext_obj.items()):
                if isinstance(ev, float):
                    ext_obj[ek] = round(ev, 4)

    doc["bufferViews"] = new_bvs
    doc["accessors"] = new_accs
    doc["buffers"] = [{"byteLength": len(bin_out)}]

    # Apply uniform scale [S, S, S] on FCU_Campus_Root
    root_found = False
    for node in doc.get("nodes", []):
        if node.get("name") == "FCU_Campus_Root":
            node["scale"] = [S, S, S]
            root_found = True
    assert root_found, "FCU_Campus_Root node missing!"

    ext_used = list(doc.get("extensionsUsed", []))
    if "KHR_mesh_quantization" not in ext_used:
        ext_used.append("KHR_mesh_quantization")
    doc["extensionsUsed"] = ext_used

    ext_req = list(doc.get("extensionsRequired", []))
    if "KHR_mesh_quantization" not in ext_req:
        ext_req.append("KHR_mesh_quantization")
    doc["extensionsRequired"] = ext_req

    glb_bytes = _pack_glb_bytes(doc, bytes(bin_out))
    gz_bytes = gzip.compress(glb_bytes, compresslevel=9, mtime=0)

    with open(out_glb, "wb") as f:
        f.write(glb_bytes)
    with open(out_gz, "wb") as f:
        f.write(gz_bytes)

    return {
        "scaleS": S,
        "quantStepM": round(step, 5),
        "maxPosErrorM": round(max_pos_err, 5),
        "sizeBytes": len(glb_bytes),
        "gzBytes": len(gz_bytes),
        "vertices": total_verts,
        "triangles": total_tris,
        "aoMin": round(col_min, 3),
        "aoMax": round(col_max, 3),
        "aoMean": round(col_sum / max(1, col_cnt), 3),
        "breezewayIntrusions": breezeway_hits,
        "virtuosiBoundsQ": [[round(v, 3) for v in virt_bounds[0]], [round(v, 3) for v in virt_bounds[1]]],
        "renyanBoundsQ": [[round(v, 3) for v in renyan_bounds[0]], [round(v, 3) for v in renyan_bounds[1]]],
        "nodes": [n.get("name") for n in doc.get("nodes", [])],
        "primitiveCount": sum(len(m.get("primitives", [])) for m in doc.get("meshes", [])),
    }


def inspect_glb(filepath):
    size_bytes = os.path.getsize(filepath)
    with open(filepath, "rb") as f:
        header = f.read(12)
        magic, version, length = struct.unpack("<III", header)
        chunk_len, chunk_type = struct.unpack("<II", f.read(8))
        json_bytes = f.read(chunk_len)
    doc = json.loads(json_bytes.decode("utf-8"))
    nodes = doc.get("nodes", [])
    meshes = doc.get("meshes", [])
    accessors = doc.get("accessors", [])
    total_prims = sum(len(m.get("primitives", [])) for m in meshes)
    total_verts = 0
    total_tris = 0
    for m in meshes:
        for pr in m.get("primitives", []):
            pos_acc = accessors[pr["attributes"]["POSITION"]]
            total_verts += pos_acc.get("count", 0)
            if "indices" in pr:
                idx_acc = accessors[pr["indices"]]
                total_tris += idx_acc.get("count", 0) // 3
    return {
        "sizeBytes": size_bytes,
        "sizeKB": round(size_bytes / 1024.0, 2),
        "magic": hex(magic),
        "version": version,
        "nodes": [n.get("name") for n in nodes],
        "meshCount": len(meshes),
        "primitiveCount": total_prims,
        "vertices": total_verts,
        "triangles": total_tris,
        "extensionsUsed": doc.get("extensionsUsed", []),
        "extensionsRequired": doc.get("extensionsRequired", []),
    }


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    data = load_campus_data()
    ao_ctx = build_ao_context(data)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = build_materials()

    root = bpy.data.objects.new("FCU_Campus_Root", None)
    bpy.context.scene.collection.objects.link(root)

    layers = [
        ("FCU_Terrain_Roads_Plazas", build_terrain_roads_plazas),
        ("FCU_Landmarks_Primary", build_landmarks_primary),
        ("FCU_Buildings_Academic", build_buildings_academic),
        ("FCU_Sports_Structures", build_sports_structures),
        ("FCU_Detail_Tier1", build_detail_tier1),
        ("FCU_Context_Tier2", build_context_tier2),
    ]

    print("=== Building FCU 1:1 Campus Layers ===")
    for name, fn in layers:
        lb = LayerBuilder(name, mats, root, ao_context=ao_ctx)
        fn(lb, data)
        obj, n_mat, n_v, n_t = lb.finalize()
        print(f"  {name}: {n_mat} mats/prims, {n_v} verts, {n_t} tris")

    # Pre-export coordinate verification
    lm_obj = bpy.data.objects["FCU_Landmarks_Primary"]
    lm_verts_gltf = [(v.co.x, v.co.z, -v.co.y) for v in lm_obj.data.vertices]
    virt_pts = [p for p in lm_verts_gltf if 115 <= p[0] <= 265 and 18 <= p[2] <= 90]
    renyan_pts = [p for p in lm_verts_gltf if -76 <= p[0] <= -16 and -46 <= p[2] <= -12]
    virt_orig = [[min(p[k] for p in virt_pts) for k in range(3)], [max(p[k] for p in virt_pts) for k in range(3)]]
    renyan_orig = [[min(p[k] for p in renyan_pts) for k in range(3)], [max(p[k] for p in renyan_pts) for k in range(3)]]

    raw_tmp = os.path.join(OUT_DIR, "_fcu_raw_tmp.glb")
    bpy.ops.export_scene.gltf(
        filepath=raw_tmp,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_materials="EXPORT",
        export_texcoords=False,
        export_colors=True,
        use_selection=False,
    )
    raw_size = os.path.getsize(raw_tmp)

    # Compare sorted vs natural unique vertex order for best gzip ratio
    cand_sorted = quantize_and_compress_glb(raw_tmp, OUT_GLB + ".s.tmp", OUT_GLB_GZ + ".s.tmp", sort_verts=True)
    cand_natural = quantize_and_compress_glb(raw_tmp, OUT_GLB + ".n.tmp", OUT_GLB_GZ + ".n.tmp", sort_verts=False)
    if cand_sorted["gzBytes"] <= cand_natural["gzBytes"]:
        best, win_mode, src_g, src_z, lose_g, lose_z = (
            cand_sorted, "sorted(nrm,col,pos)", OUT_GLB + ".s.tmp", OUT_GLB_GZ + ".s.tmp",
            OUT_GLB + ".n.tmp", OUT_GLB_GZ + ".n.tmp",
        )
    else:
        best, win_mode, src_g, src_z, lose_g, lose_z = (
            cand_natural, "natural", OUT_GLB + ".n.tmp", OUT_GLB_GZ + ".n.tmp",
            OUT_GLB + ".s.tmp", OUT_GLB_GZ + ".s.tmp",
        )
    os.replace(src_g, OUT_GLB)
    os.replace(src_z, OUT_GLB_GZ)
    for tmp in (raw_tmp, lose_g, lose_z):
        if os.path.exists(tmp):
            os.remove(tmp)

    virt_err = max(abs(best["virtuosiBoundsQ"][i][k] - virt_orig[i][k]) for i in range(2) for k in range(3))
    renyan_err = max(abs(best["renyanBoundsQ"][i][k] - renyan_orig[i][k]) for i in range(2) for k in range(3))

    report = {
        **best,
        "rawExportBytes": raw_size,
        "sortWinner": win_mode,
        "gzSortedBytes": cand_sorted["gzBytes"],
        "gzNaturalBytes": cand_natural["gzBytes"],
        "virtuosiBoundsErrM": round(virt_err, 5),
        "renyanBoundsErrM": round(renyan_err, 5),
    }
    print("=== Quantized GLB Export Report ===")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    if best["primitiveCount"] > 45:
        print(f"WARNING: primitiveCount {best['primitiveCount']} > 45!", file=sys.stderr)
        sys.exit(2)
    if best["breezewayIntrusions"] > 0:
        print(f"ERROR: {best['breezewayIntrusions']} triangles intrude 共善樓 breezeway!", file=sys.stderr)
        sys.exit(4)
    if best["maxPosErrorM"] >= 0.03:
        print(f"ERROR: maxPosErrorM {best['maxPosErrorM']} >= 0.03 m!", file=sys.stderr)
        sys.exit(5)


if __name__ == "__main__":
    main()
