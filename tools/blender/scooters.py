"""The two road riders. Call build() in Blender with +Y pointing up the road.

Coordinates are metres with the rear contact patch at the origin. The caller
owns the scene, camera, lighting, render settings and output.
"""

from math import cos, pi, radians, sin, tau

import bpy
from mathutils import Matrix, Vector


X = Vector((1, 0, 0))
Y = Vector((0, 1, 0))
Z = Vector((0, 0, 1))

# sRGB swatches. Mint, cream, red and blue also drive the in-game paint masks.
SWATCHES = {
    "tyre": "111322", "tread": "262b3c", "rubber": "080c18",
    "steel": "637187", "chrome": "d4e3ee", "graphite": "303745",
    "glass": "baebff", "lamp": "fff2bf", "red": "fb2515",
    "stop": "ef1707", "amber": "ff8707", "plate": "ffdb24",
    "cream": "ffe89c", "butter": "fff3be", "mint": "55d79c",
    "seafoam": "94edb7", "teal": "348869", "ochre": "bd8637",
    "seat": "181929", "seam": "484e61", "ink": "101427",
    "cloth": "1b2339", "fold": "303d55", "strap": "374562",
    "brass": "db9d45", "skin": "d77c42", "sun": "ef9b53",
    "ear": "ae5125", "hair": "60250f", "chestnut": "87350e",
    "copper": "ad4c17", "honey": "d4782d", "umber": "371510",
    "cobalt": "042dac", "blue": "035aea", "navy": "081c54",
    "boots": "713718", "gloves": "d07628", "visor": "192238",
}


def _finish(name):
    key = "Fren / " + name
    mat = bpy.data.materials.get(key)
    if mat:
        return mat
    mat = bpy.data.materials.new(key)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    srgb = bytes.fromhex(SWATCHES[name])
    rgb = [((v / 255 + .055) / 1.055) ** 2.4 if v > 10 else v / 3294.6 for v in srgb]
    mat.diffuse_color = (*rgb, 1)
    bsdf.inputs["Base Color"].default_value = mat.diffuse_color
    metal = name in {"steel", "chrome", "graphite", "brass"}
    enamel = name in {"mint", "cream", "butter", "seafoam", "red", "stop",
                      "amber", "glass", "lamp", "visor"}
    bsdf.inputs["Metallic"].default_value = .68 if metal else 0
    bsdf.inputs["Roughness"].default_value = .23 if metal or enamel else .62
    if enamel:
        bsdf.inputs["Coat Weight"].default_value = .42
    if name in {"amber", "stop", "lamp", "glass", "plate", "cream", "butter"}:
        bsdf.inputs["Emission Color"].default_value = (*rgb, 1)
        bsdf.inputs["Emission Strength"].default_value = .18 if name in {"cream", "butter"} else .48
    return mat


def _round(x, power):
    """Signed power for cross-sections between an ellipse and a rounded box."""
    return x ** power if x >= 0 else -((-x) ** power)


def _ring(origin, u, v, n, power=1):
    return [origin + u * _round(cos(tau * i / n), power)
            + v * _round(sin(tau * i / n), power) for i in range(n)]


def _smooth(nodes, steps):
    """Interpolate position and radii together along a sculpted profile."""
    for i in range(len(nodes) - 1):
        a, b = nodes[max(0, i - 1)], nodes[i]
        c, d = nodes[i + 1], nodes[min(i + 2, len(nodes) - 1)]
        for j in range(steps):
            t = j / steps
            yield tuple(q + .5 * t * ((r - p) + t * ((2*p - 5*q + 4*r - s)
                        + t * (3*(q - r) + s - p))) for p, q, r, s in zip(a, b, c, d))
    yield nodes[-1]


class _Mesh:
    """Build one indexed mesh per rider without context-dependent operators."""

    def __init__(self):
        self.vertices = []
        self.faces = []
        self.slots = {}
        self.indices = []

    def surface(self, paint, rings, loop=False):
        base = len(self.vertices)
        n = len(rings[0])
        start = len(self.faces)
        for row in rings:
            self.vertices.extend(row)
        for i in range(len(rings) if loop else len(rings) - 1):
            a = base + i * n
            b = base + ((i + 1) % len(rings)) * n
            for j in range(n):
                k = (j + 1) % n
                self.faces.append((a + j, a + k, b + k, b + j))
        if not loop:
            self.faces.append(tuple(reversed(range(base, base + n))))
            self.faces.append(tuple(range(len(self.vertices) - n, len(self.vertices))))
        slot = self.slots.setdefault(paint, len(self.slots))
        self.indices.extend([slot] * (len(self.faces) - start))

    def loft(self, paint, rows, power=1, n=24, steps=1):
        # Each horizontal section is (x, y, z, half width, half depth).
        self.surface(paint, [
            _ring(Vector((x, y, z)), X * max(.0001, w), Y * max(.0001, d), n, power)
            for x, y, z, w, d in _smooth(rows, steps)])

    def oval(self, paint, at, radii, power=1, n=20):
        x, y, z = at
        w, d, h = radii
        sections = []
        for i in range(13):
            a = (i / 12 - .5) * (pi - .002)
            f = cos(a) ** power
            sections.append((x, y, z + h * _round(sin(a), power), w * f, d * f))
        self.loft(paint, sections, power, n)

    def tube(self, paint, path, radius=None, *, axis=X, flat=1, steps=3, n=10):
        # A transported frame keeps sleeves, hair and straps from twisting.
        pts = list(_smooth(path, steps))
        centres = [Vector(p[:3]) for p in pts]
        u = axis
        rows = []
        for i, p in enumerate(pts):
            t = (centres[min(i + 1, len(pts) - 1)] - centres[max(i - 1, 0)]).normalized()
            u = u - t * u.dot(t)
            if u.length < .0001:
                u = t.orthogonal()
            u.normalize()
            size = radius if radius is not None else max(.0001, p[3])
            rows.append(_ring(centres[i], u * size, t.cross(u) * (size * flat), n))
        self.surface(paint, rows)

    def finish(self, name, lean, anchor=None):
        # Bank about the rounded tyre. Keep its new tangent on the ground
        # and anchored to x=0 throughout the turn, including partial poses.
        rotation = Matrix.Rotation(radians(21 * lean), 3, 'Y')
        verts = [rotation @ v for v in self.vertices]
        contact = min(verts, key=lambda p: p.z)
        offset = Vector((contact.x, 0, contact.z)) if anchor is None else Vector(anchor)
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([v - offset for v in verts], [], self.faces)
        for paint in self.slots:
            mesh.materials.append(_finish(paint))
        mesh.polygons.foreach_set("material_index", self.indices)
        mesh.polygons.foreach_set("use_smooth", [True] * len(self.faces))
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        if name == 'hero':
            obj['crown'] = rotation @ _crown(lean) - offset
        return obj


def _wheel(m, y):
    # The axle runs across the bike. A round sidewall gives a continuous
    # contact patch when banking into a corner.
    axle = Vector((0, y, .23))
    rings = []
    for i in range(32):
        a = -tau * i / 32
        r = .172 - .058 * cos(a)
        rings.append(_ring(axle + X * (.058 * sin(a)), Y * r, Z * r, 48))
    m.surface("tyre", rings, True)
    for i in range(24):
        a = tau * i / 24
        radial = Y * cos(a) + Z * sin(a)
        tangent = Z * cos(a) - Y * sin(a)
        for side in (-1, 1):
            path = [axle + radial * r + tangent * t + X * (side * x)
                    for r, t, x in ((.216, .016, .036), (.224, .004, .02), (.226, -.01, 0))]
            m.tube("tread", path, .004, n=6, steps=1)
    for colour, half, r in (("chrome", .04, .134), ("steel", .042, .116),
                            ("graphite", .045, .084), ("chrome", .06, .048)):
        m.tube(colour, [axle - X * half, axle + X * half], r, axis=Y, steps=1, n=32)
    for side in (-1, 1):
        for i in range(6):
            a = tau * i / 6
            m.oval("rubber", (side * .042, y + .1 * cos(a), .23 + .1 * sin(a)),
                   (.002, .013, .013), n=8)


def _scooter(m, rival):
    body, trim, edge = (("cream", "butter", "ochre") if rival else
                        ("mint", "seafoam", "teal"))
    for y in (0, 1.25):
        _wheel(m, y)
    # Engine case, fork and raised footboard edged with the chrome bead.
    m.oval("graphite", (-.123, .091, .243), (.07, .262, .108), .72)
    m.oval("steel", (.149, .085, .237), (.073, .21, .092), .78)
    m.tube("steel", [(.071, 1.25, .23), (.081, 1.2, .482), (0, 1.095, .94)], .033)
    m.oval(body, (0, .708, .249), (.271, .498, .043), .38)
    m.oval("chrome", (0, .708, .252), (.275, .5, .017), .35)
    m.oval("rubber", (0, .72, .286), (.253, .43, .012), .32)
    # Step-through leg shield and front mudguard.
    m.loft(body, [(0, .92, .26, .255, .122), (0, 1.038, .425, .269, .103),
                  (0, 1.087, .76, .262, .081), (0, 1.066, .888, .21, .067),
                  (0, 1.061, .932, .092, .051)], .66, steps=3)
    m.loft(body, [(0, 1.25, .31, .117, .254), (0, 1.26, .418, .108, .225),
                  (0, 1.28, .498, .079, .136), (0, 1.272, .514, .014, .02)], steps=3)
    for s in (-1, 1):
        m.tube("chrome", [(.25*s, .87, .269), (.272*s, 1.033, .429),
                          (.266*s, 1.08, .753), (.21*s, 1.057, .887),
                          (.052*s, 1.06, .936)], .009)
    # Raised saddle tunnel and the narrow spine between the two curved cowls.
    m.loft(body, [(0, .073, .247, .104, .318), (0, .115, .341, .123, .42),
                  (0, .127, .548, .149, .439), (0, .131, .646, .153, .384),
                  (0, .157, .72, .134, .342)], .54, steps=3)
    for s in (-1, 1):
        x = s * .154
        m.loft(body, [(x, .074, .261, .084, .24), (x, .084, .308, .118, .328),
                      (x, .089, .414, .132, .367), (x, .098, .54, .119, .345),
                      (x, .103, .615, .089, .298), (x, .137, .668, .034, .19)],
               .83, steps=3)
        m.tube(edge, [(s*.106, -.215, .273), (s*.116, -.268, .388),
                      (s*.13, -.252, .503), (s*.159, -.19, .613)], .008)
        m.tube("chrome", [(s*.101, -.17, .273), (s*.203, -.2, .288),
                          (s*.255, -.109, .294), (s*.274, .08, .306),
                          (s*.244, .294, .315), (s*.176, .41, .318)], .008)
        for i in range(4):
            y = .06 + .038 * i
            m.tube(edge, [(s*.281, y, .398), (s*.287, y-.016, .463),
                          (s*.277, y-.025, .514)], .007)
        # Individual amber lenses, separated from the central brake light.
        m.oval("rubber", (s*.207, -.257, .373), (.059, .031, .042), .42)
        m.oval("chrome", (s*.207, -.273, .374), (.056, .02, .038), .45)
        m.oval("amber", (s*.207, -.292, .374), (.044, .011, .029), .46)
    m.tube("steel", [(.156, .305, .226), (.199, .12, .189), (.2, -.191, .18)], .043, n=18)
    m.tube("chrome", [(.2, -.106, .182), (.2, -.214, .178)], .041, n=18)
    m.tube("rubber", [(.2, -.211, .178), (.2, -.216, .178)], .03, n=18)
    # Lacquered rear panel, plate and two-tone lamp with a projecting lens.
    m.loft(trim, [(0, -.265, .254, .097, .026), (0, -.299, .373, .099, .025),
                  (0, -.313, .523, .112, .024), (0, -.282, .594, .128, .033)], .32)
    m.oval("rubber", (0, -.332, .519), (.097, .026, .056), .42)
    m.oval("chrome", (0, -.346, .519), (.091, .021, .05), .45)
    m.oval("stop", (0, -.365, .519), (.083, .017, .041), .43)
    m.oval("amber" if not rival else "red", (0, -.38, .539), (.076, .005, .009), .42)
    m.oval("graphite", (0, -.319, .402), (.095, .017, .044), .32)
    m.oval("butter" if rival else "plate", (0, -.336, .403), (.085, .006, .033), .28)
    for s in (-1, 1):
        m.oval("steel", (s*.073, -.343, .403), (.004, .003, .004), n=8)
    # Raised 600 digits, carried through every lean and paint colour.
    for x0, strokes in ((-.041, "acdefg"), (0, "abcdef"), (.041, "abcdef")):
        for tag, x, z, w, h in (
                ("a",0,.021,.014,.004), ("b",.012,.011,.004,.012),
                ("c",.012,-.011,.004,.012), ("d",0,-.021,.014,.004),
                ("e",-.012,-.011,.004,.012), ("f",-.012,.011,.004,.012),
                ("g",0,0,.014,.004)):
            if tag in strokes:
                m.oval("ink", (x0+x, -.344, .403+z), (w,.003,h), .28, n=8)
    # Piped leather seat, passenger rail and the instrument nacelle.
    m.oval("seat", (0, .136, .708), (.189, .349, .076), .53)
    m.oval("seam", (0, .136, .69), (.19, .35, .009), .53)
    m.tube("chrome", [(-.151, -.076, .636), (-.151, -.223, .706),
                      (-.119, -.259, .723), (.119, -.259, .723),
                      (.151, -.223, .706), (.151, -.076, .636)], .012)
    m.oval(body, (0, 1.036, .983), (.1, .077, .137), .73)
    m.oval(body, (0, 1.032, 1.032), (.32, .075, .054), .74)
    m.oval("chrome", (0, 1.079, 1.063), (.108, .086, .11))
    m.oval("lamp", (0, 1.143, 1.063), (.099, .048, .099))
    for s in (-1, 1):
        m.tube("rubber", [(.267*s, 1, 1.023), (.429*s, .952, 1.012)], .022)
        m.oval("chrome", (.43*s, .951, 1.012), (.013, .024, .024))
        m.tube("chrome", [(.235*s, 1.029, 1.049), (.264*s, 1.025, 1.124),
                          (.352*s, 1.033, 1.164), (.393*s, 1.048, 1.198)], .009)
        m.oval("graphite", (.406*s, 1.053, 1.205), (.059, .026, .053), .76)
        m.oval("chrome", (.406*s, 1.041, 1.205), (.056, .024, .051), .76)
        m.oval("glass", (.406*s, 1.026, 1.205), (.05, .015, .045), .76)


def _legs(m, rival, lean):
    for s in (-1, 1):
        hip = .109*s + .044*lean
        knee = .284*s + lean*.036
        ankle = .247*s
        # The inside knee opens into the turn, feet stay on the running boards.
        m.tube("cobalt" if rival else "sun", [
            (knee, .713, .713, .068), (knee, .721, .676, .077),
            (knee, .686, .57, .075), (.264*s, .631, .49, .06),
            (ankle, .58, .36, .042)], n=16)
        m.oval("blue" if rival else "sun", (knee, .711, .698), (.078, .104, .092))
        m.tube("blue" if rival else "cloth", [
            (hip, .18, .803, .074), (hip, .286, .831, .113),
            ((hip + knee)*.5, .5, .805, .111), (knee*.934, .635, .751, .096),
            (knee*.972, .662, .738, .1)], n=20)
        m.tube("navy" if rival else "ink", [
            (knee*.928, .634, .749, .102), (knee*.968, .666, .737, .1)], n=20)
        m.oval("rubber", (ankle, .66, .305), (.068, .137, .017), .65)
        if rival:
            m.oval("boots", (ankle, .651, .347), (.068, .14, .049), .6)
            m.oval("boots", (ankle, .592, .412), (.067, .073, .079), .74)
            m.oval("gloves", (ankle, .598, .434), (.068, .077, .012), .6)
        else:
            m.oval("skin", (ankle, .647, .348), (.055, .119, .04))
            for i in range(5):
                m.oval("sun", (ankle + (i-2)*s*.02, .757-i*.004, .338),
                       (.013, .022, .014), n=8)
            for y, h in ((.71, .382), (.634, .404)):
                m.tube("seat", [(ankle-.06, y, .31), (ankle-.05, y, h-.02),
                                (ankle, y, h), (ankle+.05, y, h-.02),
                                (ankle+.06, y, .31)], .022, axis=Y, flat=.38)
            m.oval("seat", (ankle, .567, .384), (.058, .052, .014), .54)


def _torso(m, rival, lean, pose_arm=None):
    # The hips slide over the seat, the shoulders and head travel further.
    # Leave both handlebar grips fixed and articulate the two elbows separately.
    shirt = "blue" if rival else "cloth"
    dark = "navy" if rival else "ink"
    h, w, b, a = (.041*lean, .068*lean, .117*lean, .159*lean)
    m.oval("cobalt" if rival else "ink", (h, .307, .836), (.194, .176, .109), .8)
    m.loft(shirt, [(h, .294, .826, .175, .165), (h, .291, .854, .211, .189),
                   (w, .298, .925, .202, .166), (w, .337, 1.031, .177, .142),
                   (b, .391, 1.202, .201, .154), (a, .445, 1.323, .224, .15),
                   (a, .449, 1.383, .173, .122), (a, .451, 1.41, .084, .104)],
           .83, steps=3)
    m.tube("rubber" if rival else "skin", [(a, .46, 1.34, .085),
           (a, .477, 1.432, .078), (a+.013*lean, .491, 1.502, .079)], n=18)
    m.oval(dark, (a, .448, 1.398), (.113, .123, .034))
    if rival:
        m.oval("navy", (h, .298, .876), (.218, .198, .044), .66)
        m.tube("cobalt", [(-.206, .376, 1.232), (-.152, .288, 1.246),
                          (0, .251, 1.254), (.152, .288, 1.246),
                          (.206, .376, 1.232)], .009)
    else:
        # Uneven fabric gathered at the hip and under each arm.
        for dz in (0, .044):
            m.tube(dark, [(h-.174, .171, .852+dz, .004), (h-.109, .114+dz*.4, .857+dz, .015),
                          (h+.024, .099+dz*.6, .867+dz, .016),
                          (w+.173, .19, .929+dz, .001)], axis=Z, flat=.53)
        for s in (-1, 1):
            m.tube("cloth", [(w+.171*s, .232, .96, .002), (w+.088*s, .198, 1.032, .018),
                             (b+.048*s, .217, 1.123, .002)], flat=.45)
    for s in (-1, 1):
        start = len(m.vertices)
        shoulder = a + .197*s
        elbow = .311*s + .042*lean + .029*s*lean
        ez = .981 - .046*s*lean
        ex = (shoulder+elbow)/2
        m.oval(shirt, (shoulder, .458, 1.294), (.096, .108, .102))
        m.tube(shirt, [(shoulder, .453, 1.319, .077),
                       ((ex+shoulder)*.5, .484, .75*1.31+.25*ez, .096),
                       (ex, .531, (1.31+ez)*.5, .081)], n=16)
        m.tube("blue" if rival else "sun", [(ex*.79+shoulder*.21, .5, .61*1.31+.39*ez, .071),
               (ex*.52+elbow*.48, .576, .26*1.31+.74*ez, .066),
               (elbow, .619, ez+.011, .068), (elbow, .65, ez, .061),
               (elbow*.7+s*.111, .74, ez+.024, .058), (.371*s, .923, 1.027, .038)],
               n=16)
        m.tube("cobalt" if rival else "ink", [(ex*.89+shoulder*.11, .522, .56*1.31+.44*ez, .085),
               (ex*.94+elbow*.06, .535, .468*1.31+.532*ez, .083)], n=16)
        if rival:
            m.oval("cobalt", (elbow, .61, ez), (.066, .061, .058))
            m.oval("navy", (s*.366, .887, 1.034), (.054, .049, .052))
        hand = "gloves" if rival else "sun"
        m.oval(hand, (s*.372, .958, 1.038), (.056, .07, .04), .73)
        for i in range(4):
            x = s*(.336+.023*i)
            m.tube(hand, [(x, .968, 1.052), (x, 1.006, 1.036),
                          (x, 1.006, 1.005), (x, .986, .993)], .013, steps=2)
        m.oval(hand, (s*.324, .954, 1.013), (.018, .048, .021))
        if pose_arm:
            pose_arm(m, start, (shoulder, .458, 1.294), s)


def _satchel(m, lean):
    # The back strap descends from the right shoulder into the left pannier.
    a, b, w = .159*lean, .117*lean, .068*lean
    path = [(.143+a, .559, 1.331), (.141+a, .458, 1.408),
            (.126+a, .365, 1.391), (.088+a, .295, 1.359),
            (.018+b, .245, 1.246), (-.044+b, .207, 1.157),
            (-.116+w, .205, 1.057), (-.159+w, .191, .976),
            (-.207+w, .155, .923), (-.257+w, .129, .873)]
    m.tube("ink", path, .031, axis=X, flat=.45)
    m.tube("strap", [(x, y-.009, z+.003) for x, y, z in path], .025, flat=.39)
    x = -.266+.049*lean
    m.oval("ink", (x, .246, .834), (.117, .157, .119), .64)
    m.oval("cloth", (x, .146, .842), (.113, .076, .104), .61)
    m.oval("ink", (x, .109, .87), (.107, .052, .062), .56)
    m.oval("strap", (x, .054, .836), (.021, .012, .061), .48)
    m.oval("brass", (x, .041, .822), (.023, .005, .021), .37)
    m.oval("ink", (x, .035, .822), (.014, .004, .012), .34)


def _helmet(m):
    m.oval("rubber", (0, .475, 1.428), (.153, .166, .057), .77)
    m.oval("steel", (0, .478, 1.443), (.159, .171, .032), .76)
    m.loft("red", [(0, .491, 1.435, .149, .163), (0, .495, 1.467, .172, .183),
                   (0, .486, 1.55, .182, .192), (0, .479, 1.632, .158, .173),
                   (0, .471, 1.689, .095, .103), (0, .469, 1.711, .012, .019)],
           steps=4, n=32)
    m.oval("visor", (0, .579, 1.557), (.175, .138, .089), .73)
    for s in (-1, 1):
        m.oval("graphite", (.174*s, .514, 1.556), (.014, .042, .042))
        m.oval("steel", (.187*s, .514, 1.556), (.003, .019, .019))
        m.oval("rubber", (.044*s, .318, 1.488), (.024, .012, .006), .61)
    m.oval("red", (0, .597, 1.455), (.146, .118, .05), .72)


def _gaze(lean):
    # The rider looks through the corner before the bike reaches full bank.
    # Keep the horizon nearly level even at the last two steering stops.
    yaw = radians(81) * sin(lean * 1.46)
    counter = Matrix.Rotation(radians(-14 * lean), 3, 'Y')
    pivot = Vector((.18*lean, .501, 1.544 - .026*abs(lean)))
    return pivot, counter @ Matrix.Rotation(-yaw, 3, 'Z')


def _crown(lean):
    # The wind layer covers the back of the skull. Its centre shifts towards
    # the trailing ear as the face comes into profile, leaving the eye clear.
    pivot, orient = _gaze(lean)
    return pivot + orient @ Vector((0, -.035-.053*abs(lean), 0))


def _hero_head(m, lean):
    pivot, orient = _gaze(lean)
    start = len(m.vertices)
    m.loft("sun", [(0, .046, -.127, .063, .081), (0, .027, -.081, .097, .106),
                   (0, .018, -.028, .119, .122), (0, .011, .034, .124, .12),
                   (0, .005, .086, .118, .123), (0, -.009, .132, .091, .094),
                   (0, -.016, .151, .037, .052)], steps=4, n=32)
    # Nose bridge, tip, cheek planes and the narrow, sun-squinting eyes
    # of the portrait. Catchlights survive the small rear-quarter sprite.
    m.tube("sun", [(0, .122, .063, .014), (0, .139, .024, .016),
                   (0, .164, -.005, .021), (0, .168, -.017, .019)], n=16)
    m.oval("sun", (0, .168, -.016), (.022, .024, .018))
    for s in (-1, 1):
        m.oval("skin", (s*.018, .154, -.022), (.016, .018, .012))
        m.oval("ear", (s*.016, .167, -.027), (.008, .007, .005))
        m.oval("sun", (s*.068, .087, -.008), (.041, .033, .035))
        m.oval("ear", (s*.059, .118, .025), (.034, .013, .016))
        m.oval("butter", (s*.058, .125, .024), (.027, .011, .01))
        m.oval("umber", (s*.059, .135, .023), (.011, .006, .011))
        m.oval("lamp", (s*.064, .14, .028), (.003, .002, .003), n=8)
        m.tube("umber", [(s*.028, .138, .029, .002),
                         (s*.058, .135, .034, .004), (s*.094, .11, .026, .001)])
        m.tube("hair", [(s*.018, .132, .039, .011), (s*.052, .13, .049, .012),
                        (s*.078, .114, .053, .01), (s*.104, .086, .04, .002)])
        m.oval("skin", (s*.124, .002, -.011), (.022, .034, .048))
        m.oval("ear", (s*.141, .004, -.009), (.008, .021, .029))
        m.tube("sun", [(s*.14, .008, -.03, .005), (s*.144, .015, .014, .007),
                       (s*.142, -.009, .02, .006), (s*.14, -.02, -.004, .004)])

    # Swept-back hairline, parting and sideburns. Only these roots follow
    # neck rotation. The flowing lengths still use the independent wind poses.
    m.oval("hair", (0, -.058, .032), (.145, .132, .14))
    m.oval("umber", (0, -.104, -.029), (.133, .088, .115))
    for s in (-1, 1):
        for i in range(6):
            f = i/5
            m.tube(("hair","chestnut","hair")[i%3], [
                (s*(.009+.089*f), .112-.053*f, .123-.056*f, .013),
                (s*(.028+.089*f), .057-.021*f, .14-.06*f, .028),
                (s*(.051+.071*f), -.039, .143-.081*f, .032),
                (s*(.058+.063*f), -.125, .089-.081*f, .023),
                (s*(.074+.042*f), -.149, -.016-.062*f, .003)], n=12)
        m.tube("hair", [(s*.116, .03, .081, .021), (s*.121, .046, .028, .017),
                        (s*.115, .052, -.036, .017), (s*.097, .085, -.097, .034)])
        m.tube("hair", [(s*.095, .076, -.036, .018), (s*.097, .097, -.076, .036),
                        (s*.08, .117, -.131, .041), (s*.063, .139, -.221, .009)])

    # The long beard hangs past the collar. Bends lift the tips out of the
    # shoulder, preserving a dark silhouette under the turned chin.
    m.oval("umber", (0,.114,-.123), (.106,.078,.097))
    for i in range(-6,7):
        f = i/6
        wave = sin(i*2.14)
        reach = .326-.097*f*f+.018*wave
        curl = .017*sin(i*1.378)
        path = [(.101*f, .142-.069*f*f, -.053, .021),
                (.099*f, .167-.056*f*f, -.096, .031),
                (.094*f+.006*wave, .168-.045*f*f, -.149, .032),
                (.089*f-.006*wave, .167-.034*f*f+.039*abs(lean), -.197+.021*f*f, .027),
                (.078*f+curl, .168-.021*f*f+.091*abs(lean), -.83*reach, .018),
                (.073*f-.007+.006*wave, .17+.114*abs(lean)+curl, -reach, .001)]
        m.tube(("hair","umber","chestnut","hair","chestnut")[i%5], path, n=12)
        if i%2:
            m.tube("copper", [(x+f*r*.77,y+.58*r,z,r*.16) for x,y,z,r in path], n=8)
    m.oval("ear", (0,.185,-.076), (.046,.009,.008))
    for s in (-1,1):
        m.tube("chestnut", [(s*.002,.161,-.045,.012), (s*.031,.174,-.056,.02),
                             (s*.065,.161,-.067,.021), (s*.087,.132,-.106,.004)])
    m.vertices[start:] = [pivot + orient @ v for v in m.vertices[start:]]


def locks(sweep):
    # Model the long locks separately about the centre of the head. Wind
    # swings the ends across the shoulders while the roots stay planted.
    m = _Mesh()
    x, z = 0., 0.
    trail = 1 - sweep*sweep
    # Swept, overlapping locks with a dark underlayer and copper ridges. The
    # silhouette moves across the shoulders as weight shifts into the bend.
    # The shorter locks trail from the temples around the nape. Varying the
    # curl and colour here breaks up the silhouette at sprite resolution.
    for i in range(9):
        f = (i-4)/4
        wave = sin(2.18*i)
        m.tube(("umber", "hair", "chestnut")[i % 3], [
            (x+.118*f, .422, z+.01, .027),
            (x+.119*f, .341+.036*f*f, z-.043+.015*wave, .036),
            (x+.108*f+.047*sweep, .288, z-.083+.026*wave, .036),
            (x+.092*f+.152*sweep, .181, z-.123+.039*f-.055*trail, .034),
            (x+.108*f*trail+sweep*(.239+.035*wave), .109, z-.094+.046*f-.127*trail, .023),
            (x+(.138*f+.032*wave)*trail+sweep*(.342+.049*wave), .039, z-.112+.052*f-.18*trail, .001)],
            axis=Z, flat=.8, steps=4)
    for i in range(13):
        f = (i-6)/6
        wave = sin(i*2.45)
        end = x + sweep*(.433+.072*wave+.047*sin(i)) + trail*(.2*f+.018*wave)
        tip = z + .041 + .128*f*abs(sweep) + .041*sin(i*1.79) - .245*trail
        curve = (1-.68*f*f) ** .5
        path = [(x+.118*f+.022*cos(theta*2+1.7), .466+.146*curve*sin(theta),
                 z+.036+.126*curve*cos(theta), .025+.004*wave)
                for theta in (.1, -.23, -.54, -.87)]
        path.extend([
            (x+.117*f+.02*sweep, .466-.151*curve, z+.054*curve+.021*wave, .039),
            (x+.107*f+.123*sweep, .241, z-.009+.092*f+.012*wave-.042*trail, .037),
            (x+(.045+.1*trail)*f+.239*sweep, .169+.032*wave, z+.006+.106*f+.027*wave-.118*trail, .031),
            ((end+x+.163*f*trail+.247*sweep)/2, .086+.032*wave, tip+.024*sin(i*3)+.043*trail, .019),
            (end, -.034+.041*wave, tip, .001)])
        m.tube(("hair", "chestnut", "hair", "chestnut", "umber")[i % 5],
               path, axis=Z, flat=.81, steps=5)
        if i % 3 != 1:
            glint = [(u, v-.69*r, h+.41*r, r*.2) for u, v, h, r in path]
            m.tube("honey" if i % 2 else "copper", glint, steps=5, n=8)
    return m.finish('Windblown locks', 0, (0,.466,0))


def build(name, lean=0):
    """Return a linked mesh for 'hero' or 'scooter-rival', leaning left (-1) through right (+1)."""
    if name not in {"hero", "scooter-rival"} or not -1 <= lean <= 1:
        raise ValueError("Expected hero or scooter-rival and lean in [-1, 1]")
    rival = name == "scooter-rival"
    m = _Mesh()
    _scooter(m, rival)
    _legs(m, rival, lean)
    _torso(m, rival, lean)
    if rival:
        first = len(m.vertices)
        _helmet(m)
        centre = Vector((0,.475,1.42))
        offset = centre + Vector((.164*lean,0,-.01*abs(lean)))
        gaze = Matrix.Rotation(radians(-12*lean),3,'Y') @ Matrix.Rotation(radians(-25*lean),3,'Z')
        m.vertices[first:] = [offset + gaze @ (v-centre) for v in m.vertices[first:]]
    else:
        _satchel(m, lean)
        _hero_head(m, lean)
    return m.finish(name, lean)
