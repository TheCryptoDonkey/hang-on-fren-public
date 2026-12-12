"""Original Grand Tour working vehicles. build(name) adds meshes in metres.

The road runs along +Y, with the rear axle above the origin. Small parts
sharing a finish and edge radius are batched into a single Blender mesh.
"""
from collections import defaultdict
from math import cos, pi, sin, tau
from random import Random

import bpy
from mathutils import Euler, Vector


SIDES = (-1, 1)
X, Y, Z = (1, 0, 0), (0, 1, 0), (0, 0, 1)
INK = '11192a'
TYRE = '151820'
TREAD = '1e2025'
STEEL = '91a5bb'
BRIGHT = 'e4f4ff'
IVORY = 'fff7d8'
GLASS = '203c5a'
RED = 'fe1031'
AMBER = 'ff9407'
BLUE = '087bff'
WHITE = 'fffad4'


def linear(colour):
    rgb = (int(colour[i:i + 2], 16) / 255 for i in (0, 2, 4))
    return tuple(c / 12.92 if c < .04045 else ((c + .055) / 1.055)**2.4 for c in rgb) + (1,)


def finish(colour):
    mat = bpy.data.materials.new('Riviera ' + colour)
    if bpy.app.version < (5, 0, 0):
        mat.use_nodes = True
    mat.diffuse_color = linear(colour)
    nodes = mat.node_tree.nodes
    wire = mat.node_tree.links.new
    shader = nodes.get('Principled BSDF').inputs
    shader['Base Color'].default_value = mat.diffuse_color
    shader['Roughness'].default_value = .265
    shader['Metallic'].default_value = .27
    shader['Coat Weight'].default_value = .45
    shader['Coat Roughness'].default_value = .165
    if colour in (TYRE, TREAD, INK):
        shader['Metallic'].default_value = .045
        shader['Roughness'].default_value = .71 if colour != INK else .47
        shader['Coat Weight'].default_value = .02
    elif colour in (STEEL, BRIGHT):
        shader['Metallic'].default_value = .88
        shader['Roughness'].default_value = .205 if colour == STEEL else .123
    elif colour in (RED, AMBER, BLUE, WHITE):
        shader['Emission Color'].default_value = mat.diffuse_color
        shader['Emission Strength'].default_value = .45
        shader['Roughness'].default_value = .18
    elif colour == GLASS:
        # Smoked laminated glass. Real horizon reflections come from the
        # coastal environment, including through a corner or under the rack.
        shader['Base Color'].default_value = linear('071422')
        shader['Metallic'].default_value = .12
        shader['Roughness'].default_value = .115
        shader['Coat Weight'].default_value = .27
        shader['Coat Roughness'].default_value = .09
        shader['Specular IOR Level'].default_value = .28
    else:
        # Fine road grime, strongest at the sills. Absolute height avoids
        # a visible material seam where two sections of the panel meet.
        coord = nodes.new('ShaderNodeNewGeometry').outputs['Position']
        height = nodes.new('ShaderNodeSeparateXYZ')
        wire(coord, height.inputs[0])
        noise = nodes.new('ShaderNodeTexNoise')
        wire(coord, noise.inputs['Vector'])
        noise.inputs['Scale'].default_value = 34
        noise.inputs['Detail'].default_value = 2
        lower = nodes.new('ShaderNodeMapRange')
        lower.inputs['From Min'].default_value = .22
        lower.inputs['From Max'].default_value = .96
        lower.inputs['To Min'].default_value = .76
        lower.inputs['To Max'].default_value = .02
        wire(height.outputs['Z'], lower.inputs[0])
        mix = nodes.new('ShaderNodeMixRGB')
        mix.blend_type = 'MULTIPLY'
        mix.inputs[1].default_value = mat.diffuse_color
        wire(lower.outputs[0], mix.inputs[0])
        wire(noise.outputs['Fac'], mix.inputs[2])
        wire(mix.outputs[0], shader['Base Color'])
    return mat


class Model:
    def __init__(self):
        self.groups = defaultdict(lambda: ([], []))

    def rings(self, colour, sections, edge=0, smooth=False, caps=True):
        """Loft CCW outlines looking down the extrusion axis."""
        verts, faces = self.groups[colour, edge, smooth]
        start = len(verts)
        n = len(sections[0])
        for row, section in enumerate(sections):
            if row:
                base = len(verts) - n
                for j in range(n):
                    a = base + j
                    b = base + (j + 1) % n
                    faces.append((a, b, b+n, a+n))
            verts.extend(section)
        if caps:
            faces.extend((tuple(reversed(range(start, start+n))),
                          tuple(range(len(verts)-n, len(verts)))))

    def emit(self, name):
        paints = {}
        for (colour, edge, smooth), (verts, faces) in self.groups.items():
            if colour not in paints:
                paints[colour] = finish(colour)
            data = bpy.data.meshes.new(name + ' ' + colour)
            data.from_pydata(verts, [], faces)
            data.materials.append(paints[colour])
            data.update()
            obj = bpy.data.objects.new(data.name, data)
            bpy.context.collection.objects.link(obj)
            if smooth:
                for poly in data.polygons:
                    poly.use_smooth = True
            if edge:
                bevel = obj.modifiers.new('Rolled metal', 'BEVEL')
                bevel.width = edge
                bevel.segments = 3
                bevel.harden_normals = True
                normals = obj.modifiers.new('Panel normals', 'WEIGHTED_NORMAL')
                normals.keep_sharp = True

    def box(self, colour, centre, size, edge=.012, rot=None):
        x, y, z = (a/2 for a in size)
        m = Euler(rot).to_matrix() if rot else None
        c = Vector(centre)
        self.rings(colour, [[c + (m @ p if m else p) for p in (
            Vector((-x,-y,h)), Vector((x,-y,h)), Vector((x,y,h)), Vector((-x,y,h))
        )] for h in (-z, z)], min(.9*min(x,y,z), edge))

    def shell(self, colour, levels, radius=.12, edge=.01):
        """Rounded rectangular sections of (height, half-width, back, front)."""
        rows = []
        for z, x, rear, front in levels:
            row = []
            for corner, (cx, cy) in enumerate(((x-radius, front-radius), (radius-x, front-radius),
                                               (radius-x, rear+radius), (x-radius, rear+radius))):
                for j in range(6):
                    a = pi/2*(corner+j/5)
                    row.append((cx+radius*cos(a), cy+radius*sin(a), z))
            rows.append(row)
        self.rings(colour, rows, edge)

    def lathe(self, colour, centre, axis, profile, n=32, caps=False):
        axis = Vector(axis).normalized()
        c = Vector(centre)
        u = axis.orthogonal().normalized()
        v = axis.cross(u)
        circle = [cos(tau*i/n)*u + sin(tau*i/n)*v for i in range(n)]
        self.rings(colour, [[c+t*axis+r*d for d in circle] for t,r in profile],
                   smooth=True, caps=caps)

    def disc(self, colour, centre, axis, r, length, n=24):
        h = length/2
        f = min(.18*r, .45*h)
        self.lathe(colour, centre, axis, [(-h,r-f), (f-h,r), (h-f,r), (h,r-f)], n, True)

    def pipe(self, colour, radius, *points):
        for a, b in zip(points, points[1:]):
            p, q = Vector(a), Vector(b)
            self.disc(colour, (p+q)*.5, q-p, radius, (q-p).length+radius*.4, 12)


def rim(m, c, axis, r, tint):
    """Dish, lip, hub and six contrasting wheel nuts."""
    c, axis = Vector(c), Vector(axis)
    m.lathe(tint, c, axis, [(-.03,.58*r), (.008,.58*r), (.016,.51*r),
                             (.002,.46*r), (-.025,.39*r), (-.025,.02*r)])
    m.disc(INK, c-.015*axis, axis, r*.42, .022)
    m.disc(tint, c+.004*axis, axis, r*.275, .04)
    m.disc(BRIGHT, c+.03*axis, axis, r*.14, .028)
    u, v = Vector(Z), axis.cross(Vector(Z))
    for i in range(6):
        a = i*tau/6
        m.disc(STEEL, c+.027*axis+.215*r*(cos(a)*u+sin(a)*v), axis, .035*r, .01, 8)


def wheel(m, x, y, r, w, rugged, tint):
    c = Vector((x,y,r))
    h = w*.5
    outer = r*(.954 if rugged else 1.)
    section = [(-h,.48*r), (-h,.83*r), (-h*.89,outer-.021),
               (-h*.7,outer), (h*.7,outer), (h*.89,outer-.021), (h,.83*r), (h,.48*r)]
    m.lathe(TYRE, c, X, section + [section[0]], 40)
    if rugged:
        for i in range(20):
            a = i*tau/20
            # Split chevrons with their outer faces tangent to the tyre.
            for side in SIDES:
                m.box(TREAD, (x+side*w*.25, y+r*.961*sin(a), r+r*.961*cos(a)),
                      (w*.53,r*.164,r*.078), .008, (-a,0,side*.36))
    else:
        for offset in (-.22, 0, .22):
            m.disc(INK, (x+w*offset,y,r), X, r, .014, 40)
    for side in (SIDES if not x else [1 if x > 0 else -1]):
        rim(m, (x+side*h,y,r), (side,0,0), r, tint)


def running_gear(m, base, track, r, w=.235, rugged=False, tint=BRIGHT):
    m.box(INK, (0,base/2,r+.04), (track-w,base+.52,.23), .05)
    for y in (0,base):
        m.disc(INK, (0,y,r), X, r*.28, track)
        for s in SIDES:
            wheel(m, s*track*.5, y,r,w,rugged,tint)


def cabin(m, colour, rear, front, x, sill, roof, rake=(.09,.13), pillars=(), cap=None):
    """Raked greenhouse with coloured A/C posts and an overhanging roof."""
    back, nose = rear+rake[0], front-rake[1]
    narrow = x-.09
    m.shell(GLASS, [(sill,x,rear,front), (roof,narrow,back,nose)], .095)
    m.shell(cap or colour, [(roof-.025,narrow+.047,back-.045,nose+.045),
                            (roof+.054,narrow+.045,back-.041,nose+.039),
                            (roof+.11,narrow-.024,back+.04,nose-.04)], .145, .019)
    for side in SIDES:
        for start, end, d in ((rear,back,1), (front,nose,-1)):
            m.pipe(colour,.067,(side*(x-.047),start+.05*d,sill),
                   (side*(narrow-.046),end+.05*d,roof))
        for at in pillars:
            m.pipe(INK,.039,(side*x,at,sill), (side*narrow,at,roof))
        m.pipe(INK,.022,(side*(x-.03),front-.22,sill+.09),
               (side*(x+.095),front-.28,sill+.15))
        m.box(colour,(side*(x+.083),front-.28,sill+.185),(.135,.1,.18),.035)
        m.box(STEEL,(side*(x+.083),front-.334,sill+.185),(.102,.012,.137),.005)
    m.box(INK, (0,rear+.025,sill+.012), (2*x-.11,.065,.06),.023)


def bumper(m, width, rear, z, colour=STEEL):
    m.box(INK,(0,rear,z),(width,.2,.18),.055)
    m.box(colour,(0,rear-.065,z+.014),(width-.018,.14,.095),.036)
    for s in SIDES:
        m.box(INK,(s*width*.344,rear-.123,z),(.11,.09,.165),.033)


def plate(m, x, y, z, text='600 WTF'):
    from formula import decal
    m.box(INK,(x,y,z),(.428,.048,.139),.012)
    m.box(IVORY,(x,y-.026,z),(.407,.018,.116),.005)
    m.box('132b70',(x-.183,y-.037,z),(.038,.006,.114),.002)
    decal(text,(x+.018,y-.038,z),X,Z,.307,.068,finish('11141b'),.018)
    for s in SIDES:
        m.disc(STEEL,(x+.017+s*.167,y-.038,z),Y,.006,.007,8)


def lights(m, x, y, z, w=.23, h=.21):
    for s in SIDES:
        m.box(INK,(s*x,y,z),(w+.025,.088,h+.026),.018)
        m.box('730619',(s*x,y-.039,z),(w,.053,h),.019)
        m.box('e66e12',(s*x,y-.064,z+.323*h),(w*.9,.012,.205*h),.006)
        m.box('bf0520',(s*x,y-.063,z-.11*h),(w*.92,.012,.58*h),.01)
        for k in range(7):
            m.box(RED,(s*x+(k-3)*w*.112,y-.072,z-.086*h),(.071*w,.007,.35*h),.003)
        m.box('fff2ca',(s*x,y-.073,z-.37*h),(w*.78,.006,.095*h),.002)


def tailgate(m, x, rear, start, end, paint, rail, floor):
    m.box(floor,(0,(rear+end)/2,start),(x*2,end-rear,.126),.045)
    for side in SIDES:
        m.box(paint,(side*(x-.063),(rear+end)/2,start+.227),(.126,end-rear,.45),.043)
        m.box(rail,(side*(x-.063),(rear+end)/2,start+.462),(.14,end-rear,.05),.02)
    m.box(paint,(0,rear+.062,start+.21),(2*x-.2,.125,.428),.031)
    m.box(rail,(0,rear+.058,start+.429),(2*x-.195,.12,.033))
    for side in SIDES:
        m.box(STEEL,(side*x*.59,rear-.022,start+.05),(.128,.045,.051))


def flowers(m):
    """Low tricycle bed, two slatted crates and banks of oversized daisies."""
    cyan, shade = '3f9b9e', '16474f'
    m.box(shade,(0,.47,.39),(1.05,1.94,.23),.065)
    m.disc(INK,(0,0,.258),X,.08,1.25)
    for s in SIDES:
        wheel(m,s*.6,0,.258,.185,False,IVORY)
        m.box(cyan,(s*.617,0,.515),(.265,.73,.105),.05)
        m.pipe(STEEL,.042,(s*.5,1.73,.415),(s*.11,1.97,.262))
    wheel(m,0,1.97,.262,.183,False,IVORY)
    m.shell(cyan,[(.305,.57,.99,1.74),(.61,.594,.99,2.076),
                  (1.01,.58,1.0,2.068)],.21,.048)
    cabin(m,cyan,.976,2.035,.575,.976,1.65,(.052,.22),cap='d7d2bf')
    tailgate(m,.747,-.606,.605,.945,cyan,'c8d7bd',shade)
    bumper(m,1.425,-.585,.393)
    lights(m,.555,-.595,.57,.22,.155)
    plate(m,0,-.613,.563,'FI0 RE')
    # Pressed steel bed, corner catches, bolted hinges, exhaust and mudflaps.
    from formula import decal
    decal('FIORI   •   AMALFI',(0,-.638,.824), X, Z,.73,.052,finish('f1ecd8'))
    for side in SIDES:
        m.box(INK,(side*.598,-.272,.285),(.206,.044,.342),.009)
        m.box(STEEL,(side*.626,-.642,.875),(.047,.035,.154),.005)
        m.box(INK,(side*.626,-.655,.917),(.07,.036,.044),.005)
        m.box('246563',(side*.47,-.643,.715),(.095,.022,.128),.006)
        m.disc(STEEL,(side*.47,-.657,.674),X,.018,.126)
        m.disc(BRIGHT,(side*.47,-.661,.758),Y,.011,.009)
        m.pipe(INK,.014,(side*.57,1.715,1.076),(side*.731,1.622,1.278))
        m.box('16191d',(side*.742,1.622,1.342),(.111,.072,.162),.028)
        m.box(GLASS,(side*.742,1.582,1.342),(.092,.018,.135),.008)
    m.disc(STEEL,(.405,-.472,.245),Y,.036,.366)
    m.disc(INK,(.405,-.66,.245),Y,.028,.022)
    for height in (.733,.896):
        m.box(cyan,(0,-.618,height),(1.017,.026,.038))
    for s in SIDES:
        for i in range(2):
            m.box('b16a2d',(s*.305,-.419,.945+i*.119),(.576,.073,.09))
            m.box('eea947',(s*.305,-.461,.967+i*.119),(.573,.021,.042))
            m.box('d68b39',(s*.6,.137,.95+i*.119),(.073,1.157,.11))
        for x in (.074,.532):
            m.box('ffa848',(s*x,-.469,1.03),(.065,.056,.305))
    rng = Random(411)
    for row in range(5):
        for col in range(9):
            x = (col-4)*.151 + rng.uniform(-.047,.047)
            y = -.47+row*.235 + rng.uniform(-.039,.039)
            z = 1.17 + row*.081 + rng.uniform(-.081,.076)
            flower = Vector((x,y,z))
            m.pipe('1f8a43',.021,(x*.79,y+.121,.81),flower)
            for side in SIDES:
                start = Vector((x,y,z-.158))
                end = flower + Vector((.13*side,.005,rng.uniform(-.06,.069)))
                m.lathe(rng.choice(['1bb862','78d144','21864c']),start,end-start,
                        [(0,.016),(.087,.055),((end-start).length,.003)],8,True)
            normal = Vector((x*.49,-1,.21+row*.212)).normalized()
            u = normal.cross(Vector(Z)).normalized()
            v = normal.cross(u)
            colour = rng.choice(['ff4f8e','ff3740','ffcd13','fff9e5','d02ea4','ff691b'])
            for i in range(6):
                d = cos(i*pi/3+row)*u+sin(i*pi/3+row)*v
                m.lathe(colour,flower,d,[(.006,.011),(.037,.025),(.058,.019),(.069,.001)],8,True)
            m.disc('ffac0d' if colour != 'ffcd13' else '94401e',flower+.016*normal,normal,.023,.021,12)


def buggy(m):
    paint = 'bc3212'
    running_gear(m,2.21,1.687,.379,.314,True,'847567')
    m.shell(paint,[(.351,.536,-.44,2.625),(.656,.742,-.574,2.657),
                   (.84,.702,-.514,2.523)],.283,.054)
    m.box(INK,(0,1.018,.864),(1.152,1.641,.14),.067)
    for s in SIDES:
        # Two bucket seats with high headrests and contrasting harnesses.
        m.box(INK,(s*.314,.631,1.074),(.474,.333,.513),.112,(-.13,0,0))
        m.box('454354',(s*.314,.602,1.327),(.303,.212,.212),.084)
        for u in SIDES:
            m.box('ffaa21',(s*.314+u*.109,.45,1.114),(.054,.052,.364),.017)
        m.pipe(INK,.052,(s*.643,-.348,.744),(s*.563,.418,1.509),
               (s*.551,.593,1.571),(s*.543,1.379,1.548),
               (s*.674,1.917,.767))
        m.pipe(INK,.046,(s*.686,.416,.742),(s*.556,.581,1.561))
        m.pipe(INK,.032,(s*.592,.188,.816),(-s*.559,.516,1.512))
        m.pipe('ffb21c',.027,(s*.69,.5,.824),(s*.715,1.771,.583))
        m.pipe(STEEL,.043,(s*.695,.442,.386),(s*.79,.621,.416),
               (s*.79,1.645,.416),(s*.687,1.798,.45))
        for y in (0,2.21):
            m.box(paint,(s*.807,y,.841),(.423,.729,.092),.044)
            m.box('ffaf18',(s*.807,y,.889),(.098,.699,.016))
        m.disc(INK,(s*.602,-.544,.798),Y,.103,.094)
        m.disc('94051a',(s*.602,-.602,.798),Y,.084,.033)
        m.disc(RED,(s*.602,-.619,.798),Y,.055,.012)
        m.disc('d8932a',(s*.602,-.631,.798),Y,.021,.013)
        # Aluminium coilovers, separate reservoirs, springs and a wishbone.
        m.pipe('48413c',.019,(s*.123,.081,.25),(s*.823,.084,.332),(s*.119,-.152,.254))
        m.pipe(STEEL,.025,(s*.704,-.304,.412),(s*.505,-.223,1.062))
        m.pipe('b8a182',.051,(s*.624,-.27,.691),(s*.505,-.223,1.062))
        m.pipe('e8a021',.009,*[(s*(.681-.175*j/95)+.06*cos(tau*j/12),
                   -.295+.075*j/95+.061*sin(tau*j/12),.495+.484*j/95) for j in range(96)])
        m.box(INK,(s*.798,-.376,.409),(.24,.028,.356),.012,(-.22,0,0))
        m.box(INK,(s*.67,1.53,1.211),(.196,.15,.098),.031)
        m.box(GLASS,(s*.67,1.45,1.211),(.165,.016,.072),.008)
        m.disc('544336',(s*.245,-.714,.624),Y,.117,.093)
        for i in range(12):
            a = i*pi/6
            m.disc(BRIGHT,(s*.245+.092*cos(a),-.765,.624+.092*sin(a)),Y,.009,.009,6)
        m.pipe(STEEL,.058,(s*.289,-.481,.559),(s*.454,-.675,.607),(s*.454,-.701,.855))
        m.disc(INK,(s*.454,-.701,.861),Z,.042,.017)
    for y,z in ((.572,1.566),(1.376,1.55),(1.932,.836)):
        m.pipe(INK,.047,(-.561,y,z),(.561,y,z))
    for x in (-.384,-.137,.137,.384):
        m.disc(INK,(x,1.33,1.684),Y,.104,.15)
        m.disc(WHITE,(x,1.412,1.684),Y,.083,.034)
        m.disc(STEEL,(x,1.246,1.684),Y,.054,.027)
    m.box(INK,(0,-.567,.631),(.791,.251,.372),.042)
    for x in (-.245,.245):
        m.disc(INK,(x,-.767,.625),Y,.085,.01)
        m.disc(STEEL,(x,-.778,.625),Y,.021,.023)
        for j in range(6):
            a = j*pi/3
            m.pipe('716b5c',.011,(x,-.775,.625),(x+.073*cos(a),-.775,.625+.073*sin(a)))
    for i in range(7):
        m.box('807465',(0,-.706,.49+i*.038),(.23,.056,.019),.006)
    # Helmet, seat shoulder restraints and racing numbers.
    from formula import decal
    m.disc('ece8d7',(.314,.873,1.346),Y,.135,.245)
    m.disc(INK,(.314,.753,1.356),Y,.096,.024)
    m.box('eae0c9',(0,.227,1.241),(.387,.021,.214),.01)
    decal('600',(0,.211,1.241),X,Z,.287,.145,finish('1c1b17'),.021)
    plate(m,0,-.766,.364,'DUN 600')
    m.pipe(INK,.043,(-.63,-.455,.454),(-.545,-.74,.405),(.545,-.74,.405),(.63,-.455,.454))


def build(name):
    model = Model()
    {'car-van': flowers, 'car-buggy': buggy}[name](model)
    model.emit(name)
