"""Original rear-view traffic models for the Grand Tour.

Each build adds one car to the active collection. X is axle direction, Y is
forward and the rear axle sits above (0, 0, 0). Dimensions are in metres.
"""
from math import cos, sin, pi, sqrt
import bpy
from mathutils import Vector


def colour(rgb):
    return tuple(((int(rgb[i:i + 2], 16) / 255 + .055) / 1.055) ** 2.4
                 for i in (0, 2, 4)) + (1.,)


def material(label, rgb, metal=0., rough=.32, coat=0., glow=0.):
    mat = bpy.data.materials.new(label)
    mat.use_nodes = True
    mat.diffuse_color = colour(rgb)
    shader = mat.node_tree.nodes.get('Principled BSDF').inputs
    shader['Base Color'].default_value = mat.diffuse_color
    shader['Metallic'].default_value = metal
    shader['Roughness'].default_value = rough
    shader['Coat Weight'].default_value = coat
    shader['Coat Roughness'].default_value = .15
    if glow:
        shader['Emission Color'].default_value = mat.diffuse_color
        shader['Emission Strength'].default_value = glow
    return mat


def mesh(label, verts, faces, mat, smooth=False, edge=0.):
    geo = bpy.data.meshes.new(label)
    geo.from_pydata(verts, [], faces)
    geo.materials.append(mat)
    geo.update()
    if smooth:
        for f in geo.polygons:
            f.use_smooth = True
    obj = bpy.data.objects.new(label, geo)
    bpy.context.collection.objects.link(obj)
    if edge:
        bevel = obj.modifiers.new('Rolled edges', 'BEVEL')
        bevel.width = edge
        bevel.segments = 3
        bevel.harden_normals = True
        obj.modifiers.new('Panel normals', 'WEIGHTED_NORMAL')
    return obj


def loft(label, rings, mat, smooth=True, closed=True, caps=True, edge=0.):
    n = len(rings[0])
    faces = []
    for i in range(len(rings) - 1):
        for j in range(n if closed else n - 1):
            a = i*n + j
            b = i*n + (j + 1) % n
            faces.append((a, b, b+n, a+n))
    if caps:
        faces.extend((list(reversed(range(n))), list(range(n*(len(rings)-1), n*len(rings)))))
    return mesh(label, [p for section in rings for p in section], faces, mat, smooth, edge)


# Points around an XZ outline run clockwise as seen from behind.
def panel(label, points, y, depth, mat, edge=.008):
    return loft(label, [[(x, q, z) for x, z in points] for q in (y-depth/2, y+depth/2)],
                mat, smooth=False, edge=edge)


def block(label, xyz, size, mat, edge=.01, roll=0.):
    x, y, z = xyz
    a, b, c = (d*.5 for d in size)
    uv = [(-a,c), (a,c), (a,-c), (-a,-c)]
    outline = [(x+u*cos(roll)-v*sin(roll), z+u*sin(roll)+v*cos(roll)) for u,v in uv]
    return panel(label, outline, y, b*2, mat, min(a*.96, b*.96, c*.96, edge))


def rail(label, path, radius, mat, loop=False):
    data = bpy.data.curves.new(label, 'CURVE')
    data.dimensions = '3D'
    data.bevel_depth = radius
    data.bevel_resolution = 2
    data.use_fill_caps = True
    data.materials.append(mat)
    spline = data.splines.new('POLY')
    spline.points.add(len(path) - 1)
    for point, co in zip(spline.points, path):
        point.co = (*co, 1.)
    spline.use_cyclic_u = loop
    obj = bpy.data.objects.new(label, data)
    bpy.context.collection.objects.link(obj)
    return obj


def lathe(label, centre, axis, profile, mat, n=32, caps=False):
    """Profile of (distance along axis, radius) pairs, revolving around axis."""
    origin = Vector(centre)
    normal = Vector(axis).normalized()
    u = normal.orthogonal().normalized()
    v = normal.cross(u)
    circle = [u*cos(2*pi*i/n) + v*sin(2*pi*i/n) for i in range(n)]
    sections = [[origin + normal*q + r*d for d in circle] for q,r in profile]
    obj = loft(label, sections, mat, caps=caps)
    if caps:
        obj.data.polygons[-1].use_smooth = obj.data.polygons[-2].use_smooth = False
    return obj


def disc(label, centre, axis, radius, length, mat, n=32):
    a = length*.5
    b = min(a*.5, radius*.12)
    return lathe(label, centre, axis, [(-a,radius-b),(-a+b,radius),(a-b,radius),(a,radius-b)], mat, n, True)


def sample(knots, y):
    """Shape-preserving eased interpolation of longitudinal cross sections."""
    if y <= knots[0][0]:
        return knots[0][1:]
    for i in range(1,len(knots)):
        if y <= knots[i][0]:
            a,b = knots[i-1],knots[i]
            t = (y-a[0]) / (b[0]-a[0])
            prev = knots[max(i-2,0)]
            nxt = knots[min(i+1,len(knots)-1)]
            result = []
            for k in range(1,len(a)):
                # Clamp slopes at local extrema to keep the arches on the tyres.
                m = (b[k]-prev[k])*(b[0]-a[0])/(b[0]-prev[0]) if (a[k]-prev[k])*(b[k]-a[k]) > 0 else 0
                n = (nxt[k]-a[k])*(b[0]-a[0])/(nxt[0]-a[0]) if (nxt[k]-b[k])*(b[k]-a[k]) > 0 else 0
                result.append(a[k]+(b[k]-a[k])*t*t*(3-2*t)+t*(1-t)*((1-t)*m-t*n))
            return result
    return knots[-1][1:]


def steps(start, end, count):
    return [start + (end-start)*i/count for i in range(count+1)]


# Each coachwork has its own longitudinal sections (Y, half width, deck height)
# and glazed cabin (Y, base half width, roof height).
DESIGNS = {
    'classic': ('F52828', .292, 2.04, .177,
        [(-.72,.606,.83),(-.67,.722,.893),(-.49,.783,.94),(-.07,.818,.949),
         (.61,.782,.942),(1.52,.787,.935),(2.09,.815,.875),(2.49,.768,.777),(2.68,.60,.655)],
        [(-.48,.616,.912),(-.39,.675,1.109),(-.16,.704,1.393),(.064,.711,1.485),
         (.61,.71,1.534),(1.08,.702,1.499),(1.32,.703,1.385),(1.675,.68,1.005),(1.736,.655,.847)]),
    'banger': ('C76B2E', .303, 2.34, .17,
        [(-.8,.724,.866),(-.744,.813,.902),(-.21,.858,.926),(.62,.832,.92),
         (1.65,.831,.892),(2.38,.85,.85),(2.89,.791,.768),(3.12,.70,.671)],
        [(-.665,.716,.869),(-.596,.747,1.026),(-.265,.746,1.406),(-.152,.743,1.444),
         (.87,.73,1.455),(1.245,.726,1.427),(1.71,.72,.972),(1.807,.707,.846)]),
    'bentley': ('086039', .332, 2.62, .17,
        [(-.86,.713,.834),(-.781,.842,.944),(-.25,.915,.999),(.225,.91,1.011),
         (1.177,.888,.986),(2.181,.915,.967),(2.63,.926,.963),(3.109,.86,.89),(3.32,.735,.79)],
        [(-.287,.687,.948),(-.15,.737,1.132),(.186,.77,1.438),(.442,.77,1.513),
         (.963,.769,1.537),(1.411,.774,1.49),(1.935,.775,1.029),(2.056,.755,.932)]),
    'ferrari': ('ED1023', .336, 2.53, .128,
        [(-.852,.808,.734),(-.787,.891,.791),(-.206,.964,.843),(.27,.922,.83),
         (.946,.865,.752),(1.71,.9,.724),(2.47,.948,.713),(2.932,.898,.57),(3.33,.667,.403)],
        [(-.38,.634,.81),(-.15,.686,.849),(.375,.728,1.121),(.625,.73,1.203),
         (1.107,.717,1.219),(1.35,.729,1.157),(1.982,.741,.776),(2.095,.757,.675)]),
    'porsche': ('BED0E5', .322, 2.36, .148,
        [(-.823,.62,.646),(-.747,.79,.735),(-.355,.897,.824),(.016,.948,.855),
         (.77,.841,.775),(1.783,.843,.751),(2.34,.902,.73),(2.914,.797,.58),(3.22,.64,.478)],
        [(-.62,.568,.767),(-.237,.675,.933),(.204,.706,1.181),(.58,.719,1.324),
         (.942,.722,1.346),(1.297,.716,1.278),(1.877,.736,.823),(2.015,.719,.715)]),
    'lambo': ('FFBA06', .326, 2.54, .112,
        [(-.888,.821,.71),(-.81,.932,.755),(-.112,.983,.774),(.295,.947,.767),
         (.921,.863,.709),(1.674,.876,.68),(2.503,.949,.625),(3.025,.898,.495),(3.32,.64,.322)],
        [(-.48,.668,.745),(.077,.712,.87),(.576,.734,1.085),(.742,.727,1.135),
         (1.1,.72,1.142),(1.386,.739,1.059),(2.101,.764,.685),(2.19,.76,.615)]),
}


class Car:
    def __init__(self, kind):
        self.kind = kind
        rgb,self.r,self.wb,self.sill,self.hull,self.cab = DESIGNS[kind]
        self.sport = kind in ('ferrari','porsche','lambo')
        self.wedge = kind == 'lambo'
        self.rear = self.hull[0][0]
        self.paint = material(kind + ' lacquer', rgb, .28 if not self.sport else .42, .238, .61)
        self.rubber = material('Graphite rubber', '191C25', .03, .54)
        self.black = material('Deep openings', '080B15', .1, .39)
        self.carbon = material('Carbon trim', '242B38', .48, .24, .32)
        self.metal = material('Machine cut alloy', 'DCE8F3', .79, .213, .24)
        self.steel = material('Gunmetal', '727E92', .72, .29)
        self.cream = material('Ivory enamel', 'FFF1CC', .22, .27, .4)
        self.gold = material('Golden alloy', 'FFBE37', .58, .25)
        self.glass = material('Reflective cool glazing', '21466B', .47, .138, .65, .047)
        self.red = material('Ruby crystal', 'F10A13', .13, .187, .38, .96)
        self.stop = material('Brake filament', 'FF2C1B', .08, .164, .34, 3.5)
        self.amber = material('Amber lenses', 'FF7109', .22, .19, .29, .83)
        self.white = material('Opal lenses', 'FFF4DE', .21, .18, .32, .34)
        self.roof = self.cream if kind == 'classic' else self.paint
        self.trim = self.carbon if self.sport or kind == 'banger' else self.metal

    def body(self):
        r,gap = self.r,self.r+.034
        ys = set(steps(self.rear,self.hull[-1][0],74) + [q[0] for q in self.hull])
        for axle in (0,self.wb):
            ys.update(axle+gap*sin(a) for a in steps(-pi/2,pi/2,36))
            ys.update([axle-gap-.024,axle+gap+.024])
        rings = []
        for y in sorted(set(round(q,6) for q in ys)):
            w,h = sample(self.hull,y)
            d = min(abs(y),abs(y-self.wb))
            low = r+sqrt(max(0,gap**2-d**2)) if d <= gap+.000001 else self.sill
            flare = max(0.,1-(d/(gap+.17))**2)**2
            crown = max(h+.005+flare*(.086 if self.sport else .029), low+.105)
            h = max(h,low+.027)
            drop = crown-low
            half = [(.38*w,h),(.62*w,h+.007),(.788*w,crown),(.879*w,crown-.009),
                    (.941*w,crown-drop*.087),(.978*w,crown-drop*.16),
                    (w,crown-drop*.32),(.996*w,crown-drop*.59),
                    (.981*w,low+.041),(.953*w,low),(.639*w,low)]
            if self.kind == 'classic':
                waist = min(.733, crown-drop*.19)
                half[6:8] = [(w,waist), (.996*w,low+(waist-low)*.52)]
            if self.wedge:
                half = [(.58*w,h),(.82*w,crown),(.994*w,crown-drop*.22),
                        (w,crown-drop*.37),(.952*w,low),(.59*w,low)]
            line = [(0,h)]+half+[(0,self.sill)]+[(-x,z) for x,z in reversed(half)]
            rings.append([(x,y,z) for x,z in line])
        obj = loft('Rolled body and wheel cutouts', rings, self.paint, not self.wedge)
        obj.data.polygons[-1].use_smooth = obj.data.polygons[-2].use_smooth = False
        if self.kind == 'classic':
            obj.data.materials.append(self.cream)
            n = len(rings[0])
            for f in list(obj.data.polygons)[:-2]:
                if f.index % n < 7 or f.index % n >= n-7:
                    f.material_index = 1

        block('Undertray',(0,self.wb*.52,self.sill+.026),(1.03,self.wb+1.1,.11),self.black,.035)
        for s in (-1,1):
            for axle in (0,self.wb):
                arch = []
                for a in steps(-pi/2,pi/2,34):
                    y = axle+gap*sin(a)
                    width = sample(self.hull,y)[0]
                    arch.append((s*width*.967,y,r+gap*cos(a)))
                rail('Fender return', arch, .018 if self.sport else .022, self.paint)
            profile = [(s*(sample(self.hull,y)[0]*.975),y,self.sill+.05) for y in steps(gap+.047,self.wb-gap-.047,15)]
            rail('Sill',profile,.043 if self.sport else .026,self.trim)
            if not self.sport:
                rail('Shoulder line',[(s*(sample(self.hull,y)[0]+.004),y,.733)
                     for y in steps(self.rear+.123,self.wb+.357,32)],.015,self.trim)

    def cabin(self):
        q = self.cab
        def location(y,u,offset=0.):
            w,h = sample(q,y)
            base = min(sample(self.hull,y)[1]-.038,h-.022)
            k = abs(u)
            z = h-(h-base)*(.061*k*k+.939*(k**12 if not self.wedge else max(0,(k-.82)/.18)))
            return (w*u,y,z+offset)
        def skin(start,end,umax,offset,mat):
            rings=[]
            for y in steps(start,end,42):
                row = [location(y,t*umax,offset) for t in steps(-1,1,40)]
                rings.append(row)
            return loft('Curved greenhouse',rings,mat,True,False,False)
        skin(q[0][0],q[-1][0],1.,0.,self.glass)
        start,end = q[3][0]-.055,q[5][0]+.043
        skin(start,end,.891,.015,self.roof)
        if self.kind == 'classic':
            skin(start+.05,end-.05,.656,.024,self.paint)
        for y in (start,end):
            rail('Roof edge',[location(y,u,.015) for u in steps(-.893,.893,30)],.019,self.roof)
        for s in (-1,1):
            rail('Rain channel',[location(y,.89*s,.014) for y in steps(start,end,24)],.027,self.roof)
            for a,b,t1,t2 in ((q[0][0],start,.809,.872),(end,q[-1][0],.872,.827)):
                rail('Screen pillar',[location(a+(b-a)*t,s*(t1+(t2-t1)*t),.005) for t in steps(0,1,24)],
                     .045 if self.sport else .059,self.roof)
            rail('Window waist',[(s*w,y,sample(self.hull,y)[1]+.018)
                  for y in steps(q[0][0]+.046,q[-1][0]-.06,29) for w,h in [sample(q,y)]],.017,self.trim)
            y = start+(end-start)*.49
            rail('Door pillar',[location(y,s*t,.014) for t in steps(.882,.996,14)],.029,self.trim)
            my = end+(q[-1][0]-end)*.56
            z = sample(self.hull,my)[1]+.064
            x = sample(q,my)[0]
            rail('Mirror stalk',[(s*x,my,z),(s*(x+.15),my-.035,z+.046)],.025,self.carbon)
            block('Wing mirror',(s*(x+.174),my,z+.071),(.206,.138,.11),self.roof,.05)
            block('Tinted mirror',(s*(x+.174),my-.066,z+.071),(.153,.023,.069),self.glass,.011)
            y = start+.57
            w,h = sample(self.hull,y)
            block('Recessed handle',(s*w,y,h-.129),(.038,.184,.033),self.trim,.012)
            if self.kind in ('lambo','ferrari'):
                points = [(.216,.273),(.283,.591),(.795,.63),(.637,.415),(.375,.25)]
                p = [(s*sample(self.hull,y)[0]*1.007,y,z) for y,z in points]
                mesh('Side cooling duct',p,[list(range(len(p)))],self.black)
                rail('Intake lip',p[1:4],.017,self.paint)
        # Rear screen seal dips at its corners.
        y = q[0][0]+(.14 if self.sport else .092)
        rail('Screen seal',[location(y,u,.006) for u in steps(-.816,.816,26)],.014,self.trim)

    def wheels(self):
        r = self.r
        sport = self.sport
        for axle in (0,self.wb):
            half = .138 if sport and axle == 0 else .113 if sport else .098
            outer = sample(self.hull,axle)[0] * .995
            for s in (-1,1):
                x = s*(outer-half)
                c = (x,axle,r)
                axis = (s,0,0)
                k = r*(.746 if sport else .623)
                tyre = [(-half,k*.94),(-half,r*.85),(-half*.91,r*.949),(-half*.68,r),
                        (half*.67,r),(half*.91,r*.951),(half,r*.86),(half,k*.94)]
                lathe('Rounded radial tyre',c,axis,tyre,self.rubber,48)
                for u in (-.52,0,.52):
                    lathe('Tread channel',c,axis,[(half*u-.006,r+.0005),(half*u+.006,r+.0005)],self.black,48)
                lathe('Alloy rim',c,axis,[(-half*.74,k),(.93*half,k),(half,k*.98),(half,k*.893),
                      (.934*half,k*.85)],self.metal,48)
                disc('Brake rotor',(x+s*half*.68,axle,r),axis,k*.863,.028,self.steel,40)
                if self.kind == 'classic':
                    lathe('Whitewall',c,axis,[(half+.002,r*.776),(half+.003,r*.709)],self.cream,48)
                    lathe('Domed hubcap',c,axis,[(half,k*.86),(half+.028,k*.66),(half+.043,k*.42),
                          (half+.05,k*.2),(half+.051,.001)],self.metal,40,True)
                    continue
                if sport:
                    block('Caliper',(x+s*half*.822,axle-.141,r),(.041,.069,.166),self.red,.017)
                if self.kind in ('lambo','ferrari'):
                    # Forged split spokes sweep outward from the recessed hub.
                    # Fixings and a machined lip catch the light on a pass.
                    face = x+s*half
                    metal = self.steel if self.wedge else self.metal
                    lathe('Machined rim', c, axis, [(half+.001,k*.906),(half+.002,k*.958)],self.steel,68)
                    disc('Recessed hub',(face-s*.008,axle,r),axis,.064,.035,metal,48)
                    disc('Centre coin',(face+s*.012,axle,r),axis,.033,.007,self.gold,40)
                    for j in range(5):
                        a = j*2*pi/5
                        disc('Recessed lug',(face+s*.012,axle+.047*sin(a),r+.047*cos(a)),axis,.009,.008,self.black,6)
                        for fork in (-1,1):
                            rings = []
                            for rad,delta,q,t in ((.049,.08,-.01,.015),(.115,.10,-.003,.012),
                                                   (.17,.166,.004,.011),(.239,.289,.006,.011)):
                                angle = a+delta*fork
                                rings.append([(face+s*(q+h), axle+rad*sin(angle)+w*cos(angle),
                                               r+rad*cos(angle)-w*sin(angle))
                                              for w,h in ((t,0),(.72*t,.007),(-.72*t,.007),(-t,0),(-t,-.017),(t,-.017))])
                            loft('Y spoke', rings, metal, False, edge=.002)
                    continue
                count = {'bentley':14,'banger':8}.get(self.kind,5)
                for i in range(count):
                    spoke = block('Alloy spoke',(x+s*half,0,k*.525),
                                  (.039,.031 if count > 7 else .062,k*.806),
                                  self.carbon if self.kind in ('porsche','lambo') else self.metal,.009)
                    spoke.rotation_euler.x = i*2*pi/count
                    spoke.location = (0,axle,r)
                disc('Centre cap',(x+s*(half+.019),axle,r),axis,k*.286,.052,
                     self.gold if sport else self.steel,24)

    def plate(self, y, z, light=False):
        block('Plate recess',(0,y,z),(.45,.044,.154),self.black,.021)
        block('Plate enamel',(0,y-.022,z),(.365,.017,.109),self.cream if light else self.steel,.008)
        for x in (-.18,.18):
            disc('Fastener',(x,y-.037,z),(0,-1,0),.012,.008,self.metal,12)

    def pipes(self, x, z, radius, twin=False):
        for s in (-1,1):
            for d in ((-1,1) if twin else (0,)):
                c=(s*x+d*(radius+.008),self.rear-.064,z)
                lathe('Polished outlet',c,(0,-1,0),[(-.165,radius),(.027,radius),(.03,radius*.796),
                      (-.023,radius*.796)],self.metal,24)
                disc('Exhaust recess',c,(0,-1,0),radius*.81,.015,self.black,24)

    def wing(self, z, width, depth):
        y = self.rear+.136
        for s in (-1,1):
            block('Wing stanchion',(s*.491,y,.855),(.048,.124,(z-.855)*2+.152),self.carbon,.016)
            block('Endplate',(s*width/2,y,z),(.044,depth+.042,.112),self.carbon,.018)
        block('Rear aerofoil',(0,y,z),(width,depth,.056),self.carbon,.024)
        block('Trailing edge',(0,y-depth*.5,z+.016),(width-.045,.019,.025),self.paint,.008)

    def city(self):
        y=self.rear
        block('Ivory engine hatch',(0,y-.008,.748),(1.215,.097,.264),self.cream,.043)
        for s in (-1,1):
            x=s*.575
            block('Lamp surround',(x,y-.046,.51),(.158,.107,.269),self.metal,.05)
            block('Tail lens',(x,y-.105,.497),(.114,.045,.156),self.red,.021)
            block('Brake lens',(x,y-.127,.511),(.084,.022,.051),self.stop,.01)
            block('Indicator',(x,y-.104,.594),(.109,.051,.057),self.amber,.024)
            for i in range(7):
                block('Engine vent',(s*(.16+.047*i),y-.058,.755),(.021,.022,.103),self.black,.008)
            block('Overrider',(s*.413,y-.145,.318),(.082,.109,.189),self.metal,.029)
            block('Rubber guard',(s*.413,y-.199,.32),(.059,.015,.152),self.black,.007)
        disc('Hatch badge',(0,y-.066,.752),(0,-1,0),.055,.029,self.metal)
        disc('Hatch centre',(0,y-.087,.752),(0,-1,0),.033,.023,self.paint)
        block('Boot latch',(0,y-.061,.634),(.196,.046,.036),self.metal,.015)
        block('Chrome bumper',(0,y-.086,.31),(1.415,.125,.104),self.metal,.05)
        self.plate(y-.054,.483)
        self.pipes(.287,.182,.045)

    def saloon(self):
        y=self.rear
        old=self.kind=='banger'
        if old:
            rust=material('Oxide','6B2E1C',.1,.61)
            blue=material('Primer','365981',.22,.42)
            block('Replacement rear valance',(-.342,y-.035,.311),(.733,.071,.184),blue,.028)
            for x,z,w in ((-.51,.782,.11),(.344,.472,.16),(.58,.811,.062),(-.27,.425,.091),(.19,.728,.084)):
                panel('Rust patch',[(x-w,z),(x-w*.42,z+.047),(x+w*.19,z+.026),(x+w,z+.045),
                      (x+w*.6,z-.027),(x,z-.012),(x-w*.67,z-.04)],y-.006,.024,rust,.003)
            rail('Whip aerial',[(-.581,-.247,1.242),(-.718,-.648,1.756)],.009,self.carbon)
            rail('Rear wiper',[(-.51,-.651,.96),(.26,-.621,1.002)],.022,self.black)
            for s in (-1,1):
                block('Lens bezel',(s*.541,y-.026,.633),(.35,.093,.192),self.black,.034)
                block('Stop lamp',(s*.485,y-.082,.644),(.179,.038,.117),self.red,.018)
                block('Reflector',(s*.494,y-.104,.661),(.129,.013,.034),self.stop,.006)
                block('Indicator',(s*.632,y-.075,.644),(.111,.043,.123),self.amber,.02)
            self.pipes(.471,.188,.063)
        else:
            block('Boot lid',(0,y-.012,.679),(1.198,.083,.395),self.paint,.041)
            for s in (-1,1):
                x=s*.675
                block('Chrome lamp surround',(x,y-.028,.631),(.167,.117,.352),self.metal,.057)
                block('Ruby lamp',(x,y-.095,.629),(.13,.049,.302),self.red,.024)
                for z in (.563,.69):
                    disc('Lamp optic',(x,y-.12,z),(0,-1,0),.046,.021,self.stop)
                block('Chrome boot strip',(s*.312,y-.072,.782),(.641,.039,.028),self.metal,.013)
            disc('Coachwork emblem',(0,y-.089,.793),(0,-1,0),.053,.029,self.gold)
            self.pipes(.55,.192,.07,True)
        block('Bumper',(0,y-.087,.34),(1.572,.143,.127),self.steel if old else self.metal,.056)
        block('Bumper moulding',(0,y-.153,.346),(1.478,.026,.054),self.black,.012)
        self.plate(y-.077,.569,True)

    def performance(self):
        y=self.rear
        block('Rear air outlet',(0,y-.031,.575),(1.58,.118,.251),self.black,.053)
        for z in (.508,.558,.608,.658):
            block('Mesh blade',(0,y-.091,z),(.755,.028,.016),self.carbon,.006)
        panel('Diffuser',[(-.797,.323),(.797,.323),(.612,.132),(-.612,.132)],y-.034,.117,self.carbon)
        for x in (-.346,-.175,0,.175,.346):
            block('Diffuser vane',(x,y-.099,.207),(.028,.123,.166),self.black,.009)
        if self.kind=='ferrari':
            for s in (-1,1):
                for a in (.482,.693):
                    x=a*s
                    for d,r,mat in ((.091,.112,self.carbon),(.116,.096,self.red),(.143,.071,self.stop),
                                    (.156,.046,self.red),(.167,.023,self.white)):
                        disc('Concentric optic',(x,y-d,.6),(0,-1,0),r,.025,mat)
                block('Sculpted haunch',(s*.793,y+.04,.757),(.142,.288,.071),self.paint,.032)
            self.plate(y-.075,.388)
            self.pipes(.581,.226,.069,True)
            self.wing(.994,1.654,.161)
        elif self.kind=='porsche':
            block('Engine cover',(0,y+.087,.779),(1.385,.312,.094),self.paint,.045)
            for i in range(6):
                block('Deck louvres',(0,y+.011+i*.044,.831),(.861,.023,.023),self.carbon,.009)
            block('Spoiler lip',(0,y-.051,.838),(1.374,.101,.061),self.paint,.028)
            block('Light bar',(0,y-.107,.608),(1.45,.035,.076),self.red,.017)
            for s in (-1,1):
                block('Wide optic',(s*.556,y-.125,.596),(.304,.053,.101),self.stop,.024)
                block('Outer lens',(s*.724,y-.111,.589),(.083,.041,.115),self.amber,.018)
            self.plate(y-.082,.405,True)
            self.pipes(.518,.225,.079)
        else:
            for s in (-1,1):
                for z in (.552,.626):
                    rail('Lightning signature',[(s*.284,y-.103,z+.022),(s*.453,y-.112,z-.014),
                         (s*.687,y-.111,z+.029),(s*.755,y-.106,z+.029)],.019,self.stop)
                panel('Lower intake',[(s*.389,.434),(s*.799,.446),(s*.644,.234),(s*.493,.251)],
                      y-.056,.091,self.black)
                rail('Lower intake frame',[(s*.389,y-.113,.434),(s*.795,y-.112,.446),
                     (s*.644,y-.11,.234)],.018,self.paint)
            self.pipes(.134,.343,.069,True)
            self.wing(.953,1.785,.181)
        for s in (-1,1):
            rail('Upper shoulder',[(s*w*.804,a,h+.024) for a in steps(y+.114,.522,17)
                 for w,h in [sample(self.hull,a)]],.036,self.paint)

    def assemble(self):
        self.body()
        self.cabin()
        self.wheels()
        if self.kind=='classic':
            self.city()
        elif self.sport:
            self.performance()
        else:
            self.saloon()
        # Lamps and the front apron can show on the outer edge of a fast pass.
        end=self.hull[-1][0]
        nose=self.hull[-1][2]
        for s in (-1,1):
            block('Front light',(s*.563,end-.029,nose-.093),(.264,.115,.098),self.white,.043)
        block('Front valance',(0,end-.057,self.sill+.069),(1.418,.145,.096),self.trim,.036)


# Four road cars share panel construction. The dedicated supercars use
# their own sections and retain the Car wheel and material helpers above.
class TouringCar(Car):
    def __init__(self, kind):
        super().__init__(kind)
        self.vintage = kind == 'classic'
        self.saloon_car = kind == 'bentley'
        self.old = kind == 'banger'
        self.trim = self.metal if self.vintage or self.saloon_car else self.black
        self.gap = material('Panel seam','16151a',.04,.58)
        self.liner = material('Dark aperture','05060b',0,.79)
        self.lens = material('Garnet glass','700716',.28,.181,.73)
        self.ruby = material('Ruby reflector','B40716',.18,.185,.57,.19)
        self.clear = material('Clear prismatic lens','C3CAD4',.35,.241,.4)
        self.signal = material('Vermilion optic','F81118',.13,.212,.34,1.42)
        self.paint = material('Coach enamel',{'classic':'D6181B','banger':'B3551B',
                              'bentley':'07422C','porsche':'C2C9D0'}[kind],
                              .29 if self.sport else .16,.47 if self.old else .222,
                              .18 if self.old else .76)
        self.roof = self.cream if self.vintage else self.paint
        self.glass = material('Smoked screen','101B27',.05,.193,.036)
        tree = self.glass.node_tree
        glass = tree.nodes.get('Principled BSDF')
        glass.inputs['Specular IOR Level'].default_value = .24
        film = tree.nodes.new('ShaderNodeBsdfTransparent')
        film.inputs['Color'].default_value = (.68,.78,.86,1)
        tint = tree.nodes.new('ShaderNodeMixShader')
        tint.inputs[0].default_value = .37 if self.sport else .57
        tree.links.new(glass.outputs[0],tint.inputs[1])
        tree.links.new(film.outputs[0],tint.inputs[2])
        tree.links.new(tint.outputs[0],tree.nodes.get('Material Output').inputs[0])
        self.seat = material('Interior leather','8B572E' if self.saloon_car or self.vintage else '221E26',.01,.56)
        self.repaint = material('Old marine primer','345069',.21,.46)
        if self.saloon_car:
            self.wb = 2.94
            self.r = .348
            self.hull = [(-1.031,.824,.926),(-.874,.894,.955),(-.1,.942,1.008),
                         (.386,.933,.995),(1.371,.92,.925),(2.635,.93,.889),
                         (2.94,.951,.881),(3.572,.935,.864),(3.914,.824,.805)]
            self.cab = [(-.382,.707,.971),(-.28,.734,1.092),(.082,.797,1.386),
                        (.274,.808,1.489),(1.027,.815,1.518),(1.656,.808,1.468),
                        (1.887,.804,1.366),(2.372,.791,.982),(2.457,.77,.848)]
        if self.sport:
            self.hull = [(-.904,.828,.782),(-.698,.896,.797),(-.268,.949,.82),
                         (.092,.956,.835),(.792,.893,.782),(1.423,.895,.728),
                         (2.36,.92,.703),(2.802,.887,.621),(3.361,.743,.478)]
            self.cab = [(-.578,.599,.804),(-.295,.645,.94),(.04,.682,1.13),
                        (.429,.721,1.294),(.834,.724,1.334),(1.191,.721,1.288),
                        (1.451,.737,1.15),(1.942,.769,.768),(2.058,.753,.668)]
        self.rear = self.hull[0][0]
        self.beam,self.deck = self.hull[0][1:]
        if self.old:
            self.corrosion(self.paint)
            self.corrosion(self.repaint)

    def corrosion(self,mat):
        # Blistered lacquer exposing iron at the edge of the primer. Object
        # coordinates keep the grain consistent across adjoining panels.
        tree = mat.node_tree
        add,connect = tree.nodes.new,tree.links.new
        shader = tree.nodes.get('Principled BSDF').inputs
        noise = add('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = 6.4
        noise.inputs['Detail'].default_value = 6.8
        noise.inputs['Roughness'].default_value = .71
        connect(add('ShaderNodeTexCoord').outputs['Object'],noise.inputs[0])
        tones = add('ShaderNodeValToRGB')
        ramp = tones.color_ramp
        ramp.elements[0].color = mat.diffuse_color
        ramp.elements[1].color = colour('2A100A')
        for position,shade in ((.471,mat.diffuse_color),(.559,mat.diffuse_color),
                               (.584,colour('B37037')),(.592,colour('622815')),
                               (.658,colour('411D10'))):
            ramp.elements.new(position).color = shade
        connect(noise.outputs['Fac'],tones.inputs[0])
        connect(tones.outputs[0],shader['Base Color'])
        bump = add('ShaderNodeBump')
        bump.inputs['Strength'].default_value = .26
        bump.inputs['Distance'].default_value = .005
        connect(noise.outputs['Fac'],bump.inputs['Height'])
        connect(bump.outputs[0],shader['Normal'])

    def tail(self,x,z,offset=0):
        u = abs(x)/self.beam
        curvature = .068 if self.old else .125
        y = self.rear+curvature*(.48*u*u+.52*u**9)
        y += (.137 if self.old else .346)*(z-.54)**2
        if self.vintage:
            y += .04*max(0,(z-.656)/.22)**2
        return x,y-offset,z

    def strip(self,label,points,r,mat,depth=.005,loop=False):
        rail(label,[self.tail(x,z,depth) for x,z in points],r,mat,loop)

    def bezel(self,label,x,z,w,h,mat,depth,shape=.4,roll=0):
        # Superelliptic face on a curved moulding. Keep the edge highlight
        # continuous as a lens turns onto the quarter-panel.
        def signed(v):
            return (1 if v>0 else -1)*abs(v)**shape
        rim = [(w*.5*signed(cos(a)),h*.5*signed(sin(a))) for a in steps(0,2*pi,49)[:-1]]
        rings = []
        for scale,d in ((1.,depth-.015),(.998,depth-.005),(.96,depth),
                        (.88,depth+.002),(.66,depth+.004),(.31,depth+.006),(.018,depth+.007)):
            rings.append([self.tail(x+scale*(u*cos(roll)-v*sin(roll)),
                          z+scale*(u*sin(roll)+v*cos(roll)),d) for u,v in rim])
        loft(label,rings,mat)

    def body(self):
        r,gap = self.r,self.r+.031
        stations = set(steps(self.rear,self.hull[-1][0],103)+[k[0] for k in self.hull])
        for axle in (0,self.wb):
            stations.update(axle+gap*sin(t) for t in steps(-pi/2,pi/2,43))
            stations.update([axle-gap-.021,axle+gap+.021])
        rows = []
        for y in sorted(stations):
            w,h = sample(self.hull,y)
            d = min(abs(y),abs(y-self.wb))
            low = r+sqrt(max(0,gap*gap-d*d)) if d <= gap+.000001 else self.sill
            crown = max(h+(.093 if self.sport else .034)*max(0,1-(d/.68)**2)**2,low+.094)
            drop = crown-low
            section = [(0,h),(.471*w,h-.004),(.699*w,h-.014),(.787*w,crown-.013),
                       (.841*w,crown),(.89*w,crown-.011),(.93*w,crown-.053*drop),
                       (.965*w,crown-.113*drop),(.99*w,crown-.187*drop),
                       (w,crown-.293*drop),(.996*w,crown-.456*drop),
                       (.979*w,low+.265*drop),(.967*w,low+.122*drop),
                       (.967*w,low+.016),(.949*w,low),(.612*w,low),(.54*w,self.sill)]
            arc = max(0,1-(y-self.rear)/.435)**2
            ring = [(x,y+arc*(self.tail(x,z)[1]-self.rear),z) for x,z in section]
            rows.append(ring+[(0,y,self.sill)]+[(-x,q,z) for x,q,z in reversed(ring[1:])])
        obj = loft('Curved fenders and returns',rows,self.paint,caps=False)
        if self.vintage:
            obj.data.materials.append(self.cream)
            for poly in obj.data.polygons:
                k = poly.index%len(rows[0])
                if k<9 or k>=len(rows[0])-9:
                    poly.material_index=1
        mesh('Nose',rows[-1],[tuple(range(len(rows[-1])))],self.paint)
        # Connect the rear perimeter in horizontal bands, including the
        # rounded shoulder. Keep the split colour on the little city car.
        face = []
        for x,_,z in reversed(rows[0][4:15]):
            face.append([self.tail(px,z) for px in steps(-x,x,70)])
        back = loft('Rolled tail panel',face,self.paint,True,False,False)
        if self.vintage:
            back.data.materials.append(self.cream)
            for poly in back.data.polygons:
                if poly.center.z > .628:
                    poly.material_index=1
        block('Undertray',(0,self.wb*.5,.171),(1.04,self.wb+1.136,.093),self.liner,.036)
        for s in (-1,1):
            for axle in (0,self.wb):
                rail('Arch lip',[(s*sample(self.hull,y)[0]*.956,y,r+gap*cos(t)+.005)
                     for t in steps(-pi/2,pi/2,45) for y in [axle+gap*sin(t)]],
                     .011,self.trim if self.saloon_car else self.paint)
            rail('Sill moulding',[(s*sample(self.hull,y)[0]*.967,y,self.sill+.046)
                 for y in steps(gap+.026,self.wb-gap-.026,28)],.021,self.trim)
            for a in ((.52,1.467,2.394) if self.saloon_car else (.448,self.wb-.442)):
                w,h = sample(self.hull,a)
                rail('Door line',[(s*w*f,a+.016*t,self.sill+(h-self.sill)*t)
                     for f,t in ((.969,.122),(.98,.264),(.998,.543),(1.,.692),
                                 (.991,.811),(.961,.895))],.0027,self.gap)
            for y in ((.657,1.594) if self.saloon_car else (.664,)):
                w,h = sample(self.hull,y)
                block('Door handle',(s*.989*w,y,h-.166),(.039,.167,.026),
                      self.trim if not self.sport else self.paint,.012)

    def cabin(self):
        q = self.cab
        def point(y,u,h=0):
            w,a = sample(q,y)
            bottom = sample(self.hull,y)[1]-.038
            k = abs(u)
            return (u*w,y,a-(a-bottom)*(.116*k**2+.884*k**9)+h)
        def skin(name,a,b,left,right,mat,h):
            rows = []
            for y in steps(a,b,49):
                rows.append([point(y,u,h) for u in steps(left,right,43)])
            loft(name,rows,mat,True,False,False)
        start,finish = q[0][0],q[-1][0]
        roof,end = q[3][0]-.032,q[5][0]+.052
        # Rear screen is a separate light-catching surface. The pillars run
        # the full width to the waist, leaving a narrow curved reveal.
        skin('Curved glazing',start,finish,-1.,1.,self.glass,0)
        skin('Crowned roof',roof,end,-.821,.821,self.roof,.014)
        if self.vintage:
            skin('Sliding canvas insert',roof+.069,end-.071,-.575,.575,self.paint,.025)
        base = start+.089
        skin('Painted scuttle',start,base,-.748,.748,self.roof,.009)
        sill = sample(self.hull,base)[1]
        block('Parcel shelf',(0,(base+roof)*.5,sill+.014),(1.195,roof-base,.047),self.black,.019)
        if not self.vintage:
            block('High stop housing',(0,base+.047,sill+.065),(.34,.074,.057),self.black,.025)
            block('Third brake light',(0,base+.011,sill+.064),(.279,.012,.017),self.red,.006)
        block('Rear view mirror',(0,end+.121,q[5][2]-.151),(.224,.037,.07),self.black,.018)
        rail('Mirror bracket',[(0,end,q[5][2]-.009),(0,end+.121,q[5][2]-.152)],.01,self.black)
        for s in (-1,1):
            # Real head restraints behind the reflective glass. The rear
            # shelf sits just above the boot so no body colour shows through.
            hx = s*(.306 if self.vintage else .336)
            seat_y = roof+.189
            block('Seat back',(hx,seat_y,sill+.012),(.491,.156,.263),self.seat,.071)
            block('Head restraint',(hx,seat_y+.026,sill+.172),(.265,.135,.149),self.seat,.062)
            for t in (-1,1):
                rail('Seat post',[(hx+t*.086,seat_y,sill+.05),
                     (hx+t*.086,seat_y+.023,sill+.144)],.008,self.steel)
            rows = []
            for t in steps(0,1,38):
                y = start+(roof-start)*t
                inner = (.695 if self.sport else .708)+.046*t-.044*t**10
                rows.append([point(y,s*u,.013) for u in steps(inner,.999,20)])
            loft('Sail panel',rows,self.roof,True,False,False)
            rail('Screen trim',[row[0] for row in rows],.012,self.trim)
            rail('Roof rail',[point(y,s*.809,.017) for y in steps(roof,end,22)],.023,self.roof)
            rail('A pillar',[point(y,s*.816,.008) for y in steps(end,finish,28)],.029,self.roof)
            rail('B pillar',[point(roof+.43*(end-roof),s*u,.01)
                 for u in steps(.793,1,15)],.02,self.black)
            rail('Window waist',[(s*sample(q,y)[0],y,sample(self.hull,y)[1]+.014)
                 for y in steps(start+.076,finish-.107,40)],.014,self.trim)
            my = end+(finish-end)*.493
            z = sample(self.hull,my)[1]+.074
            x = sample(q,my)[0]
            rail('Mirror foot',[(s*x,my,z),(s*(x+.15),my-.021,z+.054)],.018,self.trim)
            mirror = s*(x+.181)
            block('Mirror housing',(mirror,my,z+.072),(.19,.129,.098),self.paint,.049)
            block('Mirror seal',(mirror,my-.056,z+.072),(.168,.033,.081),self.trim,.016)
            block('Mirror glass',(mirror,my-.074,z+.072),(.151,.011,.068),self.steel,.005)
        for y in (roof,end):
            rail('Roof seam',[point(y,u,.014) for u in steps(-.82,.82,44)],.014,self.roof)
        rail('Window base',[point(base,u,.011) for u in steps(-.743,.743,30)],.012,self.trim)
        for t in steps(.12,.874,10):
            rail('Heater trace',[point(base+(roof-base)*t,u,.004) for u in steps(-.69,.69,30)],
                 .00095,self.steel)
        if self.old or self.sport:
            arm = .176 if self.sport else .213
            pivot = point(base,.025,.018)
            disc('Wiper pivot',pivot,(0,-1,0),.026,.037,self.black)
            rail('Wiper arm',[pivot,point(base+.013,.211,.034),point(base+.021,.378,.026)],.009,self.black)
            rail('Wiper blade',[point(base+.021,u,.02) for u in steps(.378-arm,.378+arm,25)],.012,self.black)

    def wheels(self):
        if self.vintage:
            before = set(bpy.context.collection.objects)
            super().wheels()
            for part in set(bpy.context.collection.objects)-before:
                if part.name.startswith(('Domed hubcap','Whitewall')):
                    part.location.x += -.018 if part.data.vertices[0].co.x>0 else .018
            return
        for y in (0,self.wb):
            half = .143 if self.sport and y==0 else .118 if not self.old else .096
            r = self.r
            k = r*(.613 if self.old else .746)
            face = sample(self.hull,y)[0]-.018
            for s in (-1,1):
                axis = (s,0,0)
                x = (face-half)*s
                center = (x,y,r)
                lathe('Touring radial',center,axis,
                      [(-half,.93*k),(-half,.876*r),(-.829*half,.982*r),
                       (-.661*half,r),(.661*half,r),(.83*half,.982*r),(half,.876*r),(half,.93*k)],self.rubber,64)
                for t in (-.467,-.14,.14,.467):
                    lathe('Rain groove',center,axis,[(t*half-.005,r+.0002),(t*half+.005,r+.0002)],self.liner,64)
                lathe('Rolled alloy rim',center,axis,[(.4*half,k),(.97*half,k),
                     (half,k*.986),(half,.926*k),(.77*half,.913*k)],self.steel if self.old else self.metal,64)
                disc('Rotor',(s*(face-.059),y,r),axis,.82*k,.022,self.steel,48)
                if self.old:
                    disc('Pressed steel wheel',(s*(face-.031),y,r),axis,.938*k,.044,self.carbon,50)
                else:
                    block('Caliper',(s*(face-.044),y-.591*k,r),(.036,.059,.666*k),self.red,.015)
                n = 10 if self.saloon_car else 5 if self.sport else 12
                for i in range(n):
                    a = 2*pi*i/n
                    if self.old:
                        disc('Steel wheel cutout',(s*(face-.009),y+.122*sin(a),r+.122*cos(a)),
                             axis,.021,.005,self.liner,16)
                        continue
                    for branch in (-1,1):
                        rings = []
                        for rad,q,w,t in ((.044,-.013,.015,.0),(.104,-.007,.014,.047),
                                          (.155,.0,.011,.096),(.935*k,-.007,.009,.159)):
                            angle = a+branch*t
                            rings.append([(s*(face+q+h), y+rad*sin(angle)+u*cos(angle),
                                           r+rad*cos(angle)-u*sin(angle))
                                          for u,h in ((-w,0),(-.6*w,.006),(.6*w,.006),
                                                      (w,0),(w,-.014),(-w,-.014))])
                        loft('Split spoke',rings,self.metal if self.saloon_car else self.carbon,False,edge=.002)
                disc('Centre boss',(s*(face-.011),y,r),axis,.062,.029,self.steel,48)
                disc('Centre cap',(s*(face+.005),y,r),axis,.032,.008,
                     self.gold if self.sport else self.metal,36)
                for j in range(5):
                    a = 2*pi*j/5
                    disc('Lug fixing',(s*(face+.006),y+.047*sin(a),r+.047*cos(a)),axis,.009,.008,self.liner,6)

    def bentley_registration(self, y, z, ink):
        from formula import decal
        # Both Bentleys carry the same private registration. Model the 1
        # with a flag and foot so that it survives the small road renders.
        for ch,x in zip('N1 NDY',(-.186,-.11,-.056,.004,.087,.17)):
            if ch=='1':
                panel('Registration numeral 1',[(x+a,z+b) for a,b in
                      ((-.026,.028),(.002,.046),(.012,.046),(.012,-.031),
                       (.026,-.031),(.026,-.046),(-.024,-.046),(-.024,-.031),
                       (-.006,-.031),(-.006,.023),(-.026,.01))],
                      y-.001,.002,ink,0)
            elif ch!=' ':
                decal(ch,(x,y,z),(1,0,0),(0,0,1),.065,.093,ink,.016)

    def registration(self,text,z,pale=False):
        from formula import decal
        y = self.tail(0,z,.019)[1]
        w = .456 if self.vintage else .506
        block('Registration frame',(0,y,z),(w+.026,.032,.156),self.trim,.014)
        block('Plate enamel',(0,y-.017,z),(w,.009,.129),self.cream if pale else self.liner,.004)
        decal(text,(0,y-.024,z),(1,0,0),(0,0,1),w*.802,.082,
              self.liner if pale else self.cream,.018)
        for s in (-1,1):
            disc('Plate fixing',(s*w*.45,y-.024,z),(0,-1,0),.006,.005,self.steel,12)

    def medallion(self,z,r):
        from livery import BILLION, sticker
        y = self.tail(0,z,.014)[1]
        disc('Chrome medallion',(0,y,z),(0,-1,0),r,.034,self.metal,54)
        sticker(BILLION,(0,y-.018,z),r*1.79)

    def chrome_rail(self,z,w):
        path = [(x,z-.035*(x/w)**6) for x in steps(-w,w,66)]
        self.strip('Swept chrome bumper',path,.048,self.metal,.058)
        self.strip('Black rub strip',path,.016,self.black,.099)
        for s in (-1,1):
            x = s*w*.714
            block('Bumper guard',self.tail(x,z,.071),(.075,.105,.177),self.metal,.029)
            block('Rubber overrider',self.tail(x,z,.122),(.037,.025,.135),self.black,.011)

    def city(self):
        self.bezel('Ivory engine hatch',0,.728,.947,.252,self.cream,.013,.22)
        for s in (-1,1):
            x = s*.488
            for label,w,h,depth,mat in [('Retro lamp bezel',.138,.242,.022,self.metal),
                                        ('Lamp seal',.117,.218,.032,self.gap),
                                        ('Vertical lens',.109,.207,.042,self.ruby)]:
                self.bezel(label,x,.492,w,h,mat,depth,.63)
            for z,mat in ((.441,self.red),(.539,self.amber)):
                self.bezel('Fluted lamp',x,z,.092,.084,mat,.054,.69)
                for t in (-.028,-.014,0,.014,.028):
                    self.strip('Lens prism',[(x+t,z-.026),(x+t,z+.026)],.002,self.clear,.061)
            for i in range(5):
                z = .685+.022*i
                self.bezel('Engine louvre',s*.272,z,.233,.013,self.gap,.023,.35)
            for i in range(13):
                x = s*(.164+.023*i)
                self.bezel('Cooling slot',x,.807,.01,.041,self.black,.024)
        self.medallion(.737,.069)
        self.bezel('Lift handle',0,.626,.197,.046,self.metal,.04,.84)
        self.registration('CIAO 60',.482)
        self.chrome_rail(.302,.644)
        self.outlet(.371,.17,.038)

    def outlet(self,x,z,r):
        origin = (x,self.rear-.017,z)
        lathe('Burnished outlet',origin,(0,-1,0),[(-.17,r),(.043,r),(.05,.96*r),
              (.049,.847*r),(.044,.83*r)],self.metal,44)
        lathe('Soot',origin,(0,-1,0),[(.046,.84*r),(-.089,.83*r)],self.liner,44)
        disc('Exhaust',origin,(0,-1,0),r*.85,.004,self.liner)

    def hatch(self):
        self.chrome_rail(.301,.714)
        self.bezel('Replacement panel',-.436,.39,.526,.102,self.repaint,.017)
        self.strip('Primer repair',[(-.677,.286),(-.541,.299),(-.363,.304)],.042,self.repaint,.077)
        rail('Radio aerial',[(-.552,-.126,1.314),(-.612,-.193,1.386),(-.708,-.572,1.733)],.004,self.black)
        for s in (-1,1):
            x = s*.563
            self.bezel('Lamp gasket',x,.53,.366,.195,self.liner,.015,.23)
            for shift,lamp in ((-.111,self.clear),(-.009,self.ruby),(.102,self.amber)):
                u = x+s*shift
                self.bezel('Segmented lens',u,.53,.104,.158,lamp,.03,.26)
                for t in steps(-.041,.041,9):
                    self.strip('Lens fresnel',[(u+t,.468),(u+t,.592)],.0025,
                               self.red if lamp == self.ruby else self.steel,.036)
            self.strip('Divider',[(x-.169,.542),(x+.169,.542)],.006,self.gap,.043)
            self.strip('Hatch line',[(s*.545,.846),(s*.474,.736),(s*.333,.651),
                       (s*.322,.393),(0,.386)],.004,self.gap)
        self.bezel('Hatch latch',0,.66,.231,.042,self.black,.022,.31)
        self.medallion(.763,.063)
        self.registration('RUST 42',.519,True)
        self.outlet(.429,.164,.049)

    def limousine(self):
        self.bezel('Boot lid',0,.678,1.286,.404,self.paint,.016,.27)
        self.chrome_rail(.342,.843)
        for s in (-1,1):
            x = s*.693
            for label,w,h,d,mat in [('Polished surround',.171,.363,.024,self.metal),
                                    ('Lamp seal',.148,.34,.031,self.black),
                                    ('Claret lens',.136,.329,.04,self.lens)]:
                self.bezel(label,x,.637,w,h,mat,d,.61)
            for z,mat in ((.729,self.amber),(.606,self.red),(.524,self.ruby)):
                self.bezel('Glass optic',x,z,.113,.096,mat,.052,.78)
                self.bezel('Reflector',x,z,.067,.051,self.signal if z<.66 else self.amber,.063,.9)
            self.strip('Lamp divider',[(x-.067,.669),(x+.067,.669)],.007,self.metal,.059)
            self.strip('Boot seam',[(s*.589,.889),(s*.592,.754),(s*.542,.453),
                       (s*.406,.441),(0,.437)],.004,self.gap,.024)
            for i in range(3):
                self.strip('Wing feather',[(s*.033,.797-i*.015),(s*(.151-.026*i),.807-i*.016)],
                           .006,self.metal,.042)
            self.strip('Boot moulding',[(0,.698),(s*.331,.698),(s*.542,.694)],.012,self.metal,.039)
            for delta in (-.051,.051):
                self.outlet(s*(.546+delta),.191,.045)
        self.medallion(.794,.065)
        self.bezel('Boot handle',0,.684,.24,.034,self.metal,.045)
        self.glass.node_tree.nodes.get('Mix Shader').inputs[0].default_value = .17
        self.paint.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value = colour('004225')
        y = self.tail(0,.563,.019)[1]
        block('Registration frame',(0,y,.563),(.58,.032,.156),self.trim,.014)
        block('Plate enamel',(0,y-.017,.563),(.56,.009,.133),self.liner,.004)
        self.bentley_registration(y-.024,.563,self.cream)
        for s in (-1,1):
            disc('Plate fixing',(s*.252,y-.024,.563),(0,-1,0),.006,.005,self.steel,12)

    def fastback(self):
        # Raised wing, engine cover slats and two vertical stop guides.
        for i in range(-13,14):
            x=i*.031
            rail('Engine cooling vane',[(x,-.813,.803),(x,-.687,.809),(x,-.555,.82)],
                 .01,self.red if abs(i)==1 else self.carbon)
        block('Engine grille',(0,-.684,.798),(.872,.254,.018),self.black,.008)
        for s in (-1,1):
            block('Spoiler strut',(s*.489,-.744,.861),(.047,.141,.172),self.carbon,.016)
        sections=[]
        for x in steps(-.721,.721,48):
            y = -.872+.078*(x/.72)**4
            z = .941+.031*(x/.72)**4
            sections.append([(x,y+dy,z+dz) for dy,dz in
                   ((0,.011),(.008,.023),(.037,.02),(.173,-.003),(.184,-.013),(.012,-.017))])
        loft('Whale tail',sections,self.paint)
        self.bezel('Continuous lamp housing',0,.647,1.565,.139,self.black,.011,.32)
        self.bezel('Ruby panel',0,.658,1.522,.082,self.lens,.024,.37)
        self.strip('Connecting light guide',[(x,.676-.026*(x/.749)**6)
                   for x in steps(-.749,.749,58)],.009,self.signal,.035)
        self.bezel('Bumper cover',0,.505,1.476,.132,self.paint,.016,.45)
        self.bezel('Lower valance',0,.253,1.462,.223,self.carbon,.014,.36)
        for s in (-1,1):
            for i in range(4):
                x=s*(.488+i*.069)
                self.bezel('Rear optic',x,.634,.063,.056,self.red if i<3 else self.amber,.039,.5)
                self.bezel('Lens core',x,.633,.042,.021,self.signal,.049,.57)
            self.bezel('Bumper reflector',s*.64,.452,.161,.022,self.ruby,.029)
            self.bezel('Exhaust recess',s*.554,.229,.299,.157,self.black,.025,.66)
            for d in (-.061,.061):
                self.outlet(s*(.554+d),.22,.052)
        self.medallion(.539,.059)
        self.registration('FLAT 6',.386,True)

    def assemble(self):
        self.body()
        self.cabin()
        self.wheels()
        {'classic':self.city, 'banger':self.hatch, 'bentley':self.limousine,
         'porsche':self.fastback}[self.kind]()


def build(name):
    """Build one road car without changing the camera or scene."""
    if not name.startswith('car-') or name[4:] not in DESIGNS:
        raise ValueError(f'Unknown road car: {name}')
    kind = name[4:]
    (Car if kind in ('lambo','ferrari') else TouringCar)(kind).assemble()
