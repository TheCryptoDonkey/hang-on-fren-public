"""Bake visible stone coordinates and a seamless flint texture for the cart."""
from math import atan2, cos, radians, sin, tau
from pathlib import Path
import sys

import bpy
from mathutils import Matrix, Vector, noise
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
import stone_rider


def view(lean):
    """Ray cast the same orthographic chase view as render.py at 196 px/m."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    obj = stone_rider.build('stone-hero', lean)
    tree = BVHTree.FromObject(obj, bpy.context.evaluated_depsgraph_get())
    mesh = obj.data
    stone = {i for i, mat in enumerate(mesh.materials)
             if mat.name in ('Bedrock / stone', 'Bedrock / fissure')}
    pitch = radians(8)
    ray = Vector((0, -cos(pitch), sin(pitch)))
    up = Vector((0, sin(pitch), cos(pitch)))
    body = Matrix.Rotation(radians(6*lean), 3, 'Z')
    steering = Matrix.Rotation(radians(12*lean), 3, 'Z')
    # Pack just the two 128-pixel bands either side of the rear axle.
    result = bytearray(256*144*3)
    counts = [0]*4
    for row in range(144):
        start = ray*4 + up*((139.5-row)/196)
        for col in range(256):
            start.x = (col + .5 + (-224 if col < 128 else -32))/196
            hit, _, face, _ = tree.ray_cast(start, -ray)
            if hit is None or mesh.polygons[face].material_index not in stone:
                continue
            local = body @ hit
            side = -1 if local.x < 0 else 1
            front = local.y > .6
            if front:
                p = steering @ (local - Vector((side*.825, 1.2, .266)))
                u = p.x/.111
            else:
                p = local - Vector((side*.66, 0, .294))
                u = p.x/.138
            if abs(u) > 1.01:  # fixed axle collars
                continue
            angle = atan2(p.z, -p.y)
            # Unwrap the chamfer onto the tread. Keep the light fixed in
            # camera space as the surface turns under it.
            shoulder = max(0, (abs(u)-.68)/.32)
            light = 145 + 54*sin(angle) + 16*cos(angle) - 44*shoulder - 13*u
            light -= 48*max(0, -sin(angle))**4
            if front:
                light -= 15
            else:
                light -= 52*max(0, sin(angle))**6  # shade under the tailgate
            i = 3*(row*256+col)
            result[i] = 1 + round((1+min(1, max(-1, u)))*31.5) + 64*front
            result[i+1] = round(angle*256/tau) % 256
            result[i+2] = min(255, max(32, round(light)))
            counts[2*front + (side > 0)] += 1
    print('Visible stone pixels', lean, counts, flush=True)
    if min(counts) < 50:
        raise ValueError('Check the cart mesh and wheel projection')
    return result


def flint():
    """Sample 3D noise on a cylinder so the seam closes at a full turn."""
    result = bytearray()
    for u in range(64):
        for i in range(256):
            a = i*tau/256
            point = Vector((u*.054, 3.8*cos(a), 3.8*sin(a)))
            coarse, grit, fleck = (noise.noise(point*f, noise_basis='PERLIN_NEW')
                                   for f in (1, 3.5, 9))
            vein = noise.noise(point*.33, noise_basis='PERLIN_NEW')
            value = 128 + 53*vein + 93*coarse + 42*grit + 22*fleck
            # Dark flint fractures with a pale, chipped lip.
            for centre, slope in ((8, .22), (73, -.39), (128, .16), (182, -.24), (226, .31)):
                edge = (i-centre-slope*(u-32)-4*coarse-1.8*grit+128) % 256 - 128
                value += 44*max(0, 1-abs(edge+1.45)) - 97*max(0, 1-abs(edge)/1.3)
            result.extend([max(0, min(255, round(value)))]*3)
    return result


if __name__ == '__main__':
    with Path(sys.argv[-1]).open('wb') as output:
        output.write(b'P6\n256 1360\n255\n')
        for lean in (0, .25, .5, .75, 1, -.25, -.5, -.75, -1):
            output.write(view(lean))
        output.write(flint())
