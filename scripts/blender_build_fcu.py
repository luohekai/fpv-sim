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

import json
import math
import os
import random
import struct
import subprocess
import sys

import bpy
import bmesh
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
OUT_DIR = os.path.join(REPO_ROOT, "assets", "models")
OUT_GLB = os.path.join(OUT_DIR, "fcu_campus.glb")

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

    def __init__(self, name, mats_dict, root_obj):
        self.name = name
        self.mats_dict = mats_dict
        self.root_obj = root_obj
        self.bm = bmesh.new()
        self.mat_order = []
        self.mat_index_map = {}

    def mat_idx(self, mat_key):
        idx = self.mat_index_map.get(mat_key)
        if idx is None:
            idx = len(self.mat_order)
            self.mat_order.append(mat_key)
            self.mat_index_map[mat_key] = idx
        return idx

    def quad(self, p0, p1, p2, p3, mat_key, smooth=False):
        v0 = self.bm.verts.new(p0)
        v1 = self.bm.verts.new(p1)
        v2 = self.bm.verts.new(p2)
        v3 = self.bm.verts.new(p3)
        f = self.bm.faces.new((v0, v1, v2, v3))
        f.material_index = self.mat_idx(mat_key)
        f.smooth = smooth
        return f

    def tri(self, p0, p1, p2, mat_key, smooth=False):
        v0 = self.bm.verts.new(p0)
        v1 = self.bm.verts.new(p1)
        v2 = self.bm.verts.new(p2)
        f = self.bm.faces.new((v0, v1, v2))
        f.material_index = self.mat_idx(mat_key)
        f.smooth = smooth
        return f

    def ngon(self, pts, mat_key, smooth=False):
        verts = [self.bm.verts.new(p) for p in pts]
        f = self.bm.faces.new(verts)
        f.material_index = self.mat_idx(mat_key)
        f.smooth = smooth
        return f

    def box(self, cx, cz, w, d, y0, y1, mat_key, skip_bottom=True, skip_top=False, sides_only=False):
        """Axis-aligned box in Three.js coordinates (cx, cz center, w along X, d along Z, y0..y1 up)."""
        x0, x1 = cx - w * 0.5, cx + w * 0.5
        # In Blender Y = -cz, so y_bl0 = -z_max, y_bl1 = -z_min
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

        # Outward CCW faces in Blender Z-up
        self.quad(p100, p110, p111, p101, mat_key)  # +X East
        self.quad(p010, p000, p001, p011, mat_key)  # -X West
        self.quad(p110, p010, p011, p111, mat_key)  # +Y_bl (North, -Z_three)
        self.quad(p000, p100, p101, p001, mat_key)  # -Y_bl (South, +Z_three)
        if not sides_only:
            if not skip_top:
                self.quad(p001, p101, p111, p011, mat_key)  # +Z_bl (Up)
            if not skip_bottom:
                self.quad(p010, p110, p100, p000, mat_key)  # -Z_bl (Down)

    def rotated_box(self, cx, cz, w, d, y0, y1, yaw_rad, mat_key, skip_bottom=True):
        """Box rotated around Three.js +Y (Blender +Z) by yaw_rad."""
        c = math.cos(yaw_rad)
        s = math.sin(yaw_rad)
        hw, hd = w * 0.5, d * 0.5

        def pt(lx, lz, y):
            tx = cx + c * lx + s * lz
            tz = cz - s * lx + c * lz
            return t2b(tx, y, tz)

        # Local corners: (-hw,-hd) NW, (hw,-hd) NE, (hw,hd) SE, (-hw,hd) SW
        # In Blender local (+X right, +Y north = -lz):
        p000 = pt(-hw, hd, y0)
        p100 = pt(hw, hd, y0)
        p110 = pt(hw, -hd, y0)
        p010 = pt(-hw, -hd, y0)
        p001 = pt(-hw, hd, y1)
        p101 = pt(hw, hd, y1)
        p111 = pt(hw, -hd, y1)
        p011 = pt(-hw, -hd, y1)

        self.quad(p100, p110, p111, p101, mat_key)
        self.quad(p010, p000, p001, p011, mat_key)
        self.quad(p110, p010, p011, p111, mat_key)
        self.quad(p000, p100, p101, p001, mat_key)
        self.quad(p001, p101, p111, p011, mat_key)
        if not skip_bottom:
            self.quad(p010, p110, p100, p000, mat_key)

    def rotated_box_oriented(self, center_tx, center_ty, center_tz, fwd_x, fwd_y, fwd_z,
                             sx, sy, sz, mat_key):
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
        # Note right x fwd = -up! Check: right=X, fwd=Y -> X x Y = +Z (up). So (right, fwd, up) is RH!
        self.quad(p100, p110, p111, p101, mat_key)
        self.quad(p010, p000, p001, p011, mat_key)
        self.quad(p110, p010, p011, p111, mat_key)
        self.quad(p000, p100, p101, p001, mat_key)
        self.quad(p001, p101, p111, p011, mat_key)
        self.quad(p010, p110, p100, p000, mat_key)

    def plane_rect(self, cx, cz, w, d, y, mat_key):
        x0, x1 = cx - w * 0.5, cx + w * 0.5
        by0, by1 = -(cz + d * 0.5), -(cz - d * 0.5)
        self.quad((x0, by0, y), (x1, by0, y), (x1, by1, y), (x0, by1, y), mat_key)

    def road_strip(self, x0, z0, x1, z1, width, y, mat_key):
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
        # Ensure +Z normal regardless of segment direction
        e1 = Vector(p1) - Vector(p0)
        e2 = Vector(p2) - Vector(p0)
        if e1.cross(e2).z < 0:
            self.quad(p0, p3, p2, p1, mat_key)
        else:
            self.quad(p0, p1, p2, p3, mat_key)

    def parapet_rim(self, cx, cz, w, d, y0, h, thick, mat_key):
        """Hollow perimeter parapet wall so inner roof remains flat & landable."""
        t = min(thick, w * 0.2, d * 0.2)
        self.box(cx, cz - (d - t) * 0.5, w, t, y0, y0 + h, mat_key, skip_bottom=True)
        self.box(cx, cz + (d - t) * 0.5, w, t, y0, y0 + h, mat_key, skip_bottom=True)
        self.box(cx - (w - t) * 0.5, cz, t, d - 2 * t, y0, y0 + h, mat_key, skip_bottom=True)
        self.box(cx + (w - t) * 0.5, cz, t, d - 2 * t, y0, y0 + h, mat_key, skip_bottom=True)

    def cylinder(self, cx, cz, r_bot, r_top, y0, y1, segs, mat_key, cap_top=True, cap_bot=False, smooth=True):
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
            self.quad(bot[i], bot[j], top[j], top[i], mat_key, smooth=smooth)
        if cap_top and r_top > 0.001:
            self.ngon(top, mat_key, smooth=False)
        if cap_bot and r_bot > 0.001:
            self.ngon(list(reversed(bot)), mat_key, smooth=False)

    def ring_disc(self, cx, cz, r_in, r_out, y, segs, mat_key):
        by = -cz
        for i in range(segs):
            a0 = (i / segs) * math.tau
            a1 = ((i + 1) / segs) * math.tau
            p0 = (cx + math.cos(a0) * r_out, by + math.sin(a0) * r_out, y)
            p1 = (cx + math.cos(a1) * r_out, by + math.sin(a1) * r_out, y)
            p2 = (cx + math.cos(a1) * r_in, by + math.sin(a1) * r_in, y)
            p3 = (cx + math.cos(a0) * r_in, by + math.sin(a0) * r_in, y)
            self.quad(p0, p1, p2, p3, mat_key)

    def ring_wall(self, cx, cz, r_in, r_out, y0, y1, segs, mat_key, smooth=True):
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
            self.quad(ob0, ob1, ot1, ot0, mat_key, smooth=smooth)
            self.quad(ib1, ib0, it0, it1, mat_key, smooth=smooth)
            self.quad(ot0, ot1, it1, it0, mat_key, smooth=False)

    def ellipse_disc(self, cx, cz, rx, rz, y, segs, mat_key):
        by = -cz
        pts = []
        for i in range(segs):
            a = (i / segs) * math.tau
            pts.append((cx + math.cos(a) * rx, by + math.sin(a) * rz, y))
        self.ngon(pts, mat_key)

    def ellipse_rim(self, cx, cz, rx_in, rz_in, rx_out, rz_out, y0, y1, segs, mat_key):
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
            self.quad(ob0, ob1, ot1, ot0, mat_key, smooth=True)
            self.quad(ib1, ib0, it0, it1, mat_key, smooth=True)
            self.quad(ot0, ot1, it1, it0, mat_key, smooth=False)

    def pitched_roof(self, cx, cz, w, d, y_eave, y_ridge, mat_key, along_x=True, overhang=0.6):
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
            self.quad(p_sw, p_se, p_re, p_rw, mat_key)
            self.quad(p_ne, p_nw, p_rw, p_re, mat_key)
            self.tri(p_nw, p_sw, p_rw, mat_key)
            self.tri(p_se, p_ne, p_re, mat_key)
        else:
            p_sw = (x0, by0, y_eave)
            p_se = (x1, by0, y_eave)
            p_ne = (x1, by1, y_eave)
            p_nw = (x0, by1, y_eave)
            p_rs = (cx, by0, y_ridge)
            p_rn = (cx, by1, y_ridge)
            self.quad(p_nw, p_sw, p_rs, p_rn, mat_key)
            self.quad(p_se, p_ne, p_rn, p_rs, mat_key)
            self.tri(p_sw, p_se, p_rs, mat_key)
            self.tri(p_ne, p_nw, p_rn, mat_key)

    def finalize(self):
        mesh = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(mesh)
        self.bm.free()
        for mk in self.mat_order:
            mesh.materials.append(self.mats_dict[mk])
        mesh.update()
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        obj.parent = self.root_obj
        return obj, len(self.mat_order), len(mesh.vertices), sum(len(p.vertices) - 2 for p in mesh.polygons)


# ---------------------------------------------------------------------------
# 4. Facade detailing helpers (3D mullion bands, recessed glazing, sunshades)
# ---------------------------------------------------------------------------
def add_facade_bands(L, cx, cz, w, d, y0, y1, wall_mat, trim_mat, glass_mat, floors,
                     band_h=0.55, skip_faces=(), sill_offset=0.22):
    """Articulated building mass with recessed curtain/window band floors & projecting spandrels."""
    # Core glazed interior box (slightly inset so spandrel slabs & piers project in 3D)
    inset = sill_offset
    L.box(cx, cz, w - inset * 2, d - inset * 2, y0, y1, glass_mat, skip_bottom=True, skip_top=True)
    # Flat roof cap spanning full footprint (landable exact top y1)
    L.plane_rect(cx, cz, w, d, y1, trim_mat)

    # Ground plinth base band
    h_tot = y1 - y0
    fh = h_tot / max(1, floors)
    L.box(cx, cz, w, d, y0, y0 + min(0.8, fh * 0.25), trim_mat, skip_bottom=True, skip_top=True)

    # Horizontal floor slab/spandrel bands (projecting cleanly outside glazing)
    for i in range(1, floors + 1):
        sy1 = y0 + i * fh
        sy0 = max(y0, sy1 - band_h)
        if i == floors:
            L.box(cx, cz, w, d, y1 - max(band_h, 0.75), y1, wall_mat, skip_bottom=False, skip_top=True)
        else:
            L.box(cx, cz, w, d, sy0, sy1, wall_mat, skip_bottom=False, skip_top=False)

    # Corner structural piers
    pw = min(1.8, w * 0.08, d * 0.12)
    for sx in (-1, 1):
        for sz in (-1, 1):
            px = cx + sx * (w * 0.5 - pw * 0.5)
            pz = cz + sz * (d * 0.5 - pw * 0.5)
            L.box(px, pz, pw, pw, y0, y1, wall_mat, skip_bottom=True, skip_top=True)

    # Rhythmic vertical piers along long faces
    if w >= 24 and "south" not in skip_faces:
        n_piers = max(2, int(w / 8.5))
        for k in range(1, n_piers):
            px = cx - w * 0.5 + (k / n_piers) * w
            L.box(px, cz + d * 0.5 - 0.3, 0.75, 0.65, y0, y1, wall_mat, skip_bottom=True, skip_top=True)
    if w >= 24 and "north" not in skip_faces:
        n_piers = max(2, int(w / 8.5))
        for k in range(1, n_piers):
            px = cx - w * 0.5 + (k / n_piers) * w
            L.box(px, cz - d * 0.5 + 0.3, 0.75, 0.65, y0, y1, wall_mat, skip_bottom=True, skip_top=True)
    if d >= 22 and "east" not in skip_faces:
        n_piers = max(2, int(d / 8.5))
        for k in range(1, n_piers):
            pz = cz - d * 0.5 + (k / n_piers) * d
            L.box(cx + w * 0.5 - 0.3, pz, 0.65, 0.75, y0, y1, wall_mat, skip_bottom=True, skip_top=True)
    if d >= 22 and "west" not in skip_faces:
        n_piers = max(2, int(d / 8.5))
        for k in range(1, n_piers):
            pz = cz - d * 0.5 + (k / n_piers) * d
            L.box(cx - w * 0.5 + 0.3, pz, 0.65, 0.75, y0, y1, wall_mat, skip_bottom=True, skip_top=True)


def add_entrance_canopy(L, cx, cz, w, d, y_top, mat_key, col_mat=None, col_h=None):
    L.box(cx, cz, w, d, y_top - 0.45, y_top, mat_key, skip_bottom=False)
    if col_mat and col_h:
        for sx in (-1, 1):
            L.box(cx + sx * (w * 0.42), cz, 0.45, 0.45, y_top - 0.45 - col_h, y_top - 0.45, col_mat, skip_bottom=True, skip_top=True)


# ---------------------------------------------------------------------------
# 5. Layer Builders
# ---------------------------------------------------------------------------
def build_terrain_roads_plazas(L, data):
    # Outer basin ground apron out to distant hills ring (below campus lawn so zero z-fight)
    L.plane_rect(0, 0, 1900, 1900, -0.08, "Grass_Park")

    # Main campus lawn apron
    L.plane_rect(56, -38, 420, 502, 0.0, "Grass_Lawn")

    # Sidewalk / urban concrete pads flanking surrounding city blocks (just below roads/curbs)
    L.plane_rect(-274, 0, 212, 720, -0.015, "Paving_Stone")   # West of 文華路
    L.plane_rect(58, 290, 420, 140, -0.015, "Paving_Stone")   # South of 逢大路
    L.plane_rect(58, -330, 420, 62, -0.015, "Paving_Stone")   # North of 西安街

    # Campus perimeter roads (asphalt at y=0.015; below Three.js track 0.05 & courts 0.045)
    for r in data["roads"]:
        if r["kind"] == "road":
            L.road_strip(r["x0"], r["z0"], r["x1"], r["z1"], r["width"], 0.016, "Asphalt")
            # Raised concrete sidewalks along both sides of main roads (skipping inside campus open areas where needed)
            dx, dz = r["x1"] - r["x0"], r["z1"] - r["z0"]
            ln = math.hypot(dx, dz) or 1.0
            nx, nz = -dz / ln, dx / ln
            for side in (-1, 1):
                off = r["width"] * 0.5 + 1.3
                L.road_strip(
                    r["x0"] + nx * off * side, r["z0"] + nz * off * side,
                    r["x1"] + nx * off * side, r["z1"] + nz * off * side,
                    2.4, 0.026, "Paving_Stone",
                )
        elif r["kind"] == "avenue":
            L.road_strip(r["x0"], r["z0"], r["x1"], r["z1"], r["width"], 0.024, "Paving_Warm")
        else:
            L.road_strip(r["x0"], r["z0"], r["x1"], r["z1"], r["width"], 0.022, "Paving_Stone")

    # 凱旋路 (x=275, width=20) planted central median with intersection breaks
    for z0, z1 in [(-350, -304), (-286, 44), (66, 208), (228, 350)]:
        zm = (z0 + z1) * 0.5
        zl = z1 - z0
        L.box(275, zm, 2.8, zl, 0.0, 0.14, "Paving_Stone", skip_bottom=True)
        L.box(275, zm, 2.0, max(1.0, zl - 1.2), 0.14, 0.22, "Grass_Park", skip_bottom=True)

    # 榕榕大道 stone tree-planter borders (low curbs flanking banyan trunks at z=75 ± 9.2)
    for x in range(-124, 28, 12):
        for side in (-1, 1):
            pz = 75 + side * 9.2
            L.parapet_rim(x, pz, 3.6, 2.8, 0.0, 0.22, 0.28, "Paving_Warm")
            L.plane_rect(x, pz, 3.04, 2.24, 0.12, "Grass_Lawn")

    # 噴水池廣場 (0, 0) concentric stone rings + tiered stone fountain basin & column
    f = data["fountain"]
    L.cylinder(f["x"], f["z"], f["plazaR"], f["plazaR"], 0.0, 0.024, 48, "Paving_Stone", cap_top=True)
    L.ring_disc(f["x"], f["z"], 18.0, 22.5, 0.029, 44, "Paving_Warm")
    L.ring_disc(f["x"], f["z"], 9.5, 13.0, 0.032, 40, "Paving_Warm")
    L.ring_disc(f["x"], f["z"], 7.2, 8.2, 0.038, 36, "Paving_Stone")

    # Tiered fountain basin (matches collision cylinder basinR=7, basinH=0.7, columnR=0.6, columnH=2.4)
    L.ring_wall(f["x"], f["z"], f["basinR"] - 0.65, f["basinR"], 0.0, f["basinH"], 36, "Paving_Stone")
    L.ring_wall(f["x"], f["z"], f["basinR"] - 0.15, f["basinR"] + 0.35, 0.0, 0.28, 36, "Paving_Warm")
    L.cylinder(f["x"], f["z"], f["basinR"] - 0.62, f["basinR"] - 0.62, 0.0, f["basinH"] - 0.08, 32, "Water")
    L.cylinder(f["x"], f["z"], f["columnR"] * 1.15, f["columnR"] * 0.72, 0.0, f["columnH"], 18, "Paving_Stone")
    L.cylinder(f["x"], f["z"], 1.35, 2.05, 1.05, 1.35, 20, "Paving_Warm")
    L.cylinder(f["x"], f["z"], 0.65, 1.15, 1.85, 2.1, 18, "Paving_Stone")

    # Gardens (學思園 & 中央公園)
    for gd in data["gardens"]:
        if gd["id"] == "xuesiGarden":
            L.plane_rect(gd["x"], gd["z"], gd["w"], gd["d"], 0.015, "Grass_Park")
            # Garden stone walkway border
            L.parapet_rim(gd["x"], gd["z"], gd["w"], gd["d"], 0.0, 0.14, 0.55, "Paving_Warm")
        elif gd["id"] == "centralPark":
            # Sculpted greenbelt ground + undulating berms + curved promenade + detention pond
            L.plane_rect(gd["x"], gd["z"], gd["w"], gd["d"], 0.01, "Grass_Park")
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
                segs = 14
                by = -bz
                ring1 = [(bx + math.cos(i / segs * math.tau) * rx,
                          by + math.sin(i / segs * math.tau) * rz, 0.0) for i in range(segs)]
                ring2 = [(bx + math.cos(i / segs * math.tau) * rx * 0.58,
                          by + math.sin(i / segs * math.tau) * rz * 0.58, bh * 0.72) for i in range(segs)]
                apex = (bx, by, bh)
                for i in range(segs):
                    j = (i + 1) % segs
                    L.quad(ring1[i], ring1[j], ring2[j], ring2[i], "Grass_Park", smooth=True)
                    L.tri(ring2[i], ring2[j], apex, "Grass_Park", smooth=True)

            # Curved stone promenade meandering north-south
            steps = 36
            prev_x = None
            prev_z = None
            for i in range(steps + 1):
                z = -345 + (i / steps) * 690
                x = 316 + math.sin(z * 0.017) * 9.5 + math.cos(z * 0.008) * 3.5
                if prev_x is not None:
                    L.road_strip(prev_x, prev_z, x, z, 4.4, 0.032, "Paving_Stone")
                prev_x, prev_z = x, z

            # Central Park detention pond
            L.ellipse_rim(340, -10, 11.5, 22.0, 13.5, 24.5, 0.0, 0.25, 24, "Paving_Warm")
            L.ellipse_disc(340, -10, 11.8, 22.3, 0.12, 24, "Water")

    # Ponds (春雨塘 & 學思園) + stone rims + low arched wooden bridge decks
    for pd in data["ponds"]:
        px, pz, rx, rz = pd["x"], pd["z"], pd["rx"], pd["rz"]
        L.ellipse_rim(px, pz, rx - 0.3, rz - 0.3, rx + 1.3, rz + 1.3, 0.0, 0.24, 28, "Paving_Warm")
        L.ellipse_disc(px, pz, rx, rz, 0.08, 28, "Water")
        # Low wooden bridge across pond (short span)
        b_len = rz * 2.0 + 3.0 if pd["id"] == "chunyu" else rx * 2.0 + 2.4
        segs = 8
        for i in range(segs):
            t0 = i / segs
            t1 = (i + 1) / segs
            tm = (t0 + t1) * 0.5
            arch = math.sin(tm * math.pi) * 0.55
            if pd["id"] == "chunyu":
                z0 = pz - b_len * 0.5 + t0 * b_len
                z1 = pz - b_len * 0.5 + t1 * b_len
                L.box(px, (z0 + z1) * 0.5, 2.2, abs(z1 - z0) + 0.08, 0.18 + arch, 0.34 + arch, "Hinoki_Wood", skip_bottom=False)
                for sx in (-1, 1):
                    L.box(px + sx * 1.0, (z0 + z1) * 0.5, 0.12, abs(z1 - z0) * 0.9, 0.34 + arch, 0.95 + arch, "Hinoki_Wood", skip_bottom=True)
            else:
                x0 = px - b_len * 0.5 + t0 * b_len
                x1 = px - b_len * 0.5 + t1 * b_len
                L.box((x0 + x1) * 0.5, pz, abs(x1 - x0) + 0.08, 2.0, 0.18 + arch, 0.34 + arch, "Hinoki_Wood", skip_bottom=False)
                for sz in (-1, 1):
                    L.box((x0 + x1) * 0.5, pz + sz * 0.92, abs(x1 - x0) * 0.9, 0.12, 0.34 + arch, 0.95 + arch, "Hinoki_Wood", skip_bottom=True)


def build_virtuosi_hall(L, b):
    """共善樓 (Kengo Kuma): sweeping flying eaves, 3D hinoki louvers, open 18m×8.2m breezeway, green roof."""
    # North wing (z=23..45) & South wing (z=63..85), y=0..11.0
    for wz in (34, 74):
        # Recessed low-iron teal glass curtain wall
        L.box(190, wz, 136.6, 20.6, 0.0, 11.0, "Glass_Teal", skip_bottom=True, skip_top=True)
        # Mid-floor slab overhang & plinth
        L.box(190, wz, 138.0, 22.0, 0.0, 0.55, "Concrete_Mid", skip_bottom=True)
        L.box(190, wz, 138.2, 22.2, 5.2, 5.75, "Hinoki_Wood", skip_bottom=False)
        # Corner/structural aluminum mullions along outer + breezeway faces
        for k in range(13):
            mx = 123.0 + (k / 12.0) * 134.0
            for fz in (wz - 10.6, wz + 10.6):
                L.box(mx, fz, 0.32, 0.38, 0.55, 11.0, "Metal_Dark", skip_bottom=True, skip_top=True)

        # Sweeping multi-tiered cantilevered flying eave (大鵬展翅飛簷), y=11.0..11.8
        L.box(190, wz, 140.0, 23.6, 10.65, 11.0, "Hinoki_Wood", skip_bottom=False)
        L.box(190, wz, 142.0, 25.0, 11.0, 11.45, "Hinoki_Wood", skip_bottom=False)
        L.box(190, wz, 144.4, 26.8, 11.45, 11.8, "Hinoki_Wood", skip_bottom=False)

        # Wing-tip upward sweep accents (East & West ends)
        for sx in (-1, 1):
            L.box(190 + sx * 70.8, wz, 4.2, 27.2, 11.65, 12.05, "Hinoki_Wood", skip_bottom=False)

        # Undulating creeping-fig green roof terrace + skylight monitors
        L.box(190, wz, 136.0, 21.0, 11.8, 12.02, "Green_Roof", skip_bottom=True)
        for i in range(6):
            rx = 132 + i * 23.2
            rh = 0.45 + 0.25 * math.sin(i * 1.1 + (0 if wz == 34 else 1.4))
            L.box(rx, wz, 18.0, 15.0, 12.0, 12.0 + rh, "Green_Roof", skip_bottom=True)
        # Skylight monitors
        for sx_pos in (152, 190, 228):
            L.box(sx_pos, wz, 14.0, 4.4, 12.0, 12.95, "Glass_Teal", skip_bottom=True)
            L.parapet_rim(sx_pos, wz, 14.4, 4.8, 12.0, 0.28, 0.25, "Metal_Dark")

    # 3D vertical Japanese Hinoki timber louver fins wrapping outer facades + eave edges
    # Placed flush against wing edges (z=22.4, 45.2, 62.8, 85.6) so breezeway z=45.6..62.4 is 100% clear!
    for fz, y_lo, y_hi in (
        (22.2, 0.55, 11.0),
        (85.8, 0.55, 11.0),
    ):
        for i in range(44):
            fx = 122.0 + (i / 43.0) * 136.0
            L.box(fx, fz, 0.28, 0.65, y_lo, y_hi, "Hinoki_Wood", skip_bottom=True, skip_top=True)

    # Outer eave fascia fins (all 4 horizontal wing edges)
    for fz in (20.5, 47.4, 60.6, 87.5):
        for i in range(32):
            fx = 119.5 + (i / 31.0) * 141.0
            L.box(fx, fz, 0.26, 0.5, 11.0, 11.88, "Hinoki_Wood", skip_bottom=True, skip_top=True)

    # Central fly-through breezeway canopy (y=8.2..9.2, z=44.5..63.5; CLEAR y < 8.2, z=45..63!)
    L.box(190, 54, 142.0, 19.0, 8.38, 9.2, "Hinoki_Wood", skip_bottom=False)
    # Green roof planter ribbon topping the breezeway canopy deck
    L.box(190, 54, 136.0, 13.0, 9.2, 9.34, "Green_Roof", skip_bottom=True)
    # Exposed steel/timber rafters spanning z=45..63 with underside flush at y=8.2
    for i in range(22):
        rx = 122.5 + (i / 21.0) * 135.0
        L.box(rx, 54, 0.42, 18.6, 8.20, 8.38, "Hinoki_Wood", skip_bottom=False, skip_top=True)
    # Flush structural portal columns outside clear breezeway (z=45.1 & z=62.9 — clear inside!)
    for i in range(11):
        cx = 122.5 + (i / 10.0) * 135.0
        for cz in (45.15, 62.85):
            L.box(cx, cz, 0.55, 0.55, 0.0, 8.20, "Metal_Dark", skip_bottom=True, skip_top=True)

    # Sunken plaza approach steps along south side (outside breezeway!)
    for s in range(3):
        L.box(190, 87.2 + s * 1.1, 66.0, 1.1, 0.0, 0.45 - s * 0.14, "Concrete_Mid", skip_bottom=True)


def build_renyan_bldg(L, b):
    """人言大樓 (11F 46m): recessed colonnade, curtain wall mullions, corner core towers, crown, mast, B1 pond."""
    cx, cz, w, d, h = b["x"], b["z"], b["w"], b["d"], b["h"]
    # Recessed ground-floor colonnade arcade (y=0..5.2)
    L.box(cx, cz, w - 4.4, d - 4.4, 0.0, 5.2, "Glass_Teal", skip_bottom=True, skip_top=True)
    for k in range(7):
        px = cx - w * 0.5 + 1.2 + (k / 6.0) * (w - 2.4)
        for pz in (cz - d * 0.5 + 0.9, cz + d * 0.5 - 0.9):
            L.box(px, pz, 1.5, 1.5, 0.0, 5.2, "Concrete_Light", skip_bottom=True, skip_top=True)
    # Arcade soffit slab
    L.box(cx, cz, w, d, 5.0, 5.8, "Concrete_Light", skip_bottom=False)

    # Main 10F glass curtain wall tower (y=5.8..46.0)
    L.box(cx, cz, w - 0.9, d - 0.9, 5.8, h, "Glass_Blue", skip_bottom=True, skip_top=True)
    L.plane_rect(cx, cz, w, d, h, "Concrete_Mid")
    # Horizontal aluminum curtain wall bands (10 floors)
    for fl in range(1, 11):
        fy = 5.8 + (fl / 10.0) * (h - 5.8)
        L.box(cx, cz, w - 0.2, d - 0.2, fy - 0.45, fy, "Metal_Silver", skip_bottom=False, skip_top=False)
    # Vertical curtain wall mullions
    for i in range(1, 9):
        mx = cx - w * 0.5 + (i / 9.0) * w
        for sz in (-1, 1):
            L.box(mx, cz + sz * (d * 0.5 - 0.25), 0.35, 0.48, 5.8, h, "Metal_Dark", skip_bottom=True, skip_top=True)
    for j in range(1, 5):
        mz = cz - d * 0.5 + (j / 5.0) * d
        for sx in (-1, 1):
            L.box(cx + sx * (w * 0.5 - 0.25), mz, 0.48, 0.35, 5.8, h, "Metal_Dark", skip_bottom=True, skip_top=True)

    # Articulated corner stair/elevator core towers
    for sx in (-1, 1):
        for sz in (-1, 1):
            L.box(cx + sx * (w * 0.5 - 2.6), cz + sz * (d * 0.5 - 2.6), 5.6, 5.6, 0.0, h + 1.8, "Concrete_Light", skip_bottom=True)

    # Stepped mechanical crown & slender rooftop antenna mast
    L.parapet_rim(cx, cz, w + 0.6, d + 0.6, h, 1.35, 0.85, "Concrete_Light")
    L.box(cx, cz, 20.0, 11.0, h, h + 3.2, "Concrete_Mid", skip_bottom=True)
    L.box(cx, cz, 12.0, 6.5, h + 3.2, h + 4.9, "Metal_Dark", skip_bottom=True)
    L.cylinder(cx + 3.0, cz, 0.32, 0.08, h + 4.9, h + 14.5, 10, "Metal_Silver")
    L.cylinder(cx + 3.0, cz, 0.16, 0.16, h + 14.5, h + 14.95, 8, "Lamp_Emissive")

    # B1 sunken ecological pond forecourt & wooden bridge deck (south side toward plaza)
    L.box(cx - 12.0, cz + d * 0.5 + 3.4, 16.0, 5.2, 0.0, 0.28, "Concrete_Mid", skip_bottom=True)
    L.plane_rect(cx - 12.0, cz + d * 0.5 + 3.4, 14.4, 3.8, 0.29, "Water")
    L.box(cx - 12.0, cz + d * 0.5 + 3.4, 2.8, 5.6, 0.31, 0.46, "Hinoki_Wood", skip_bottom=False)


def build_zhongqin_hall(L, b):
    """忠勤樓 (8F 32.5m): FCU burgundy brick piers, white precast sunshades, colonnade portico."""
    cx, cz, w, d, h = b["x"], b["z"], b["w"], b["d"], b["h"]
    add_facade_bands(L, cx, cz, w, d, 0.0, h, "Brick_Burgundy", "Concrete_Light", "Glass_Blue", floors=8, band_h=0.65)
    # Crisp white precast horizontal sunshade spandrel fins on south & north faces
    for fl in range(1, 8):
        fy = fl * (h / 8.0) - 0.55
        L.box(cx, cz + d * 0.5 + 0.35, w + 0.8, 0.75, fy - 0.22, fy, "Concrete_Light", skip_bottom=False)
        L.box(cx, cz - d * 0.5 - 0.35, w + 0.8, 0.75, fy - 0.22, fy, "Concrete_Light", skip_bottom=False)
    # Monumental colonnade entrance portico facing Banyan Blvd (+Z south)
    add_entrance_canopy(L, cx, cz + d * 0.5 + 2.6, 20.0, 5.2, 6.2, "Concrete_Light", "Brick_Burgundy", 5.75)
    for k in (-6, -2, 2, 6):
        L.box(cx + k, cz + d * 0.5 + 4.4, 0.75, 0.75, 0.0, 5.75, "Concrete_Light", skip_bottom=True, skip_top=True)
    # Stepped parapet cornice + rooftop mechanical housings
    L.parapet_rim(cx, cz, w + 0.6, d + 0.6, h, 1.2, 0.8, "Concrete_Light")
    L.box(cx - 12, cz, 9.0, 7.0, h, h + 3.0, "Concrete_Mid", skip_bottom=True)
    L.box(cx + 14, cz, 7.5, 6.0, h, h + 2.4, "Concrete_Mid", skip_bottom=True)


def build_aero_bldg(L, b):
    """科學與航太館 (U-shape 8F 33.5m): horizontal aluminum sun-louvers, glass stair tower, courtyard canopy."""
    parts = b["computedParts"]
    for p in parts:
        add_facade_bands(L, p["x"], p["z"], p["w"], p["d"], p["y0"], p["y1"],
                         "Concrete_Light", "Concrete_Mid", "Glass_Blue", floors=8, band_h=0.58)
        L.parapet_rim(p["x"], p["z"], p["w"] + 0.4, p["d"] + 0.4, p["y1"], 1.0, 0.65, "Concrete_Light")
    # 3D horizontal aluminum sun-louvers wrapping exterior faces
    cx, cz, w, d, h = b["x"], b["z"], b["w"], b["d"], b["h"]
    for fl in range(2, 8):
        fy = fl * (h / 8.0) - 1.0
        L.box(cx, cz + d * 0.5 + 0.45, w + 0.4, 0.55, fy, fy + 0.25, "Metal_Silver", skip_bottom=False)
        L.box(cx - w * 0.5 - 0.45, cz, 0.55, d + 0.4, fy, fy + 0.25, "Metal_Silver", skip_bottom=False)
        L.box(cx + w * 0.5 + 0.45, cz, 0.55, d + 0.4, fy, fy + 0.25, "Metal_Silver", skip_bottom=False)
    # Chamfered/articulated corner glass stair tower on NE wing
    L.cylinder(cx + w * 0.5 - 1.5, cz - d * 0.5 + 1.5, 3.6, 3.6, 0.0, h + 2.8, 8, "Glass_Teal")
    L.cylinder(cx + w * 0.5 - 1.5, cz - d * 0.5 + 1.5, 3.9, 3.9, h + 2.6, h + 3.2, 8, "Metal_Dark")
    # Courtyard entry canopy & paving inside U opening (north side)
    L.plane_rect(cx, cz - 7.0, 27.6, 19.6, 0.03, "Concrete_Mid")
    add_entrance_canopy(L, cx, cz + 1.2, 16.0, 4.0, 5.2, "Metal_Silver", "Metal_Dark", 4.75)


def build_library(L, b):
    """圖書館 (5F 21.5m): entrance colonnade & canopy, recessed reading curtain wall, skylight monitor."""
    cx, cz, w, d, h = b["x"], b["z"], b["w"], b["d"], b["h"]
    add_facade_bands(L, cx, cz, w, d, 0.0, h, "Concrete_Light", "Concrete_Mid", "Glass_Teal", floors=5, band_h=0.72)
    # Deep colonnade entrance overhang facing south (toward Aero Bldg Plaza)
    add_entrance_canopy(L, cx, cz + d * 0.5 + 3.0, 26.0, 6.0, 6.0, "Concrete_Light", "Concrete_Mid", 5.55)
    for k in (-10, -5, 0, 5, 10):
        L.box(cx + k, cz + d * 0.5 + 5.2, 0.85, 0.85, 0.0, 5.55, "Concrete_Light", skip_bottom=True, skip_top=True)
    L.parapet_rim(cx, cz, w + 0.6, d + 0.6, h, 1.0, 0.75, "Concrete_Light")
    # Rooftop skylight monitor & penthouse
    L.box(cx, cz - 3.0, 24.0, 12.0, h, h + 2.4, "Glass_Teal", skip_bottom=True)
    L.box(cx, cz - 3.0, 24.6, 12.6, h + 2.2, h + 2.8, "Metal_Dark", skip_bottom=False)
    L.box(cx + 18.0, cz + 8.0, 10.0, 8.0, h, h + 3.0, "Concrete_Mid", skip_bottom=True)


def build_qiu_hall(L, b):
    """丘逢甲紀念館 (14.5m): ceremonial auditorium colonnade, pitched roof fascia, 鷹揚廣場 plinth."""
    cx, cz, w, d, h = b["x"], b["z"], b["w"], b["d"], b["h"]
    # 鷹揚廣場 stepped plinth
    L.box(cx, cz, w + 7.0, d + 7.0, 0.0, 0.55, "Concrete_Mid", skip_bottom=True)
    # Main auditorium mass
    add_facade_bands(L, cx, cz, w, d, 0.55, h, "Tile_Sandstone", "Concrete_Light", "Glass_Blue", floors=3, band_h=0.9)
    # Ceremonial colonnade on north face (facing plaza)
    for k in range(7):
        px = cx - 18 + k * 6.0
        L.box(px, cz - d * 0.5 - 2.0, 1.05, 1.05, 0.55, h - 1.2, "Concrete_Light", skip_bottom=True, skip_top=True)
    L.box(cx, cz - d * 0.5 - 1.6, 40.0, 4.2, h - 1.2, h + 0.4, "Concrete_Light", skip_bottom=False)
    # Broad low-pitched auditorium roof fascia
    L.pitched_roof(cx, cz, w, d, h, h + 4.4, "Metal_Dark", along_x=True, overhang=1.2)


def build_business_bldg(L, b):
    """商學大樓 (12F 45m): 2F podium, vertical fin curtain wall, setback upper tier, crown frame."""
    cx, cz, w, d, h = b["x"], b["z"], b["w"], b["d"], b["h"]
    # 2-story podium
    L.box(cx, cz, w, d, 0.0, 8.2, "Concrete_Light", skip_bottom=True)
    L.box(cx, cz, w - 1.0, d - 1.0, 0.4, 7.6, "Glass_Blue", skip_bottom=True, skip_top=True)
    add_entrance_canopy(L, cx - w * 0.5 - 2.6, cz, 5.2, 16.0, 6.4, "Metal_Silver", "Metal_Dark", 5.95)
    # Tower shaft with vertical aluminum fin curtain wall
    L.box(cx, cz, w - 2.4, d - 2.4, 8.2, h - 6.0, "Glass_Blue", skip_bottom=True, skip_top=True)
    for fl in range(1, 10):
        fy = 8.2 + fl * ((h - 14.2) / 10.0)
        L.box(cx, cz, w - 1.8, d - 1.8, fy - 0.35, fy, "Metal_Silver", skip_bottom=False, skip_top=False)
    for i in range(14):
        fx = cx - (w - 3.0) * 0.5 + (i / 13.0) * (w - 3.0)
        L.box(fx, cz + (d - 2.0) * 0.5, 0.28, 0.65, 8.2, h - 6.0, "Metal_Silver", skip_bottom=True, skip_top=True)
        L.box(fx, cz - (d - 2.0) * 0.5, 0.28, 0.65, 8.2, h - 6.0, "Metal_Silver", skip_bottom=True, skip_top=True)
    # Setback upper tier + crown frame
    L.box(cx, cz, w - 6.8, d - 6.8, h - 6.0, h, "Glass_Teal", skip_bottom=True)
    L.parapet_rim(cx, cz, w - 6.2, d - 6.2, h, 2.2, 0.9, "Metal_Dark")
    L.box(cx, cz, w - 18.0, d - 14.0, h, h + 3.2, "Concrete_Mid", skip_bottom=True)


def build_xuesi_hall(L, b):
    """學思樓 (L-shape stepped 36.5/28.0/20.0m): recessed window bands, balcony projections, parapets."""
    for p in b["computedParts"]:
        h = p["y1"] - p["y0"]
        floors = max(4, round(h / 4.2))
        add_facade_bands(L, p["x"], p["z"], p["w"], p["d"], p["y0"], p["y1"],
                         "Concrete_Light", "Concrete_Mid", "Glass_Blue", floors=floors, band_h=0.55)
        L.parapet_rim(p["x"], p["z"], p["w"] + 0.4, p["d"] + 0.4, p["y1"], 0.95, 0.6, "Concrete_Light")
    # Articulated corner balcony projections
    for by in (12, 18, 24, 30):
        L.box(-128.0, -214.0, 4.2, 3.8, by, by + 0.45, "Concrete_Light", skip_bottom=False)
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
    for b in data["buildings"]:
        if b["id"] in primary_ids:
            continue
        wall_m, trim_m, glass_m = style_map.get(b["style"], style_map["concrete"])
        parts = b["computedParts"]
        if b["id"] == "guesthouse":
            # 第一招待所: charming pitched terracotta roof cottage!
            cx, cz, w, d, h = b["x"], b["z"], b["w"], b["d"], b["h"]
            add_facade_bands(L, cx, cz, w, d, 0.0, h - 1.4, "Concrete_Light", "Tile_Sandstone", "Glass_Blue", floors=1, band_h=0.45)
            L.pitched_roof(cx, cz, w, d, h - 1.4, h + 1.8, "Terracotta_Roof", along_x=True, overhang=0.9)
            continue

        for p in parts:
            h = p["y1"] - p["y0"]
            floors = max(2, round(h / 4.0))
            add_facade_bands(L, p["x"], p["z"], p["w"], p["d"], p["y0"], p["y1"],
                             wall_m, trim_m, glass_m, floors=floors, band_h=0.52)
            # Parapet rim keeps inner roof flat and landable
            if h >= 10:
                L.parapet_rim(p["x"], p["z"], p["w"] + 0.3, p["d"] + 0.3, p["y1"], 0.85, 0.55, wall_m)
            # Larger flat roofs get a stairwell core box
            if p["w"] >= 30 and p["d"] >= 18 and h >= 14:
                L.box(p["x"] - p["w"] * 0.24, p["z"], 6.0, 5.0, p["y1"], p["y1"] + 2.6, "Concrete_Mid", skip_bottom=True)

        # Extra identity accents
        if b["id"] == "engineering":
            # Courtyard stone apron + entrance canopy
            L.plane_rect(b["x"], b["z"], b["courtW"], b["courtD"], 0.028, "Concrete_Mid")
            add_entrance_canopy(L, b["x"], b["z"] + b["d"] * 0.5 + 1.8, 12.0, 3.6, 4.6, "Concrete_Light", "Tile_Sandstone", 4.15)
        elif b["id"] == "recreation":
            # Renovated horizontal metal louver facade wrapping 育樂館
            cx, cz, w, d, h = b["x"], b["z"], b["w"], b["d"], b["h"]
            for fy in (5.0, 7.8, 10.6, 13.4):
                L.box(cx, cz + d * 0.5 + 0.35, w + 0.5, 0.45, fy, fy + 0.55, "Metal_Dark", skip_bottom=False)
                L.box(cx, cz - d * 0.5 - 0.35, w + 0.5, 0.45, fy, fy + 0.55, "Metal_Dark", skip_bottom=False)
        elif b["id"] in ("adb", "adb2", "eecs", "arch", "language", "humanities", "ece", "civil", "science"):
            add_entrance_canopy(L, b["x"], b["z"] + b["d"] * 0.5 + 1.6, min(14.0, b["w"] * 0.35), 3.2, 4.5, trim_m, "Metal_Dark", 4.05)


def build_sports_structures(L, data):
    # 體育館 Gymnasium: vaulted barrel steel roof with ribs, clerestory glazing & buttress piers
    gym = next((b for b in data["buildings"] if b["id"] == "gym"), None)
    if gym:
        cx, cz, w, d, h = gym["x"], gym["z"], gym["w"], gym["d"], gym["h"]
        base_h = h - 3.5
        # Solid lower arena wall + clerestory recessed glass strip
        L.box(cx, cz, w, d, 0.0, base_h - 4.2, "Concrete_Light", skip_bottom=True)
        L.box(cx, cz, w - 0.9, d - 0.9, base_h - 4.2, base_h, "Glass_Blue", skip_bottom=True, skip_top=True)
        # External structural buttress piers along north/south walls
        for i in range(9):
            px = cx - w * 0.5 + 3.0 + (i / 8.0) * (w - 6.0)
            for sz in (-1, 1):
                L.box(px, cz + sz * (d * 0.5 + 0.9), 1.4, 2.0, 0.0, base_h, "Concrete_Light", skip_bottom=True)
        # Vaulted barrel steel roof (smooth arch spanning north-south d, extruding east-west w)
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
                L.quad(prev_pts[0], curr[0], curr[1], prev_pts[1], "Metal_Silver", smooth=True)
            prev_pts = curr
        # Gable end crescent caps
        for gx, rev in ((x0, True), (x1, False)):
            pts = [(gx, by_center - math.cos(i / segs * math.pi) * arch_r,
                    base_h + math.sin(i / segs * math.pi) * arch_rise) for i in range(segs + 1)]
            L.ngon(list(reversed(pts)) if rev else pts, "Concrete_Light")
        # Raised structural steel arch ribs across the barrel
        for i in range(7):
            rx = cx - w * 0.5 + 3.0 + (i / 6.0) * (w - 6.0)
            prev_r = None
            for k in range(segs + 1):
                a = (k / segs) * math.pi
                by = by_center - math.cos(a) * (arch_r + 0.35)
                bz = base_h + math.sin(a) * (arch_rise + 0.45)
                c_pt = ((rx - 0.45, by, bz), (rx + 0.45, by, bz))
                if prev_r:
                    L.quad(prev_r[0], c_pt[0], c_pt[1], prev_r[1], "Metal_Dark", smooth=True)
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
        # Blue stadium seat strip along each riser front
        L.box(tx1 - 0.45, g["z"], 0.65, g["length"] - 0.8, top, top + 0.22, "Seat_Blue", skip_bottom=True)
    # Rear wall & structural steel columns (flush at back wall so front stays clear!)
    L.box(back + 0.3, g["z"], 0.65, g["length"], 0.0, g["canopyY0"], "Concrete_Light", skip_bottom=True)
    for i in range(7):
        pz = g["z"] - g["length"] * 0.48 + (i / 6.0) * (g["length"] * 0.96)
        L.box(back + 0.9, pz, 0.55, 0.55, 0.0, g["canopyY0"], "Metal_Dark", skip_bottom=True)
    # Central press box tucked atop canopy (outside under-canopy volume)
    L.box(back + 2.4, g["z"], 4.4, 14.0, g["canopyY1"], g["canopyY1"] + 2.6, "Concrete_Light", skip_bottom=True)
    L.box(back + 4.55, g["z"], 0.22, 11.5, g["canopyY1"] + 0.6, g["canopyY1"] + 2.1, "Glass_Blue", skip_bottom=True, skip_top=True)
    # Cantilevered space-frame roof canopy (y = 8.0..8.6)
    cx0 = back
    cx1 = front + g["canopyOverhang"]
    L.box((cx0 + cx1) * 0.5, g["z"], cx1 - cx0, g["length"] + 2.0, g["canopyY0"], g["canopyY1"], "Metal_Dark", skip_bottom=False)
    for i in range(9):
        tz = g["z"] - g["length"] * 0.48 + (i / 8.0) * (g["length"] * 0.96)
        L.box((cx0 + cx1) * 0.5, tz, cx1 - cx0 - 0.6, 0.28, g["canopyY0"] - 0.22, g["canopyY0"], "Metal_Silver", skip_bottom=False, skip_top=True)

    # 4×24m Floodlight towers aimed toward track center
    trk = data["track"]
    for fl in data["floodlights"]:
        fx, fz, fh = fl["x"], fl["z"], fl["h"]
        L.cylinder(fx, fz, 0.95, 0.85, 0.0, 0.65, 10, "Concrete_Light")
        L.cylinder(fx, fz, 0.50, 0.26, 0.65, fh, 10, "Metal_Silver")
        # Direction vector toward track center
        dx, dz = trk["x"] - fx, trk["z"] - fz
        ln = math.hypot(dx, dz) or 1.0
        ux, uz = dx / ln, dz / ln
        # Cross-arm catwalk & angled lamp head bank
        L.rotated_box_oriented(fx, fh + 0.2, fz, ux, 0.0, uz, 5.8, 0.35, 1.3, "Metal_Dark")
        L.rotated_box_oriented(fx, fh + 1.8, fz, ux, -0.25, uz, 5.4, 3.0, 0.85, "Metal_Dark")
        L.rotated_box_oriented(fx + ux * 0.46, fh + 1.7, fz + uz * 0.46, ux, -0.25, uz, 4.6, 2.3, 0.14, "Lamp_Emissive")

    # 50m Pool deck & raised perimeter coping curb (inner 50×25 recessed so Three.js poolWater y=0.15 never z-fights!)
    pl = data["pool"]
    px, pz, pw, pd = pl["x"], pl["z"], pl["w"], pl["d"]
    L.parapet_rim(px, pz, pw + 8.0, pd + 8.0, 0.0, 0.22, 1.2, "Concrete_Light")
    L.parapet_rim(px, pz, pw + 5.6, pd + 5.6, 0.0, 0.12, 2.8, "Concrete_Light")
    L.plane_rect(px, pz, pw, pd, 0.05, "Concrete_Light")

    # 4 Campus Gates (正門 / 東門 / 南門 / 北門) — stone portals, burgundy cornice beams, guardhouse at 正門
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
        # Burgundy brick frieze beam + cantilevered cap
        L.rotated_box(gt["x"], gt["z"], off * 2 + gt["pillar"], gt["pillar"] * 0.9,
                      gt["h"] - gt["beamH"], gt["h"], yaw, "Brick_Burgundy", skip_bottom=False)
        L.rotated_box(gt["x"], gt["z"], off * 2 + gt["pillar"] + 1.2, gt["pillar"] * 1.25,
                      gt["h"], gt["h"] + 0.35, yaw, "Concrete_Light", skip_bottom=False)
        if gt["id"] == "gateMain":
            # Guardhouse kiosk tucked south of the southern pillar, completely outside clear span
            L.box(-136.0, 89.2, 4.2, 3.6, 0.0, 3.0, "Concrete_Light", skip_bottom=True)
            L.box(-136.0, 89.2, 4.8, 4.2, 3.0, 3.35, "Brick_Burgundy", skip_bottom=False)
            L.box(-133.85, 89.2, 0.18, 2.2, 1.1, 2.3, "Glass_Blue", skip_bottom=True, skip_top=True)


def build_detail_tier1(L, data):
    """Fine rooftop HVAC, solar PV arrays, crosswalk zebra stripes, soccer goals, hoops, 學思園 pavilion."""
    solar_ids = {"library", "eecs", "engineering", "civil", "science", "ihub", "adb"}
    for b in data["buildings"]:
        if b["id"] in ("virtuosi", "gym", "guesthouse", "qiu"):
            continue
        for p in b["computedParts"]:
            y1 = p["y1"]
            if p["w"] >= 26 and p["d"] >= 16 and y1 >= 11.5:
                # Rooftop HVAC chiller housings
                L.box(p["x"] + p["w"] * 0.18, p["z"] - p["d"] * 0.16, 4.2, 2.8, y1, y1 + 1.85, "Concrete_Mid", skip_bottom=True)
                L.cylinder(p["x"] + p["w"] * 0.18 - 1.0, p["z"] - p["d"] * 0.16, 0.85, 0.85, y1 + 1.85, y1 + 2.05, 8, "Metal_Dark")
                L.cylinder(p["x"] + p["w"] * 0.18 + 1.0, p["z"] - p["d"] * 0.16, 0.85, 0.85, y1 + 1.85, y1 + 2.05, 8, "Metal_Dark")
            # Tilted Solar PV panel arrays on selected roofs
            if b["id"] in solar_ids and p["w"] >= 28 and p["d"] >= 16:
                rows = 2
                cols = max(2, int((p["w"] - 14) / 6.5))
                for r in range(rows):
                    for col in range(cols):
                        sx = p["x"] - p["w"] * 0.28 + col * 6.0
                        sz = p["z"] + (r - 0.5) * 4.6 + 2.5
                        if abs(sx - p["x"]) > p["w"] * 0.36 or abs(sz - p["z"]) > p["d"] * 0.36:
                            continue
                        L.box(sx, sz, 4.6, 0.25, y1, y1 + 0.55, "Metal_Dark", skip_bottom=True, skip_top=True)
                        L.rotated_box_oriented(sx, y1 + 0.85, sz, 0.0, 0.32, 0.95, 4.8, 0.10, 2.2, "Solar_PV")

    # Crosswalk zebra stripes at major road intersections (slightly above asphalt 0.016 -> 0.029)
    def crosswalk_x(cx, cz, width, n=7):
        for i in range(n):
            off = -width * 0.42 + (i / (n - 1)) * (width * 0.84)
            L.plane_rect(cx + off, cz, 0.65, 3.2, 0.029, "Marking_White")

    def crosswalk_z(cx, cz, width, n=7):
        for i in range(n):
            off = -width * 0.42 + (i / (n - 1)) * (width * 0.84)
            L.plane_rect(cx, cz + off, 3.2, 0.65, 0.029, "Marking_White")

    # 文華路 x=-160 intersections
    crosswalk_z(-169.5, 75, 11)
    crosswalk_z(-150.5, 75, 11)
    crosswalk_x(-160, 65.5, 11)
    crosswalk_x(-160, 84.5, 11)
    crosswalk_x(-160, 209.5, 11)
    crosswalk_x(-160, 226.5, 11)
    crosswalk_x(-160, -286.5, 11)
    crosswalk_x(-160, -303.5, 11)
    # 凱旋路 x=275 intersections
    crosswalk_z(262.5, 54, 13)
    crosswalk_x(275, 208.5, 17, n=9)
    crosswalk_x(275, -286.5, 17, n=9)
    # Center dashed lane stripes along 凱旋路 & 文華路
    for z in range(-340, 340, 14):
        if abs(z - 75) > 14 and abs(z - 218) > 14 and abs(z + 295) > 14:
            L.plane_rect(-160, z, 0.28, 5.2, 0.028, "Marking_White")
        if abs(z - 54) > 14 and abs(z - 218) > 14 and abs(z + 295) > 14:
            L.plane_rect(275 - 5.2, z, 0.26, 5.2, 0.028, "Marking_White")
            L.plane_rect(275 + 5.2, z, 0.26, 5.2, 0.028, "Marking_White")

    # Soccer goals on the 400m track infield (well clear of track spawn [4, 0.35, -130]!)
    trk = data["track"]
    for sz in (trk["z"] - 40.0, trk["z"] + 40.0):
        # Goal frame: 7.32m wide, 2.44m tall
        L.box(trk["x"] - 3.66, sz, 0.16, 0.16, 0.05, 2.49, "Marking_White", skip_bottom=True)
        L.box(trk["x"] + 3.66, sz, 0.16, 0.16, 0.05, 2.49, "Marking_White", skip_bottom=True)
        L.box(trk["x"], sz, 7.48, 0.16, 2.34, 2.50, "Marking_White", skip_bottom=False)
        back_z = sz - 1.6 if sz < trk["z"] else sz + 1.6
        for sx in (-3.66, 3.66):
            L.box(trk["x"] + sx, (sz + back_z) * 0.5, 0.10, 1.6, 0.05, 0.18, "Metal_Dark", skip_bottom=True)
            L.box(trk["x"] + sx, back_z, 0.10, 0.10, 0.05, 1.85, "Metal_Dark", skip_bottom=True)

    # Basketball hoops along court dividers (x0=62..98, z0=-175..-75)
    for hz in (-162, -138, -112, -88):
        for hx, dir_x in ((64.5, 1.0), (95.5, -1.0)):
            L.box(hx, hz, 0.22, 0.22, 0.05, 3.4, "Metal_Dark", skip_bottom=True)
            L.box(hx + dir_x * 0.9, hz, 0.14, 1.8, 2.85, 3.9, "Marking_White", skip_bottom=False)
            L.box(hx + dir_x * 1.25, hz, 0.55, 0.55, 2.98, 3.08, "Metal_Dark", skip_bottom=False)

    # 學思園 traditional wooden pavilion (SW corner inside garden, clear of pond rim & gym spawn [-28, -214])
    pvx, pvz = -99.5, -201.0
    L.box(pvx, pvz, 5.2, 5.2, 0.0, 0.35, "Concrete_Mid", skip_bottom=True)
    for sx in (-1, 1):
        for sz in (-1, 1):
            L.box(pvx + sx * 1.9, pvz + sz * 1.9, 0.30, 0.30, 0.35, 3.3, "Hinoki_Wood", skip_bottom=True, skip_top=True)
    # Hipped pyramidal pavilion roof
    r_hw = 3.6
    p0 = t2b(pvx - r_hw, 3.15, pvz + r_hw)
    p1 = t2b(pvx + r_hw, 3.15, pvz + r_hw)
    p2 = t2b(pvx + r_hw, 3.15, pvz - r_hw)
    p3 = t2b(pvx - r_hw, 3.15, pvz - r_hw)
    apex = t2b(pvx, 5.2, pvz)
    L.tri(p0, p1, apex, "Hinoki_Wood")
    L.tri(p1, p2, apex, "Hinoki_Wood")
    L.tri(p2, p3, apex, "Hinoki_Wood")
    L.tri(p3, p0, apex, "Hinoki_Wood")


def build_context_tier2(L, data):
    """Fengjia Night Market 騎樓 arcades/awnings along 文華路 + articulated Xitun city blocks."""
    rand = random.Random(202612)
    for i, cb in enumerate(data["cityBlocks"]):
        mat = "City_Light" if cb["tint"] < 0.55 else "City_Cool"
        x, z, w, d, h = cb["x"], cb["z"], cb["w"], cb["d"], cb["h"]
        L.box(x, z, w, d, 0.0, h, mat, skip_bottom=True)
        # Parapet rim + rooftop stairwell box / water tank
        if h >= 12.0 and w >= 10.0 and d >= 10.0:
            L.parapet_rim(x, z, w + 0.25, d + 0.25, h, 0.9, 0.5, "Concrete_Mid")
            if rand.random() < 0.65:
                L.box(x + (rand.random() - 0.5) * w * 0.35, z + (rand.random() - 0.5) * d * 0.35,
                      min(5.0, w * 0.32), min(4.2, d * 0.32), h, h + 2.6, "Concrete_Mid", skip_bottom=True)
            if rand.random() < 0.55:
                tx = x + (rand.random() - 0.5) * w * 0.45
                tz = z + (rand.random() - 0.5) * d * 0.45
                L.cylinder(tx, tz, 0.85, 0.85, h, h + 1.9, 8, "Concrete_Mid")

        # West-side 文華路 Fengjia Night Market shopfront arcades (騎樓) & colorful fabric awnings!
        east_edge = x + w * 0.5
        if -178.0 <= east_edge <= -166.0 and -265.0 <= z <= 210.0:
            aw_mat = "Awning_Night" if (i % 2 == 0) else "Awning_Sage"
            # Continuous arcade fascia + columns along east side facing 文華路
            L.box(east_edge + 1.35, z, 2.7, d - 0.4, 3.6, 4.15, "Concrete_Mid", skip_bottom=False)
            for cz_off in (-d * 0.38, 0.0, d * 0.38):
                L.box(east_edge + 2.45, z + cz_off, 0.45, 0.45, 0.0, 3.6, "Concrete_Mid", skip_bottom=True, skip_top=True)
            # Slanted modest fabric awning projecting over sidewalk
            L.rotated_box_oriented(east_edge + 2.95, 3.15, z, 0.92, -0.39, 0.0, d - 1.2, 0.14, 1.8, aw_mat)


# ---------------------------------------------------------------------------
# 6. GLB verification helper (inspect binary header, JSON chunk, node bounds)
# ---------------------------------------------------------------------------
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
        "sizeMB": round(size_bytes / (1024 * 1024), 3),
        "magic": hex(magic),
        "version": version,
        "nodes": [n.get("name") for n in nodes],
        "meshCount": len(meshes),
        "primitiveCount": total_prims,
        "vertices": total_verts,
        "triangles": total_tris,
    }


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    data = load_campus_data()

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
    total_prims_expected = 0
    for name, fn in layers:
        lb = LayerBuilder(name, mats, root)
        fn(lb, data)
        obj, n_mat, n_v, n_t = lb.finalize()
        total_prims_expected += n_mat
        print(f"  {name}: {n_mat} mats/prims, {n_v} verts, {n_t} tris")

    # Quick Blender-space verification of key landmark bounding boxes mapped to glTF Y-up
    lm_obj = bpy.data.objects["FCU_Landmarks_Primary"]
    lm_verts_gltf = [(v.co.x, v.co.z, -v.co.y) for v in lm_obj.data.vertices]
    virt_pts = [p for p in lm_verts_gltf if 115 <= p[0] <= 265 and 18 <= p[2] <= 90]
    renyan_pts = [p for p in lm_verts_gltf if -76 <= p[0] <= -16 and -46 <= p[2] <= -12]
    print("=== Pre-export glTF coordinate verification ===")
    print(
        "  共善樓 glTF bounds:",
        f"x=[{min(p[0] for p in virt_pts):.1f}, {max(p[0] for p in virt_pts):.1f}]",
        f"y=[{min(p[1] for p in virt_pts):.1f}, {max(p[1] for p in virt_pts):.1f}]",
        f"z=[{min(p[2] for p in virt_pts):.1f}, {max(p[2] for p in virt_pts):.1f}]",
    )
    print(
        "  人言大樓 glTF bounds:",
        f"x=[{min(p[0] for p in renyan_pts):.1f}, {max(p[0] for p in renyan_pts):.1f}]",
        f"y=[{min(p[1] for p in renyan_pts):.1f}, {max(p[1] for p in renyan_pts):.1f}]",
        f"z=[{min(p[2] for p in renyan_pts):.1f}, {max(p[2] for p in renyan_pts):.1f}]",
    )

    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_materials="EXPORT",
        export_texcoords=False,
        export_colors=False,
        use_selection=False,
    )

    report = inspect_glb(OUT_GLB)
    print("=== GLB Export Report ===")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    if report["primitiveCount"] > 45:
        print(f"WARNING: primitiveCount {report['primitiveCount']} > 45!", file=sys.stderr)
        sys.exit(2)
    if report["sizeBytes"] > 2_500_000:
        print(f"WARNING: GLB size {report['sizeBytes']} > 2.5 MB!", file=sys.stderr)
        sys.exit(3)


if __name__ == "__main__":
    main()
