"""Bake the original traffic models. Run in Blender, then run pack.mjs."""
import argparse
import json
from math import radians, tan, sin, cos, floor, ceil
from pathlib import Path
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).parent.resolve()))
SPORTS = ['car-classic', 'car-banger', 'car-bentley', 'car-ferrari',
          'car-porsche', 'car-lambo', 'car-continental']
FLEET = ['car-van', 'car-camper', 'car-bus', 'car-plough', 'car-pickup',
         'car-buggy', 'car-taxi', 'car-police', 'car-tractor', 'car-jeep',
         'car-firetruck']
BIKES = ['scooter-rival', 'hero']
BEASTS = ['dino-trex', 'dino-raptor', 'mammoth']
RIDERS = ['hero', 'stone-hero']
WIPES = ['hero-wipeout', 'caveman-wipeout']
POSED = RIDERS + BEASTS + ['hero-hair'] + WIPES
SPECIALS = ['car-alder', 'car-ferrari', 'car-lambo', 'car-formula', 'car-roadster']
SIGNED = {*SPORTS, *FLEET, *SPECIALS}
CIVILIAN = {'car-camper', 'car-bus', 'car-taxi', 'car-police', 'car-pickup'}
HEAVY = {'car-firetruck', 'car-plough', 'car-jeep', 'car-tractor'}
VIEWS = (0, 2, 4, 6, 9, 12, 16)


def setup(samples):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    devices = bpy.context.preferences.addons['cycles'].preferences
    if 'METAL' in {d[0] for d in devices.get_device_types(bpy.context)}:
        devices.compute_device_type = 'METAL'
        devices.get_devices()
        for d in devices.devices:
            d.use = d.type == 'METAL'
            if d.use:
                print('Using Metal:', d.name, flush=True)
                scene.cycles.device = 'GPU'
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.render.use_persistent_data = True
    scene.cycles.samples = samples
    scene.cycles.max_bounces = 4
    scene.cycles.use_denoising = True
    scene.cycles.use_adaptive_sampling = False
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
    scene.world = bpy.data.worlds.new('Gulf of Salerno')
    scene.world.color = (.40, .51, .70)
    return scene


def coastal_light(scene):
    """A dark treeline between the bright sky and the warm reflected tarmac.
    The highlight break reveals curved panels even at small screen sizes.
    """
    world = scene.world
    world.use_nodes = True
    nodes, link = world.node_tree.nodes, world.node_tree.links.new
    coords = nodes.new('ShaderNodeTexCoord')
    xyz = nodes.new('ShaderNodeSeparateXYZ')
    link(coords.outputs['Generated'], xyz.inputs[0])
    noise = nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 5.0
    noise.inputs['Detail'].default_value = 3
    link(coords.outputs['Generated'], noise.inputs[0])
    shift = nodes.new('ShaderNodeMath')
    shift.operation = 'MULTIPLY_ADD'
    link(noise.outputs['Fac'], shift.inputs[0])
    shift.inputs[1].default_value = .15
    link(xyz.outputs['Z'], shift.inputs[2])
    index = nodes.new('ShaderNodeMath')
    index.operation = 'MULTIPLY_ADD'
    link(shift.outputs[0], index.inputs[0])
    index.inputs[1].default_value = .5
    index.inputs[2].default_value = .46
    horizon = nodes.new('ShaderNodeValToRGB')
    ramp = horizon.color_ramp
    ramp.elements[0].color = (.041,.042,.056,1)
    ramp.elements[1].color = (.14,.27,.61,1)
    for t, rgb in [
        (.411, (.19,.17,.14)), (.493, (.021,.029,.04)),
        (.533, (.019,.032,.048)), (.544, (1.35,1.51,1.65)),
        (.615, (.67,.95,1.4)), (.79, (.29,.56,.94))]:
        ramp.elements.new(t).color = (*rgb,1)
    link(index.outputs[0], horizon.inputs['Fac'])
    link(horizon.outputs['Color'], nodes['Background'].inputs['Color'])


def rig(scene, tail_watts=100):
    # Broad panels catch on the chrome and follow the continuous body curves.
    def panel(name, position, watts, size, height, tint):
        lamp = bpy.data.lights.new(name, 'AREA')
        lamp.shape = 'RECTANGLE'
        lamp.size = size
        lamp.size_y = height
        lamp.energy = watts
        lamp.color = tint
        obj = bpy.data.objects.new(name, lamp)
        scene.collection.objects.link(obj)
        obj.location = position
        obj.rotation_euler = (Vector((0, .7, .8)) - obj.location).to_track_quat('-Z', 'Y').to_euler()
    panel('Late sun', (-4.2, -3.5, 6.4), 780, 3, 4, (1, .86, .68))
    panel('Sea bounce', (4, -2, 3.8), 410, 2.1, 5, (.71, .88, 1))
    panel('Rim', (1.2, 4.7, 5.1), 1000, 5, 1.6, (1, .93, .76))
    panel('Tail strip', (0, -5, 2.1), tail_watts, 4, .42, (1, .93, .88))
    cam = bpy.data.objects.new('Chase', bpy.data.cameras.new('Chase'))
    cam.data.type = 'ORTHO'
    scene.collection.objects.link(cam)
    scene.camera = cam


def wheel_contacts(name, ppm):
    """Measure the loaded tread on the ground, including dual rear tyres."""
    points = []
    for ob in bpy.context.evaluated_depsgraph_get().objects:
        if ob.type != 'MESH':
            continue
        transform = ob.matrix_world
        for vertex in ob.data.vertices:
            p = transform @ vertex.co
            if p.z <= .018:
                points.append(p)
    def axle(front):
        tread = [p for p in points if (p.y > .6) == front]
        xs, ys = [p.x for p in tread], [p.y for p in tread]
        if min(p.z for p in tread) > .006 or min(p.z for p in tread) < -.006:
            raise ValueError(f'{name} tyre height outside ground tolerance')
        outer = max(abs(x) for x in xs)
        inner = min(abs(x) for x in xs)
        # The florist's three-wheeler has one central front contact.
        track, width = (0, 2*outer) if inner < .25 else ((outer+inner)/2, outer-inner)
        return round(track, 4), round(width, 4), round((min(ys)+max(ys))/2, 4)
    rear, tread, y = axle(False)
    front, front_tread, base = axle(True)
    if abs(y) > .025 or base <= .6 or min(tread, front_tread) <= .05:
        raise ValueError(f'{name} invalid axle measurements')
    return dict(ppm=ppm, rear=rear, tread=tread, front=front, frontTread=front_tread, base=base)


def bake(scene, name, angle, pose, directory, ppm, project):
    camera = scene.camera
    yaw, pitch = radians(angle), radians(8)
    ray = Vector((sin(yaw)*cos(pitch), -cos(yaw)*cos(pitch), sin(pitch)))
    right = Vector((cos(yaw), sin(yaw), 0))
    up = ray.cross(right)
    # Find the extents after bevels, curve evaluation and articulated poses.
    graph = bpy.context.evaluated_depsgraph_get()
    corners = [o.matrix_world @ Vector(corner)
               for o in graph.objects if o.type in ('MESH', 'CURVE', 'FONT', 'SURFACE')
               for corner in o.bound_box]
    # The traffic camera faces straight up the road even when a vehicle
    # is in another lane. Shift the lens instead of rotating the vehicle.
    # This keeps the rear face square and makes the front axle recede.
    hero = name in POSED
    distance = 3.4 / max(.11, abs(tan(yaw)))
    dx, dz = distance*tan(yaw), 1.55
    def limits(axis, offset):
        if hero:
            projected = [p.dot(axis)*ppm for p in corners]
        else:
            projected = [(offset+(p.dot(axis)-offset)*distance/(distance+p.y))*ppm for p in corners]
        return floor(min(projected))-4, ceil(max(projected))+4
    left, rightmost = limits(right if hero else Vector((1,0,0)), dx)
    bottom, top = limits(up if hero else Vector((0,0,1)), dz)
    width, height = rightmost-left, top-bottom
    cx, cz = (left+rightmost)/(2*ppm), (bottom+top)/(2*ppm)
    if hero:
        camera.location = right*cx + up*cz + ray*14
        camera.rotation_euler = (-ray).to_track_quat('-Z', 'Y').to_euler()
        camera.data.ortho_scale = max(width, height)/ppm
    else:
        camera.location = (dx, -distance, dz)
        camera.rotation_euler = (radians(90), 0, 0)
        camera.data.type = 'PERSP'
        camera.data.sensor_fit = 'HORIZONTAL'
        camera.data.lens = camera.data.sensor_width * distance * ppm / width
        camera.data.shift_x = (cx-dx) * ppm / width
        camera.data.shift_y = (cz-dz) * ppm / width
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    filename = f'{name}-{pose:02d}.png'
    scene.render.filepath = str(directory / filename)
    frame = [filename, -left, top]
    if name == 'hero':
        crown = Vector(bpy.data.objects['hero']['crown'])
        frame.extend((round(crown.x*ppm, 2), round(-crown.dot(up)*ppm, 2)))
    if name in WIPES:
        x, y, lift = scene['touch']
        frame.extend((round(x*ppm,2), round(-y*sin(pitch)*ppm,2), round(lift*ppm,2)))
    if project:
        if name == 'hero':
            # Keep the source project fully dressed. The game composites
            # these locks independently at the exported head position.
            import scooters
            hair = scooters.locks(-.28)
            hair.location = crown
        bpy.ops.wm.save_as_mainfile(filepath=str(directory / f'{name}.blend'), compress=True)
        if name == 'hero':
            hair.hide_render = True
    bpy.ops.render.render(write_still=True)
    return frame


def studio(scene, name, directory):
    """Optional full-resolution product views. Excluded from runtime sheets."""
    cam = scene.camera
    single = name == 'car-formula'
    graph = bpy.context.evaluated_depsgraph_get()
    # The evaluated bounding box of a rotated mesh can extend well below
    # the tyre tread. Use the real vertices for the floor and framing.
    corners = []
    for ob in graph.objects:
        if ob.type not in ('MESH', 'CURVE', 'FONT', 'SURFACE'):
            continue
        mesh = ob.to_mesh()
        transform = ob.matrix_world
        corners.extend(transform @ point.co for point in mesh.vertices)
        ob.to_mesh_clear()
    bpy.ops.mesh.primitive_plane_add(size=600, location=(0,0,-.002))
    floor = bpy.context.object
    import sports
    floor.data.materials.append(sports.material('Wet pit lane', '37434e', .28, .31))
    # Continue the floor into a curved photographic backdrop.
    from sports import loft, steps
    loft('Cyclorama', [[(x, 7 + 3*sin(a), 3 - 3*cos(a)) for x in (-25,25)]
                       for a in steps(0,radians(90),28)] + [[(-25,10,24),(25,10,24)]],
         floor.data.materials[0], True, False, False)
    if name == 'stone-hero':
        # The camera also faces downstage for the driver and passenger.
        loft('Reverse cyclorama', [[(x, -7 - 3*sin(a), 3 - 3*cos(a)) for x in (25,-25)]
             for a in steps(0,radians(90),28)] + [[(25,-10,24),(-25,-10,24)]],
             floor.data.materials[0], True, False, False)
    scene.render.film_transparent = False
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 960
    scene.render.image_settings.file_format = 'JPEG'
    scene.render.image_settings.quality = 96
    cam.data.type = 'PERSP'
    cam.data.lens = 65
    quarter = 148 if name == 'stone-hero' else 42 if single else 28
    for angle, label in [(quarter, 'quarter'), (0, 'rear')]:
        ray = Vector((sin(radians(angle)),-cos(radians(angle)), (.29 if single else .23) if angle else .17)).normalized()
        target = Vector((0,1.52 if single else 1.32,.54))
        cam.rotation_euler = (-ray).to_track_quat('-Z', 'Y').to_euler()
        u = cam.rotation_euler.to_matrix() @ Vector((1,0,0))
        v = cam.rotation_euler.to_matrix() @ Vector((0,1,0))
        # Centre the projected silhouette without changing the viewing angle.
        distance = 10.0
        for _ in range(4):
            spans = []
            for axis in (u, v):
                points = [(p-target).dot(axis) / (distance-(p-target).dot(ray)) for p in corners]
                spans.append((min(points), max(points)))
            factor = max((b-a)/size for (a,b),size in zip(spans,(.88,.455))) * cam.data.lens/cam.data.sensor_width
            distance *= factor
        cam.location = target + ray*distance
        cam.data.shift_x, cam.data.shift_y = [(a+b)*.5*cam.data.lens/cam.data.sensor_width for a,b in spans]
        scene.render.filepath = str(directory / f'{name}-{label}.jpg')
        bpy.ops.render.render(write_still=True)
    # Detail views stay in the browser studio. No extra texture in the game.
    details = {
        'car-roadster': ((1.93,-.79,1.82), (.34,.626,1.017), 57),
        'car-formula': ((4.06,1.005,1.651), (.596,1.554,.452), 59),
        'car-ferrari': ((1.098,-3.56,1.017), (.081,-.684,.578), 54),
        'car-alder': ((.313,-3.554,1.46), (.0,-.996,1.247), 58),
        'car-lambo': ((-.83,-3.444,.797), (0,-.948,.462), 53),
        'car-continental': ((.72,-3.42,.974), (.05,-.9,.748), 55),
        'car-police': ((-.36,-3.304,1.001), (0,-1.12,.771), 57),
        'stone-hero': ((.96,3.031,1.608), (-.041,.52,1.352), 62),
    }
    if name in details:
        position, subject, lens = details[name]
        cam.location = position
        cam.data.lens = lens
        cam.data.shift_x = cam.data.shift_y = 0
        cam.rotation_euler = (Vector(subject)-Vector(position)).to_track_quat('-Z','Y').to_euler()
        scene.render.filepath = str(directory / f'{name}-detail.jpg')
        bpy.ops.render.render(write_still=True)
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.render.film_transparent = True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('output', type=Path)
    parser.add_argument('--samples', type=int, default=16)
    parser.add_argument('--studio', action='store_true')
    parser.add_argument('--projects', action='store_true')
    parser.add_argument('--contacts-only', action='store_true')
    parser.add_argument('--only', nargs='+', default=SPORTS+FLEET+BIKES+['car-formula', 'car-alder', 'car-roadster', 'hero-hair', 'stone-hero']+BEASTS+WIPES)
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:])
    directory = args.output.resolve()
    directory.mkdir(exist_ok=True, parents=True)
    scene = setup(args.samples)
    coastal_light(scene)
    for name in args.only:
        if args.contacts_only and name not in SIGNED:
            continue
        # Each tumble rebuilds several meshes and purges their materials.
        # Reusing Cycles' previous shader cache can leave blank black faces.
        scene.render.use_persistent_data = name not in WIPES
        scene.world.use_nodes = name.startswith('car-') or name in BEASTS
        frames = []
        hero = name in POSED
        density = {'hero-wipeout': 168, 'caveman-wipeout': 155, 'hero': 284, 'hero-hair': 284, 'car-roadster': 184, 'car-continental': 166, 'car-police': 166, 'stone-hero': 196,
                   'dino-trex': 105, 'dino-raptor': 112, 'mammoth': 96, 'scooter-rival': 152, 'car-formula': 184, 'car-alder': 141}.get(
            name, 160 if name in SPORTS else (112 if name in HEAVY or name in ('car-bus', 'car-camper') else 138))
        # Preserve legible signs when passing on the left as well as the right.
        signed = VIEWS + tuple(-a for a in VIEWS[1:])
        angles = signed if name in SIGNED else VIEWS
        banks = (0, .5, 1, -.5, -1)
        if name == 'scooter-rival':
            angles = signed * len(banks)
        elif name in WIPES:
            import wipeout
            angles = [i/(wipeout.FRAMES-1) for i in range(wipeout.FRAMES)]
        elif name in RIDERS:
            angles = (0, .25, .5, .75, 1, -.25, -.5, -.75, -1)
        elif name == 'hero-hair':
            angles = [i/8 for i in range(-8,9)]
        elif name in BEASTS:
            angles = [i/8 for i in range(8)]
        for i, value in enumerate(angles):
            rival = name == 'scooter-rival'
            if i == 0 or hero or (rival and i % len(signed) == 0):
                for obj in list(bpy.data.objects):
                    bpy.data.objects.remove(obj, do_unlink=True)
                bpy.data.orphans_purge(do_recursive=True)
                if name in WIPES:
                    scene['touch'] = (wipeout.cart if name == 'caveman-wipeout' else wipeout.scooter)(value)
                elif name in BIKES:
                    import scooters
                    scooters.build(name, banks[i // len(signed)] if rival else value)
                elif name == 'car-roadster':
                    import roadster
                    roadster.build(name)
                elif name == 'stone-hero':
                    import stone_rider
                    stone_rider.build(name, value)
                elif name == 'hero-hair':
                    import scooters
                    scooters.locks(value)
                elif name in BEASTS:
                    import dinosaurs
                    dinosaurs.build(name, value)
                elif name == 'car-continental':
                    import continental
                    continental.build(name)
                elif name == 'car-alder':
                    import alder
                    alder.build(name)
                elif name == 'car-lambo':
                    import huracan
                    huracan.build(name)
                elif name == 'car-ferrari':
                    import maranello
                    maranello.build(name)
                elif name == 'car-formula':
                    import formula
                    formula.build(name)
                elif name in SPORTS:
                    import sports
                    sports.build(name)
                elif name in CIVILIAN:
                    import civilian
                    civilian.build(name)
                elif name in HEAVY:
                    import heavy
                    heavy.build(name)
                elif name in FLEET:
                    import fleet
                    fleet.build(name)
                else:
                    raise ValueError(name)
                rig(scene, 40 if name in CIVILIAN or name in HEAVY else 100)
                if name in SIGNED:
                    contacts = wheel_contacts(name, density)
                    (directory / f'{name}-contacts.json').write_text(json.dumps(contacts))
                    if args.contacts_only:
                        print(name, contacts, flush=True)
                        break
            frames.append(bake(scene, name, 0 if hero else value, i, directory,
                               density, args.projects and i == 0 and name not in ['hero-hair'] + WIPES))
        if args.contacts_only:
            continue
        (directory / f'{name}.json').write_text(json.dumps(frames))
        if args.studio and name not in BIKES + ['hero-hair'] + WIPES:
            if name == 'stone-hero':
                # The last bake leans fully left. Face the light for the portrait.
                bpy.data.objects.remove(bpy.data.objects[name], do_unlink=True)
                stone_rider.build(name, 0)
            studio(scene, name, directory)
        print(f'Baked {name} at {density} px/m', flush=True)


if __name__ == '__main__':
    main()
