"""Packed vinyl decals. Use real UVs so text and icons follow the bodywork."""
from pathlib import Path
import bpy
from mathutils import Vector
from sports import material

BILLION = '600-billion.webp'
ANVIL = 'forgesworn-anvil.png'


def sticker(filename, centre, width, right=(1,0,0), up=(0,0,1), contour=None):
    mat = bpy.data.materials.get(filename)
    if not mat:
        mat = material(filename, 'ffffff', .01, .48)
        tree = mat.node_tree
        texture = tree.nodes.new('ShaderNodeTexImage')
        path = Path(__file__).resolve().parents[2] / 'public' / 'art' / filename
        if not path.is_file():
            path = Path(__file__).with_name(filename)
        texture.image = bpy.data.images.load(str(path), check_existing=True)
        texture.image.pack()
        shader = tree.nodes.get('Principled BSDF').inputs
        tree.links.new(texture.outputs['Color'], shader['Base Color'])
        tree.links.new(texture.outputs['Alpha'], shader['Alpha'])
        tree.links.new(texture.outputs['Color'], shader['Emission Color'])
        shader['Emission Strength'].default_value = .38 if filename == ANVIL else .14
    mesh = bpy.data.meshes.new(filename)
    n = 12 if contour else 1
    xy = [(i/n,j/n) for j in range(n+1) for i in range(n+1)]
    points = []
    for u,v in xy:
        p = Vector(centre) + width*((u-.5)*Vector(right).normalized() + (v-.5)*Vector(up).normalized())
        points.append(contour(*p) if contour else p)
    faces = [(a,a+1,a+2+n,a+1+n) for a in range(n*(n+1)) if a%(n+1) != n]
    mesh.from_pydata(points,[],faces)
    mesh.materials.append(mat)
    uv = mesh.uv_layers.new()
    for i, loop in enumerate(mesh.loops):
        uv.data[i].uv = xy[loop.vertex_index]
    mesh.update()
    obj = bpy.data.objects.new('Vinyl / '+filename,mesh)
    bpy.context.collection.objects.link(obj)
