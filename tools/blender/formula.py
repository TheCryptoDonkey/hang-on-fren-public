"""ForgeSworn Racing, an original open-wheel car. Metres, +Y forward.

The 3.54 m wheelbase starts at the rear axle. Decals are applied to the model so
they survive the tilted chase views and the larger three-quarter renders.
"""
from math import cos, pi, sin, tau

import bpy
from mathutils import Matrix, Vector

from livery import ANVIL, BILLION, sticker
from sports import block, disc, lathe, loft, material, panel, rail, sample, steps


def decal(text, centre, right, up, width, height, mat, weight=.012):
    """Fit the actual glyph outlines to a panel using Blender's built-in face."""
    ink = bpy.data.curves.new(text, 'FONT')
    ink.body = text
    ink.align_x = 'CENTER'
    ink.align_y = 'CENTER'
    ink.offset = weight
    ink.space_character = 1.075
    ink.resolution_u = 9
    ink.materials.append(mat)
    obj = bpy.data.objects.new(text, ink)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.update()
    a, b = Vector(obj.bound_box[0]), Vector(obj.bound_box[6])
    x, y = Vector(right).normalized(), Vector(up).normalized()
    frame = Matrix((x, y, x.cross(y))).transposed().to_4x4()
    size = Matrix.Diagonal((width/(b.x-a.x), height/(b.y-a.y), 1, 1))
    obj.matrix_world = Matrix.Translation(centre) @ frame @ size @ Matrix.Translation(-(a+b)*.5)
    return obj


def pod_surface(pod, side, y, z):
    x, centre, width, height = sample(pod, y)
    curve = max(0, 1-abs((z-centre)/height)**(2/.563))**(.563/2)
    return (x+side*(width*curve+.003), y, z)


def wrap(obj, pod, side):
    """Conform lettering to both the shoulder and the longitudinal taper."""
    graph = bpy.context.evaluated_depsgraph_get()
    data = bpy.data.meshes.new_from_object(obj.evaluated_get(graph))
    for v in data.vertices:
        _, y, z = obj.matrix_world @ v.co
        v.co = pod_surface(pod, side, y, z)
    result = bpy.data.objects.new(obj.name, data)
    bpy.context.collection.objects.link(result)
    bpy.data.objects.remove(obj, do_unlink=True)


def hull(name, sections, mat, exponent=.68, n=48):
    """Smooth, tapered superellipse sections (y, centre x/z, radii x/z)."""
    def curved(v):
        return (1 if v >= 0 else -1)*abs(v)**exponent
    profile = [(curved(cos(i*tau/32)), -curved(sin(i*tau/32))) for i in range(32)]
    rings = []
    for y in steps(sections[0][0], sections[-1][0], n):
        x,z,w,h = sample(sections, y)
        rings.append([(x+u*w, y, z+v*h) for u,v in profile])
    obj = loft(name, rings, mat)
    obj.data.polygons[-1].use_smooth = obj.data.polygons[-2].use_smooth = False
    return obj


def span(name, profile, xs, mat, edge=.003):
    return loft(name, [[(x,y,z) for y,z in profile] for x in xs],
                mat, smooth=False, edge=edge)


class Formula:
    def __init__(self):
        self.body = material('Black emerald pearl', '123c40', .72, .225, .58)
        self.black = material('Painted carbon', '071722', .36, .33, .28)
        self.carbon = material('Carbon composite', '222a32', .34, .42, .1)
        self.rubber = material('Hot slick compound', '191b22', 0, .58)
        self.edge = material('Graphite', '384353', .68, .28)
        self.gold = material('Pale brass', 'ffb942', .62, .23, .4)
        self.letter = material('Race yellow', 'ffcf42', .12, .23, .2, .41)
        self.mint = material('Sea glass', '12efbe', .19, .24, .32, .28)
        self.white = material('Ice white', 'edfff8', .04, .28, .1, .38)
        self.steel = material('Titanium', 'b6c5db', .85, .25)
        self.red = material('Rain lamp', 'ff0720', .04, .2, .35, 4)
        self.void = material('Intake', '03040a', 0, .94)
        # Grain on the slicks catches the grazing studio reflections.
        nodes = self.rubber.node_tree.nodes
        wire = self.rubber.node_tree.links.new
        noise = nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = 106
        bump = nodes.new('ShaderNodeBump')
        bump.inputs['Strength'].default_value = .19
        bump.inputs['Distance'].default_value = .0016
        wire(noise.outputs['Fac'], bump.inputs['Height'])
        wire(bump.outputs['Normal'], nodes.get('Principled BSDF').inputs['Normal'])

    def wheels(self, s, rear):
        y = 0 if rear else 3.54
        width = .406 if rear else .312
        r = .36
        dx = .995-width/2
        c = Vector((s*dx,y,r))
        axis = Vector((s,0,0))
        half = width/2
        lip = [(-half-.002,.236),(-half-.006,.249),(-half-.011,.284),
               (-half-.01,.309),(-half-.005,.332),(-half+.005,.347),
               (-half+.017,.356),(-half+.044,.359),(-half+.08,.36)]
        lathe('Slick',c,axis,lip+[(-x,z) for x,z in reversed(lip)]+[lip[0]],self.rubber,80)
        disc('Inner brake drum',c,axis,.242,width-.009,self.carbon,64)
        out = c + axis*half
        for z, minor, paint in ((.252,.005,self.edge),(.297,.006,self.letter),
                                 (.321,.002,self.rubber),(.232,.006,self.gold)):
            lathe('Compound markings',out,axis,[(.012,z-minor),(.013,z+minor)],paint,72)
        lathe('Wheel cover',out,axis,[(0,.237),(.005,.22),(-.012,.196),(-.024,.088),
                                      (-.012,.064),(-.014,.046)],self.black,64)
        disc('Hub',out-axis*.014,axis,.076,.043,self.edge)
        disc('Hex nut',out,axis,.043,.042,self.gold,6)
        disc('Axle bore',out+axis*.023,axis,.027,.009,self.void)
        for i in range(12):
            a = tau*i/12
            rail('Radial vent',[(s*(.995-.013),y+.12*cos(a),r+.12*sin(a)),
                                (s*.986,y+.196*cos(a+.144),r+.196*sin(a+.144))],.006,self.edge)
        for a in (.45, .45+pi):
            rail('Compound stripe',[(s*1.009,y+.277*cos(t),r+.277*sin(t))
                                    for t in steps(a,a+.55,14)],.009,self.mint)
        # The brake duct sits inboard of the tyre. The paired wishbones
        # pivot about the upright rather than running through the wheel.
        x = s*(dx-half)
        disc('Upright',(x,y,r),axis,.198,.12,self.black)
        disc('Brake bell',(x-.065*s,y,r),axis,.136,.02,self.edge)
        if rear:
            disc('Half shaft',(x*.5,y,r),axis,.028,abs(x),self.steel)
        for z in (.228,.461):
            for d in (-1,1):
                height = z+.034 if rear else z-.052
                base = y+(.513*d if d == 1 or not rear else -.283)
                rail('Wishbone',[(x,y+.041*d,z),(.117*s,base,height)],.018,self.carbon)
        rail('Suspension strut',[(x,y,.2),(.164*s,y-.118,.524)],.018,self.steel)
        rail('Tie rod',[(x,y+.143,.345),(.12*s,y+.19,.353)],.012,self.edge)

    def floor(self):
        for s in (-1,1):
            outline = [(.13,-.38),(.536,-.382),(.571,.219),(.865,.422),(.952,.78),
                       (.951,2.472),(.864,2.694),(.324,2.743),(.081,2.501)]
            loft('Ground effect floor',[[(s*x,y,z) for x,y in outline[::s]]
                                         for z in (.052,.099)],self.carbon,False,edge=.009)
            for i in range(3):
                rail('Floor edge scroll',[(s*(x-.023*i),y,.112+.008*i)
                     for x,y in outline[3:7]],.008,self.gold if i == 0 else self.black)
            for i in range(4):
                x = s*(.351+i*.149)
                span('Floor fence',[(2.316,.08),(2.813,.071),(2.71,.164),(2.468,.21)],
                     (x-.007,x+.007),self.black)
        span('Rising diffuser',[(-.425,.225),(.614,.059),(.67,.11),(-.425,.264)],
             (-.547,.547),self.carbon)
        for x in (-.542,-.446,-.302,-.139,0,.139,.302,.446,.542):
            span('Diffuser strake',[(-.46,.067),(.5,.071),(.5,.136),(-.461,.252)],
                 (x-.008,x+.008),self.black)
        rail('Diffuser sill',[(-.547,-.429,.247),(.547,-.429,.247)],.009,self.mint)

    def bodywork(self):
        tub = [(-.313,0,.38,.119,.14),(.04,0,.342,.171,.208),
               (.805,0,.367,.279,.267),(1.68,0,.372,.342,.307),
               (2.289,0,.358,.319,.287),(2.757,0,.351,.24,.225),
               (3.466,0,.36,.17,.14),(3.98,0,.285,.153,.111),
               (4.451,0,.198,.117,.081),(4.549,0,.185,.076,.044)]
        hull('Survival cell and nose',tub,self.body,n=84)
        cover = [(-.189,0,.499,.086,.067),(.21,0,.541,.12,.103),
                 (1.249,0,.657,.192,.242),(1.573,0,.72,.168,.243),
                 (1.678,0,.713,.126,.214)]
        hull('Engine cover',cover,self.body,.95)
        span('Shark fin',[(.047,.55),(1.325,.735),(1.477,.949),(.687,.792),(.146,.646)],
             (-.012,.012),self.black)
        rail('Gilt spine',[(0,.145,.648),(0,.687,.796),(0,1.475,.951)],.012,self.gold)
        disc('Intake rim',(0,1.553,.893),(0,1,0),.119,.22,self.mint)
        disc('Airbox throat',(0,1.672,.893),(0,1,0),.098,.025,self.void)
        block('Camera stalk',(0,1.515,1.035),(.048,.068,.133),self.carbon)
        block('T camera',(0,1.517,1.1),(.194,.116,.04),self.letter,.017)
        for s in (-1,1):
            pod = [(.296,.245*s,.269,.134,.12),(.641,.365*s,.312,.27,.183),
                   (1.237,.512*s,.347,.306,.207),(1.94,.526*s,.393,.292,.217),
                   (2.275,.49*s,.398,.307,.236),(2.447,.498*s,.458,.25,.173)]
            hull('Undercut sidepod',pod,self.body,.563)
            hull('Radiator intake',[(2.418,.506*s,.484,.231,.104),
                                    (2.471,.506*s,.493,.226,.092)],self.void,.49,8)
            for height, radius, mat in ((.735,.014,self.gold),(.835,.008,self.mint)):
                path = []
                for y in steps(.408,2.411,41):
                    _,z,_,h = sample(pod,y)
                    path.append(pod_surface(pod,s,y,z+height*h))
                rail('Sidepod pinstripe',path,radius,mat)
            for i in range(9):
                y = .98 + i*.083
                x,z,w,h = sample(pod,y)
                rail('Cooling louvre',[(x-.101*s,y-.046,z+h*.98),(x+.123*s,y,z+h*.965)],
                     .013,self.black)
            rail('Engine sweep',[(s*.145,.08,.458),(s*.248,.681,.497),
                 (s*.301,1.328,.581),(s*.295,2.29,.594),(s*.179,2.798,.51),
                 (s*.103,3.542,.482),(s*.072,4.409,.267)],.022,self.mint)
            sticker(ANVIL, (0,1.026,.353), .261, (0,s,0),
                    contour=lambda x,y,z: pod_surface(pod,s,y,z))
            sticker(BILLION, (0,2.253,.39), .125, (0,s,0),
                    contour=lambda x,y,z: pod_surface(pod,s,y,z))
            wrap(decal('ForgeSworn.dev',(s*.822,1.672,.369),(0,s,0),(0,0,1),
                       .977,.137,self.white,.017),pod,s)
            rail('Mirror stalk',[(s*.266,2.205,.554),(s*.476,2.202,.691)],.014,self.carbon)
            block('Mirror cowl',(s*.533,2.204,.703),(.174,.096,.083),self.mint,.035)
            block('Mirror',(s*.533,2.155,.704),(.143,.008,.055),self.steel)
        decal('600',(0,3.979,.404),(1,0,0),(0,1,-.212),.21,.293,self.letter)

    def cockpit(self):
        hull('Cockpit recess',[(1.556,0,.639,.127,.054),(1.893,0,.649,.251,.06),
                               (2.166,0,.63,.179,.048),(2.284,0,.616,.07,.036)],self.void)
        centre = (0,1.891,.798)
        lathe('Helmet',centre,(0,0,1),[(-.134,.105),(-.08,.144),(.011,.155),
                                      (.073,.138),(.116,.096),(.141,.048),(.145,.001)],
              self.letter,48,True)
        for z,r,mat in ((-.083,.145,self.black),(-.06,.153,self.mint),
                        (.062,.143,self.body),(.081,.135,self.mint)):
            lathe('Helmet stripe',centre,(0,0,1),[(z-.009,r+.003),(z+.009,r-.002)],mat,48)
        loft('Smoked visor',[[(r*cos(a),1.891+r*sin(a),z) for a in steps(-.29,pi+.29,48)]
                            for z,r in ((.785,.16),(.828,.159),(.856,.151))],
             self.black,closed=False,caps=False)
        arch = [(-.24,1.627,.665),(-.231,1.814,.842)]
        arch.extend((.232*sin(a),1.918+.332*cos(a),.859+.036*cos(a))
                    for a in steps(-pi/2,pi/2,32))
        arch += [(.231,1.814,.842),(.24,1.627,.665)]
        rail('Titanium halo',arch,.029,self.black)
        rail('Halo trim',[(x,y,z+.026) for x,y,z in arch],.008,self.mint)
        rail('Centre pillar',[(0,2.252,.894),(0,2.327,.62)],.025,self.carbon)

    def aero(self):
        # Mainplane and three separate flaps sweep back towards the tyres.
        for i in range(4):
            sections = []
            for x in steps(-.957,.957,50):
                t = abs(x)**1.8
                z = .069+t*.091+i*(.035+.012*t)
                y = 4.649-t*.159-.158*i
                sections.append([(x,y,z),(x,y-.041,z+.022),(x,y-.194,z+.047),
                                 (x,y-.186,z+.029),(x,y-.066,z-.008)])
            loft('Front wing', sections, self.body if i in (0,3) else self.carbon)
            rail('Flap lip',[row[2] for row in sections],.007,self.gold if i != 3 else self.mint)
        for s in (-1,1):
            span('Nose endplate',[(3.922,.096),(4.443,.081),(4.49,.146),
                                  (4.234,.241),(4.026,.322),(3.922,.315)],
                 (s*.955-.012,s*.955+.012),self.body)
            rail('Endplate accent',[(s*.966,3.922,.318),(s*.966,4.029,.321),
                 (s*.966,4.23,.239),(s*.966,4.49,.146)],.011,self.gold)

        # Twin pylons and a beam wing sit clear of the central exhaust.
        for s in (-1,1):
            span('Gooseneck pylon',[(-.342,.421),(-.222,.427),(-.251,.607),
                                    (-.192,.703),(-.299,.744),(-.368,.606)],
                 (s*.116-.016,s*.116+.016),self.carbon,.009)
            span('Beam wing',[(-.454,.399),(-.221,.32),(-.213,.346),(-.439,.434)],
                 sorted((s*.14,s*.535)),self.body)
            rail('Beam wing edge',[(s*.14,-.458,.407),(s*.533,-.458,.407)],.011,self.gold)
        # Upper blade slopes backwards. The sponsor sits flush to the
        # surface so the six oblique sprite pairs keep the text in register.
        span('Rear mainplane',[(-.483,.689),(-.247,.623),(-.143,.639),
                               (-.168,.682),(-.475,.738)],(-.602,.602),self.body,.012)
        span('Rear flap',[(-.609,.984),(-.478,.722),(-.422,.722),
                          (-.58,.985)],(-.606,.606),self.black,.006)
        for z, paint in ((.976,self.gold),(.732,self.mint)):
            rail('Wing tip line',[(-.606,-.482-(z-.722)*.5,z),
                                  (.606,-.482-(z-.722)*.5,z)],.008,paint)
        decal('ForgeSworn.dev',(.108,-.546,.85),(1,0,0),(0,-.5,1),.939,.155,self.white,.017)
        sticker(ANVIL,(-.474,-.548,.85),.216,up=(0,-.5,1))
        for s in (-1,1):
            x = s*.611
            profile = [(-.622,.964),(-.589,.752),(-.475,.416),(-.332,.366),
                       (-.153,.625),(-.137,.678),(-.314,.804),(-.512,.984),(-.596,.984)]
            span('Rolled rear endplate',profile,(x-.013,x+.013),self.body,.008)
            rail('Gold return',[(x,y,z) for y,z in profile[5:]],.01,self.gold)
            rail('Endplate stripe',[(s*.626,-.517,.573),(s*.626,-.363,.599),
                                     (s*.626,-.251,.633)],.013,self.mint)
            sticker(ANVIL,(s*.629,-.415,.709),.226,(0,s,0))
            for i in range(7):
                block('Wing LED',(x,-.597-i*.004,.793+i*.023),(.018,.018,.016),self.red,.004)

    def transmission(self):
        panel('Gearbox',[(-.123,.533),(.123,.533),(.173,.264),(.088,.141),
                         (-.088,.141),(-.173,.264)],-.214,.388,self.carbon,.019)
        centre = (0,-.468,.522)
        axis = (0,-1,0)
        lathe('Exhaust cone',centre,axis,[(-.289,.064),(-.22,.081),(-.084,.079),
              (-.048,.086),(.006,.086),(.01,.078),(-.081,.075)],self.steel,64)
        disc('Exhaust throat',(0,-.447,.522),axis,.076,.023,self.void)
        for y in (-.372,-.404):
            lathe('Heat tint',(0,y,.522),axis,[(-.003,.083),(.003,.083)],self.gold)
        block('Rain light',(0,-.452,.323),(.158,.111,.206),self.black,.017)
        for i in range(5):
            for j in range(3):
                disc('Red LED',((j-1)*.04,-.513,.255+i*.034),axis,.014,.016,self.red,12)
        for s in (-1,1):
            disc('Wastegate',(s*.163,-.341,.493),axis,.03,.164,self.steel)
            disc('Wastegate bore',(s*.163,-.428,.493),axis,.024,.013,self.void)


def build(name):
    """Add the car to the active scene. The caller selects the atlas key."""
    car = Formula()
    car.floor()
    car.bodywork()
    car.cockpit()
    car.aero()
    car.transmission()
    for side in (-1,1):
        car.wheels(side, True)
        car.wheels(side, False)
