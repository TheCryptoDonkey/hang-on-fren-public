"""A 488 GTB in metres for the chase camera. All geometry is authored here.

Dimensions and axle positions follow the owner's handbook (Dimensions and
weights). The shell, cutaways and lighting details are modelled by eye.
"""
from math import cos, sin, pi, sqrt

import bpy
from livery import BILLION, sticker
from formula import decal
from sports import Car, block, disc, lathe, loft, material, mesh, rail, sample, steps


# Distance from rear axle, half beam, belt, haunch.
SECTIONS = [
    (-.748, .898, .841, .845), (-.645, .93, .844, .867),
    (-.422, .958, .836, .881), (-.073, .976, .836, .903),
    (.276, .963, .844, .903), (.81, .913, .809, .823),
    (1.48, .902, .774, .782), (2.075, .933, .692, .776),
    (2.62, .965, .645, .825), (3.02, .949, .575, .737),
    (3.52, .899, .493, .546), (3.793, .68, .408, .427),
]
# Engine lid, fastback, roof and windscreen. Half width and crown height.
GLAZING = [
    (-.503, .48, .832), (-.369, .537, .861), (.154, .637, .984),
    (.737, .697, 1.155), (1.025, .719, 1.201), (1.333, .729, 1.213),
    (1.578, .742, 1.18), (1.82, .752, 1.087), (2.447, .801, .657),
]
REAR = (0, -1, 0)


def tail(x):
    # The quarters turn away quite sharply outside the rear lamps.
    return -.748 + .077*x*x + .091*(abs(x)/.912)**14


def sweep(label, rows, mat):
    return loft(label, rows, mat, smooth=True, closed=False, caps=False)


def fairing(label, outline, depth, mat, edge=.003):
    """A moulding on the curved tail, with depth relative to the local skin."""
    rows = [[(x, tail(x)+depth+d, z) for x,z in outline] for d in (0, .023)]
    return loft(label, rows, mat, smooth=False, edge=edge)


def shell(c):
    r, opening = c.r, c.r+.023
    ys = set(steps(-.748, 3.793, 110))
    for a in (0, c.wb):
        ys.update(a+opening*sin(t) for t in steps(-pi/2, pi/2, 30))
        ys.update((a-opening-.014, a+opening+.014))
    rings = []
    for y in sorted(ys):
        w, h, crown = sample(SECTIONS, y)
        d = min(abs(y), abs(y-c.wb))
        low = r+sqrt(max(0, opening**2-d*d)) if d <= opening+.00001 else .137
        blend = max(0, 1-(y+.748)/.365)**2
        low = max(low, .145+.138*blend)
        base = .138+.145*blend
        rise = crown-low
        edge = [(0,h), (.462*w,h-.009), (.645*w,h+.002), (.786*w,crown-.002),
                (.863*w,crown), (.904*w,crown-.013), (.949*w,crown-.041),
                (.983*w,crown-.135*rise), (w,crown-.337*rise),
                (w*.997,low+.388*rise), (w*.987,low+.143*rise),
                (w*.964,low+.017), (w*.948,low), (w*.65,low), (w*.55,base)]
        line = edge+[(0,base)]+[(-x,z) for x,z in reversed(edge[1:])]
        rings.append([(x, y+blend*(tail(x)+.748), z) for x,z in line])
    hull = loft('Haunches, sills and arch returns', rings, c.paint, caps=False)
    # Close the rear surface with a gridded, curved bumper. A single ngon
    # would triangulate the shoulders into flat highlights at oblique angles.
    sweep('Bumper skin', [[(x, tail(x), z) for x in steps(-w,w,62)]
          for z,w in ((.283,.855),(.301,.869),(.388,.887),(.505,.893),
                      (.635,.898),(.738,.889),(.794,.85),(.823,.811),(.841,.771))], c.paint)
    mesh('Nose', rings[-1], [tuple(range(len(rings[-1])))], c.paint)
    for s in (-1,1):
        rail('Lower sill', [(s*.886,y,.157) for y in (.375,1.35,2.27)], .027, c.carbon)
        for axle in (0,c.wb):
            arc = [(s*sample(SECTIONS,y)[0]*.975, y,r+opening*cos(t)+.005)
                   for t in steps(-pi/2,pi/2,48) for y in [axle+opening*sin(t)]]
            rail('Fender hem', arc, .013, c.paint)
        # Quarter-panel scoop with the characteristic horizontal splitter.
        outline = [(.311,.704),(.35,.469),(.495,.368),(.788,.562),(.952,.744),(.625,.724)]
        intake = [(s*(sample(SECTIONS,y)[0]+.003),y,z) for y,z in outline]
        mesh('Split turbo inlet', intake,[list(range(len(intake)))],c.black)
        rail('Intake lip',intake,.009,c.paint,True)
        rail('Horizontal guide',[(s*.97,.32,.622),(s*.948,.536,.615),(s*.933,.804,.619)],.017,c.paint)
        rail('Door reveal', [(s*sample(SECTIONS,y)[0],y,z) for y,z in
             ((.593,.702),(.812,.538),(.868,.293),(.963,.236),(1.989,.236),(2.073,.65))],.003,c.gap)
        block('Door pull',(s*.918,1.043,.709),(.026,.149,.022),c.paint,.009)
        rail('Headlight glass',[(s*.83,2.98,.719),(s*.809,3.206,.653),(s*.725,3.491,.524)],.041,c.glass)


def canopy(c):
    def point(y, u, lift=0):
        half, top = sample(GLAZING,y)
        side = sample(SECTIONS,y)[1]-.045
        f = abs(u)
        return (u*half, y, top-(top-side)*(.117*f*f+.883*f**8)+lift)

    def skin(label, start, end, lo, hi, offset, mat):
        sweep(label, [[point(y,u,offset) for u in steps(lo,hi,48)] for y in steps(start,end,44)],mat)

    skin('Smoked engine cover, windshield and side glass',-.503,2.447,-1,1,0,c.glass)
    skin('Roof pressing',.926,1.604,-.822,.822,.009,c.paint)
    for y in (.926,1.604):
        rail('Screen gasket',[point(y,u,.007) for u in steps(-.818,.818,40)],.008,c.black)
        rail('Roof return',[point(y,u,.014) for u in steps(-.823,.823,40)],.012,c.paint)
    for s in (-1,1):
        # Broad flying buttresses frame the trapezoidal glass engine cover.
        sweep('Flying buttress', [[point(y,s*u,.011) for u in steps(.61+.115*(y+.46),.995,20)]
              for y in steps(-.46,.963,50)],c.paint)
        rail('Engine cover edge',[point(y,s*(.61+.115*(y+.46)),.01)
             for y in steps(-.46,.921,30)],.009,c.black)
        for i in range(6):
            y = -.347+i*.091
            rail('Louvred glazing',[point(y+.022*t,s*(.438+.17*t),.012)
                 for t in steps(0,1,9)],.011,c.carbon)
        rail('Cover rib',[point(y,s*.39,.006) for y in steps(-.395,.798,28)],.005,c.smoke)
        rail('Roof side rail',[point(y,s*.811,.011) for y in steps(.9,1.601,28)],.022,c.paint)
        rail('A pillar',[point(y,s*.825,.009) for y in steps(1.575,2.399,25)],.031,c.paint)
        rail('Quarter window break',[point(.897+.131*t,s*(.799+.197*t),.011)
             for t in steps(0,1,14)],.018,c.black)
        rail('Mirror neck',[(s*.747,1.926,.839),(s*.872,1.877,.934),(s*.971,1.839,.943)],.022,c.carbon)
        block('Mirror cap',(s*1.014,1.851,.959),(.233,.141,.101),c.paint,.049)
        block('Mirror seal',(s*1.014,1.787,.957),(.202,.036,.079),c.black,.018)
        block('Silvered mirror',(s*1.014,1.769,.957),(.182,.014,.066),c.smoke,.007)


def _led(c, s):
    x, z = s*.802, .736
    origin = (x,tail(x)-.037,z)
    def ring(label, profile, mat):
        lathe(label,origin,REAR,profile,mat,64)
    ring('Rolled red lamp socket',[(-.097,.103),(-.018,.108),(.004,.103),(.012,.095),(.009,.091)],c.paint)
    ring('Recessed lamp gasket',[(-.01,.094),(.012,.093),(.015,.089),(.012,.083)],c.black)
    ring('Ruby fresnel',[(.003,.088),(.014,.086),(.018,.078),(.02,.068),(.016,.061)],c.red)
    ring('Circular light guide',[(.016,.081),(.022,.079),(.022,.071),(.014,.068)],c.led)
    ring('Concentric dark reflector',[(.009,.069),(.022,.064),(.024,.058),(.022,.05)],c.garnet)
    ring('Indicator barrel',[(.016,.051),(.023,.05),(.028,.044),(.025,.014),(.025,0)],c.black)
    ring('Optic brightwork',[(.024,.044),(.028,.041),(.024,.037)],c.steel)
    ring('Central projector',[(.026,.025),(.03,.021),(.032,.008),(.031,0)],c.smoke)


def tail_panel(c):
    # The narrow bridge projects over the main outlet and bends into the lamps.
    sweep('Spoiler bridge', [[(x,tail(x)+dy,z-.013*(x/.783)**2)
        for x in steps(-.783,.783,52)] for dy,z in
        [(.017,.777),(-.016,.786),(-.023,.807),(-.017,.841),(.018,.859),(.092,.858),(.193,.833)]],c.paint)
    rail('High stop strip',[(x,tail(x)-.023,.832) for x in steps(-.224,.224,19)],.008,c.garnet)
    fairing('Central aero slot',[(-.449,.58),(-.322,.668),(.322,.668),(.449,.58)],-.008,c.gap)
    fairing('Slot shadow',[(-.386,.598),(-.313,.659),(.313,.659),(.386,.598)],-.013,c.black)
    fairing('Air ramp',[(-.455,.579),(-.326,.627),(.326,.627),(.455,.579)],-.017,c.paint)
    rail('Boot return',[(x,tail(x)-.021,.572+.007*(x/.527)**2) for x in steps(-.527,.527,32)],.008,c.gap)
    # Registration recess with satin metal surround and club plate.
    block('Plate holder',(0,-.753,.482),(.539,.025,.146),c.black,.012)
    block('Plate',(0,-.768,.482),(.509,.01,.119),c.plate,.005)
    decal('R0SE 21',(0,-.776,.482),(1,0,0),(0,0,1),.385,.079,c.cream)
    sticker(BILLION,(-.424,0,.474),.149,contour=lambda x,y,z:(x,tail(x)-.008,z))
    for s in (-1,1):
        sticker(BILLION,(0,1.18,.511),.238,(0,s,0),
                contour=lambda x,y,z:(s*(sample(SECTIONS,y)[0]+.005),y,z))
        disc('Plate fixing',(s*.231,-.774,.483),REAR,.006,.003,c.steel)
        cut = [(.391,.757),(.426,.773),(.796,.785),(.858,.682),
               (.796,.636),(.569,.636),(.522,.647),(.417,.727)]
        def shape(points):
            return [(s*x,z) for x,z in (points if s>0 else reversed(points))]
        # Subdivide the cutout so its inner face follows the sweep of the
        # bumper into the shoulders. Long straight chords break through it.
        sections = [(.39,.752,.758),(.425,.715,.774),(.522,.647,.78),
                    (.569,.636,.781),(.802,.636,.785)]
        sweep('Radiator outlet', [[(s*x,tail(x)-.011,z) for x in steps(.391,.8,35)
                                   for z in [sample(sections,x)[i]]] for i in (0,1)], c.black)
        fairing('Duct inner surface',shape([(.412,.747),(.553,.675),(.826,.67),
                (.797,.638),(.573,.64),(.529,.65)]),-.016,c.carbon)
        rail('Rolled duct lip',[(s*x,tail(x)-.011,z) for x,z in cut],.007,c.paint,True)
        rail('Rear quarter separation',[(s*x,tail(x)-.005,z) for x,z in
             ((.77,.836),(.757,.788),(.396,.768),(.388,.741),(.529,.643),(.823,.629))],.003,c.gap)
        rail('Bumper shoulder',[(s*x,tail(x)-.005,z) for x,z in
             ((.427,.575),(.564,.583),(.785,.609),(.861,.636))],.005,c.paint)
        rail('Reflector bezel',[(s*x,tail(x)-.004,.411) for x in steps(.55,.767,12)],.012,c.gap)
        rail('Rear reflector',[(s*x,tail(x)-.013,.411) for x in steps(.553,.762,12)],.007,c.red)
        _led(c,s)


def diffuser(c):
    # Twin exhausts sit above a suspended tray. The vertical strakes stop
    # short of the road, leaving daylight between the channels.
    block('Underfloor',(0,.916,.153),(1.264,2.68,.068),c.black,.026)
    block('Central tray',(0,-.527,.245),(1.416,.315,.063),c.carbon,.021)
    block('Fog lamp housing',(0,-.698,.188),(.125,.098,.16),c.carbon,.024)
    block('Fog lamp trim',(0,-.744,.193),(.099,.022,.123),c.black,.01)
    for i in range(3):
        for j in range(4):
            disc('Rain lamp pixel',((i-1)*.024,-.758,.169+.021*j),REAR,.007,.006,c.red,12)
    for s in (-1,1):
        cut = [(.303,.283),(.327,.348),(.364,.368),(.692,.381),(.756,.371),
               (.792,.345),(.86,.151),(.831,.192),(.775,.215),(.334,.224)]
        fairing('Carbon valance',[(s*x,z) for x,z in (cut if s>0 else reversed(cut))],-.012,c.carbon)
        rail('Valance upper seal',[(s*x,tail(x)-.013,z) for x,z in cut[:7]],.005,c.black)
        rail('Rear diffuser blade',[(s*x,tail(x)-.02,z) for x,z in cut[6:]],.009,c.steel)
        fairing('Quarter spat',[(s*x,z) for x,z in
                ((.746,.372),(.875,.373),(.856,.138),(.815,.152),(.791,.276))],.002,c.paint)
        for x in (.234,.444,.648):
            # Profiled carbon fences rising from the flat floor.
            verts = [(s*x+dx,y,z) for dx in (-.009,.009) for y,z in
                     ((-.706,.226),(-.665,.092),(-.265,.106),(-.205,.239))]
            loft('Diffuser strake',[verts[:4],verts[4:]],c.carbon,False,edge=.006)
        x = s*.392
        centre = (x,tail(x)-.021,.295)
        disc('Exhaust socket',centre,REAR,.076,.022,c.black,48)
        lathe('Polished exhaust tip',centre,REAR,[(-.11,.064),(.009,.063),(.016,.06),
              (.018,.057),(.018,.053),(.009,.051)],c.metal,48)
        lathe('Blackened exhaust bore',centre,REAR,[(.014,.052),(.003,.048),(-.065,.047)],c.black,48)


def build(name):
    if name != 'car-ferrari':
        raise ValueError(name)
    c = Car('ferrari')
    c.r, c.wb, c.sill = .3455, 2.65, .137
    c.hull = [(y,w,h) for y,w,h,_ in SECTIONS]
    c.paint = material('Rosso corsa','E80508',.29,.206,.83)
    c.glass = material('Graphite glass','1D3143',.08,.27,.04)
    # The engine deck has a dark ceramic frit. Keep detail inside the broad
    # reflected sky strip at the shallow angle of the trailing camera.
    nodes = c.glass.node_tree.nodes
    link = c.glass.node_tree.links.new
    tint = nodes.new('ShaderNodeBsdfDiffuse')
    tint.inputs['Color'].default_value = (.013,.021,.032,1)
    coat = nodes.new('ShaderNodeMixShader')
    coat.inputs[0].default_value = .105
    link(tint.outputs[0],coat.inputs[1])
    link(nodes.get('Principled BSDF').outputs[0],coat.inputs[2])
    link(coat.outputs[0],nodes.get('Material Output').inputs['Surface'])
    c.smoke = material('Mirror silver','536678',.63,.184,.5)
    c.carbon = material('Carbon composite','202329',.32,.338,.18)
    c.black = material('Deep shadow','050509',.05,.55)
    c.gap = material('Panel reveal','4B0607',.12,.338)
    c.garnet = material('Garnet','710419',.35,.162,.72)
    c.led = material('Tail LED','FF1D06',.17,.193,.55,5)
    c.plate = material('Satin plate','151E27',.28,.349)
    shell(c)
    canopy(c)
    existing = set(bpy.context.collection.objects)
    c.wheels()
    for part in set(bpy.context.collection.objects) - existing:
        # Keep the polished rims and hubs tucked inside the wide rear arches.
        side = 1 if part.data.vertices[0].co.x > 0 else -1
        if part.name.startswith('Centre cap'):
            part.location.x -= side*.045
            part.data.materials[0] = c.steel
        if not part.name.startswith(('Rounded radial tyre', 'Tread channel')):
            part.location.x -= side*.024
    tail_panel(c)
    diffuser(c)
