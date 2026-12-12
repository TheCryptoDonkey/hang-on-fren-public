"""Heavy traffic for the Alpine Pass, Cherry Valley and Volcano Road.

All four builds use the common fleet paint shop. Dimensions in metres, +Y
forward, rear axle over the origin. Wheels and the rear-mounted spare share
the same turned and pressed profiles, including recessed dishes and tread.
"""
from math import cos, sin, pi, tau
import bpy
from mathutils import Vector
from fleet import (AMBER, BLUE, BRIGHT, GLASS, INK, IVORY, RED, SIDES, STEEL,
                   TREAD, TYRE, WHITE, X, Y, Z, Model, finish, lights, plate, linear)
from formula import decal

BACK = (0,-1,0)
RUBBER = '0a0e15'
FRAME = '30383f'
RIM = '98a2a7'
YELLOW = 'ffcf1c'
HAZARD = 'ec1a10'


def road_spray(mat,key):
    """Break up the rubber and exposed metal finishes with road deposits."""
    rubber = key in (TYRE,TREAD)
    tree = mat.node_tree
    new,wire = tree.nodes.new,tree.links.new
    shader = tree.nodes.get('Principled BSDF').inputs
    pos = new('ShaderNodeNewGeometry').outputs['Position']
    noise = new('ShaderNodeTexNoise')
    wire(pos,noise.inputs['Vector'])
    noise.inputs['Scale'].default_value = 24 if rubber else 33
    noise.inputs['Detail'].default_value = 5
    height = new('ShaderNodeSeparateXYZ')
    wire(pos,height.inputs[0])
    fade = new('ShaderNodeMapRange')
    wire(height.outputs['Z'],fade.inputs[0])
    fade.inputs[1].default_value = .2
    fade.inputs[2].default_value = 1.51
    fade.inputs[3].default_value = .86 if rubber else .677
    fade.inputs[4].default_value = .21 if rubber else .106
    flecks = new('ShaderNodeMapRange')
    wire(noise.outputs['Fac'],flecks.inputs[0])
    flecks.inputs[1].default_value = .41
    flecks.inputs[2].default_value = .725
    amount = new('ShaderNodeMath')
    amount.operation = 'MULTIPLY'
    wire(fade.outputs[0],amount.inputs[0])
    wire(flecks.outputs[0],amount.inputs[1])
    mix = new('ShaderNodeMixRGB')
    wire(amount.outputs[0],mix.inputs[0])
    mix.inputs[1].default_value = mat.diffuse_color
    mix.inputs[2].default_value = linear('5c5042' if rubber else '786c5e')
    wire(mix.outputs[0],shader['Base Color'])
    bump = new('ShaderNodeBump')
    wire(noise.outputs['Fac'],bump.inputs['Height'])
    bump.inputs['Distance'].default_value = .003
    bump.inputs['Strength'].default_value = .23 if rubber else .084
    wire(bump.outputs[0],shader['Normal'])
    if key in (FRAME,INK,'363d3f'):
        shader['Coat Weight'].default_value = .06
        shader['Roughness'].default_value = .515


def hoop(m,mat,centre,axis,radius,wire):
    m.lathe(mat,centre,axis,[(wire*sin(tau*j/10),radius+wire*cos(tau*j/10))
                             for j in range(11)],48)


def tyre(m,centre,axis,r,w,rim,kind='road'):
    origin = Vector(centre)
    a = Vector(axis)
    u = Vector(Z).cross(a)
    v = Vector(Z)
    h = w*.5
    farm = kind=='field'
    road = kind=='road'
    tyre_r = r*(.924 if farm else .986 if road else .963)
    sidewall = [(-.81,.48),(-.98,.567),(-1,.769),(-.97,.84),(-.916,.903)]
    profile = [(q*h,s*r) for q,s in sidewall]
    profile.extend([(-.805*h,tyre_r),(.805*h,tyre_r)])
    profile.extend([(-q*h,s*r) for q,s in reversed(sidewall)])
    m.lathe(TYRE,origin,a,profile+[profile[0]],64)
    # Swept bars on the agricultural wheels. Staggered shoulders and shallow
    # centre blocks on the two road treads. Outer vertices touch the ground.
    count = 16 if farm else 42 if road else 28
    for i in range(count):
        for s in SIDES:
            for band in (range(1) if farm else range(2)):
                lo,hi = ((.012,.93) if farm else ((.017,.411),(.458,.925))[band])
                sweep = .558 if farm else .135 if road else .243
                t = (i+(.44 if s<0 else 0)+band*.37)*tau/count
                sections = []
                for rad in (tyre_r-.018,r):
                    points = []
                    for f,d in ((lo,-1),(hi,-1),(hi,1),(lo,1)):
                        q = t+(d*(.21 if farm else .393)+(f-lo)*sweep)*tau/count
                        points.append(origin+s*h*f*a+rad*(cos(q)*v+sin(q)*u))
                    sections.append(points if s>0 else points[::-1])
                m.rings(TREAD,sections,.004 if road else .007)
    face = origin+a*h
    for rad in (.605,.791):
        hoop(m,TREAD,face,a,rad*r,.009*r)
    m.lathe(rim,face,a,[(-.087,r*.552),(-.015,r*.568),(.008,r*.554),
        (.014,r*.531),(.007,r*.506),(-.033,r*.479),(-.072,r*.433),(-.076,.01)],48)
    hoop(m,STEEL,face,a,r*.534,.008)
    m.disc(FRAME,face-.074*a,a,r*.458,.016,48)
    m.lathe(rim,face,a,[(-.068,r*.431),(-.052,r*.398),(-.026,r*.295),
                         (-.01,r*.242),(-.01,.007)],48)
    m.disc(RIM,face,a,r*.148,.037)
    m.disc(FRAME,face+.021*a,a,r*.108,.025,12)
    hoop(m,BRIGHT,face-.022*a,a,r*.297,.004)
    m.disc(TYRE,face+.487*r*v,a,.009,.066)
    n = 6 if kind=='trail' else 8
    for i in range(n):
        q = tau*i/n
        d = cos(q)*v+sin(q)*u
        m.disc(FRAME,face+.205*r*d,a,.052*r,.022)
        m.disc(BRIGHT,face+.205*r*d,a,.035*r,.036,6)
        d = cos(q+pi/n)*v+sin(q+pi/n)*u
        m.disc(RUBBER,face-.035*a+.362*r*d,a,.066*r,.017,18)


def gear(m,wb,track,r,w,tint=STEEL,kind='road',dual=False):
    for s in SIDES:
        m.box(FRAME,(s*.392,.52*wb,r+.122),(.099,wb+1.223,.181))
    for y in (0,wb):
        m.disc(INK,(0,y,r),X,r*.162,track)
        m.lathe(FRAME,(0,y,r),X,[(-.237,.059),(-.147,r*.287),(-.11,r*.327),
                (.11,r*.327),(.147,r*.287),(.237,.059)])
        for s in SIDES:
            x = s*track/2
            tyre(m,(x,y,r),(s,0,0),r,w,tint,kind)
            if dual and y==0:
                tyre(m,(x-s*(w+.039),y,r),(s,0,0),r,w,tint,kind)
            for j in range(3):
                m.box(FRAME,(s*.41,y,r+.093+.019*j),(.073,.889-.079*j,.017),.004)
            m.pipe(STEEL,.027,(s*.491,y-.10,r+.016),(s*.451,y-.315,r+.264))


def arch(m,x,y,r,w,mat,arc=1.06,depth=.043):
    for s in SIDES:
        sections = []
        for i in range(33):
            t = arc*(2*i/32-1)
            row = [(s*x+dx*w,y+sin(t)*(r+dr),r+cos(t)*(r+dr)) for dx,dr in
                   ((-.49,.062),(-.49,.062+depth),(.5,.062+depth),
                    (.534,.063),(.534,.025),(.487,.033),(.461,.062))]
            sections.append(row)
        m.rings(mat,sections,.006)
        m.box(TYRE,(s*x,y-r-.062,r*.703),(w*.933,.034,.87*r),.01)
        m.box(FRAME,(s*x,y-r-.082,r*1.036),(w*.913,.029,.046),.008)
        for j in (-1,0,1):
            m.disc(STEEL,(s*x+j*.338*w,y-r-.101,r*1.036),Y,.01,.011,6)


def stripes(m,y,z,depth,width,height,primary,secondary,pitch=.283,slope=1.0,centre=0.):
    """Cut reflective tape at the edges of a panel and along its centre fold."""
    m.box(primary,(centre,y,z),(width,depth,height),.007)
    for s in SIDES:
        half = width*.5
        corners = [(0.,0.),(0.,height),(half,height),(half,0.)]
        low = min(x+slope*h for x,h in corners)
        high = max(x+slope*h for x,h in corners)
        for k in range(int(low/pitch)-1,int(high/pitch)+1):
            shape = corners
            for sign,stop in ((1,k*pitch),(-1,(k+.5)*pitch)):
                poly = []
                for i,(x,h) in enumerate(shape):
                    u,v = shape[i-1]
                    d = sign*(x+slope*h-stop)
                    p = sign*(u+slope*v-stop)
                    if (p<0)!=(d<0) and abs(d*p)>1e-12:
                        t = p/(p-d)
                        poly.append((u+(x-u)*t,v+(h-v)*t))
                    if d>=0:
                        poly.append((x,h))
                shape = poly
            if len(shape)>=3:
                m.rings(secondary,[[(centre+s*x,y-depth*.5+d,z-height*.5+h)
                    for x,h in (shape if s>0 else shape[::-1])] for d in (-.003,.004)])


def flash(m,x,y,z,lens=AMBER):
    m.disc(INK,(x,y,z+.025),Z,.105,.051)
    m.lathe(lens,(x,y,z),Z,[(.037,.089),(.059,.092),(.151,.083),(.169,.073),
            (.177,.047),(.18,.002)],32,True)
    for i in range(4):
        hoop(m,lens,(x,y,z+.072+.017*i),Z,.091-.0015*i,.004)
    m.disc(WHITE,(x,y,z+.121),Z,.089,.011)


def step(m,x,y,z,width,depth):
    m.box(STEEL,(x,y,z),(width,depth,.05),.009)
    m.box(FRAME,(x,y-.5*depth,z),(width*.97,.022,.028),.004)
    count = int(width/.083)
    for j in range(count):
        u = x+(j-(count-1)*.5)*.083
        m.box(INK,(u,y,z+.024),(.051,depth*.62,.009),.004)


def mirrors(m,x,y,z):
    for s in SIDES:
        m.pipe(FRAME,.022,(s*x,y,z+.249),(s*(x+.163),y-.05,z+.281),
               (s*(x+.218),y-.082,z+.233),(s*(x+.218),y-.082,z-.215),
               (s*x,y-.022,z-.251))
        m.box(INK,(s*(x+.16),y-.091,z),(.183,.124,.395),.04)
        for dz,h in ((.064,.222),(-.119,.113)):
            m.box(GLASS,(s*(x+.156),y-.152,z+dz),(.16,.019,h),.008)


def truck_cab(m,rear,front,x,base,height,paint,roof):
    """Cab-over-engine with a split side light and recessed steps."""
    sill = 1.624
    m.shell(paint,[(.687,x-.07,rear+.029,front-.029),(1.116,x,rear,front),
               (sill,x,rear,front),(sill+.063,x-.026,rear+.011,front-.028)],.115,.017)
    m.shell(GLASS,[(sill,x-.018,rear+.027,front-.023),
               (height,x-.068,rear+.062,front-.203)],.115)
    m.shell(roof,[(height-.013,x-.027,rear+.019,front-.124),
                (height+.071,x-.046,rear+.025,front-.146),
                (height+.119,x-.106,rear+.06,front-.214)],.12,.019)
    m.box(FRAME,(0,front-.057,.647),(1.98,.284,.248),.038)
    m.box(INK,(0,front,1.132),(1.238,.03,.556),.015)
    for i in range(9):
        m.box(FRAME,(0,front+.024,.878+i*.061),(1.186,.015,.034))
    for s in SIDES:
        for y0,y1 in ((rear+.079,rear+.108),(front-.086,front-.27),(front-.953,front-.958)):
            m.pipe(paint,.059,(s*(x-.054),y0,sill),(s*(x-.106),y1,height))
        m.box(WHITE,(s*.784,front+.006,1.007),(.259,.065,.176),.021)
        m.box(FRAME,(s*x,front-.957,1.262),(.019,.015,.709))
        m.box(INK,(s*x,front-.826,1.527),(.048,.192,.062))
        m.box(STEEL,(s*(x+.022),front-.826,1.537),(.031,.135,.024))
        m.box(IVORY,(s*x,(front+rear)/2,1.343),(.021,front-rear-.18,.133))
        for j in range(2):
            step(m,s*(x-.047),base+.641,.451+j*.212,.256,.335)
    mirrors(m,x-.034,front-.454,(sill+height)/2)


def jeep(m):
    """Short-wheelbase expedition wagon, hinged tailgate and full-size spare."""
    olive,graphite = '697344','363d3f'
    wb,r = 2.489,.402
    gear(m,wb,1.649,r,.291,RIM,'trail')
    for y in (0,wb):
        arch(m,.84,y,r,.345,graphite,1.31)
    m.shell(olive,[(.464,.761,-.897,3.282),(.718,.785,-.899,3.279),
         (.916,.837,-.911,3.237),(1.163,.867,-.916,3.202),
         (1.246,.853,-.889,3.172)],.094,.022)
    m.shell(graphite,[(1.22,.839,-.889,2.011),(1.819,.797,-.82,1.701),
               (1.881,.779,-.815,1.667)],.104,.014)
    m.shell(INK,[(1.866,.839,-.863,1.759),(1.943,.829,-.864,1.731),
                 (1.986,.785,-.816,1.687)],.106,.014)
    m.shell(GLASS,[(1.273,.847,-.897,2.004),(1.804,.807,-.837,1.719)],.102)
    m.box(olive,(0,-.897,.907),(1.272,.071,.619),.022)
    m.box(INK,(0,-.935,.926),(1.133,.018,.476),.009)
    m.box(olive,(0,-.947,.926),(1.107,.021,.451),.007)
    m.box(INK,(0,-.993,.544),(1.94,.273,.216),.053)
    m.box(graphite,(0,-1.098,.544),(1.426,.109,.145),.018)
    m.box(STEEL,(0,-1.156,.514),(.808,.017,.054))
    m.box(INK,(0,-.989,1.394),(.113,.069,.565))
    for i in range(8):
        m.box('2d3035',(0,-.904+.0047*i,1.321+.058*i),(1.443,.007,.002),.001)
    m.box(INK,(-.515,-.963,1.157),(.194,.081,.072))
    m.box(FRAME,(-.523,-1.002,1.165),(.147,.043,.04))
    for i in range(4):
        m.disc(FRAME,(-.436+.293*i,-1.179,.499),Y,.011,.016,6)
    m.disc(STEEL,(.639,-1.028,.367),Y,.048,.135)
    m.disc(RUBBER,(.639,-1.102,.367),Y,.038,.013)
    m.box('720d24',(0,-1.017,1.672),(.284,.069,.064))
    m.box(RED,(0,-1.052,1.673),(.253,.014,.035))
    m.pipe(TYRE,.015,(-.519,-.853,1.769),(-.143,-.883,1.53),(.321,-.905,1.493))
    m.box(INK,(.108,-.899,1.514),(.627,.02,.024),.008)
    for s in SIDES:
        # Dark corner posts, overhanging hardtop and roof bars.
        for y,d in ((-.799,.173),(.472,.119)):
            m.box(graphite,(s*.792,y,1.54),(.127,d,.633),.017,(0,-s*.071,0))
        m.pipe(graphite,.065,(s*.828,1.943,1.244),(s*.788,1.671,1.835))
        m.box(INK,(s*.821,-.818,1.223),(.081,.114,.586))
        for y in (-.516,.671,1.341):
            m.box(INK,(s*.642,y,2.002),(.135,.151,.079))
        m.pipe(FRAME,.024,(s*.642,-.623,2.013),(s*.642,-.514,2.061),
               (s*.642,1.336,2.061),(s*.642,1.416,2.006))
        # Sill rails, tread plates, recessed door pulls and windscreen mirrors.
        m.box(olive,(s*.831,1.219,.814),(.078,1.452,.73),.027)
        m.box(INK,(s*.873,.548,.847),(.016,.018,.768))
        m.box(FRAME,(s*.883,1.868,.842),(.019,.017,.691))
        for z in (.663,1.096):
            m.box(graphite,(s*.892,1.89,z),(.027,.095,.054))
        for i in range(5):
            m.box(INK,(s*.872,2.146+.063*i,1.119),(.017,.029,.156),.005,(.19,0,0))
        m.box(INK,(s*.873,.789,1.106),(.033,.18,.058))
        m.box(FRAME,(s*.87,1.238,.419),(.233,1.51,.071),.023)
        for j in range(9):
            m.box(TYRE,(s*.897,.639+j*.146,.455),(.147,.089,.01))
        m.box(INK,(s*.939,1.761,1.358),(.295,.08,.067))
        m.box(graphite,(s*1.019,1.728,1.463),(.186,.132,.229),.04)
        m.box(GLASS,(s*1.019,1.661,1.468),(.152,.013,.189))
        m.box(INK,(s*.713,-.906,.89),(.261,.132,.387),.029)
        m.box(RED,(s*.721,-1.113,.541),(.161,.027,.047))
        m.box(FRAME,(s*.509,-1.078,.423),(.095,.119,.142))
        hoop(m,STEEL,(s*.509,-1.128,.362),Y,.05,.014)
        for z in (.804,1.064):
            m.box(graphite,(s*.603,-.973,z),(.157,.049,.061))
            m.disc(STEEL,(s*.608,-1.002,z),Y,.012,.018,6)
    for y in (-.38,1.157):
        m.box(FRAME,(0,y,2.083),(1.537,.081,.048))
    lights(m,.719,-.968,.918,.181,.258)
    m.disc(INK,(0,-1.014,1.154),Y,.212,.19)
    tyre(m,(0,-1.116,1.154),BACK,r,.291,RIM,'trail')
    m.box(INK,(-.542,-1.126,.632),(.49,.057,.167))
    plate(m,-.542,-1.161,.632,'TR4IL')
    m.pipe(TYRE,.008,(.703,-.919,1.112),(.707,-1.064,2.236))
    m.pipe(FRAME,.023,(.703,-.919,1.112),(.704,-.943,1.265))
    for j in range(7):
        hoop(m,STEEL,(.704,-.937-.002*j,1.201+.009*j),Z,.023,.003)


def tractor(m):
    """Field tractor with swept lugs, rear linkage and hydraulic couplings."""
    green,shade,gold = '247638','17442e','f7b41d'
    m.box(shade,(0,.937,.717),(.932,2.851,.468),.082)
    for y,r,w,t in ((0,.79,.524,1.711),(2.276,.526,.368,1.629)):
        m.disc(FRAME,(0,y,r),X,r*.229,t)
        for s in SIDES:
            tyre(m,(s*t/2,y,r),(s,0,0),r,w,gold,'field')
    # Tall glazed safety cell with a deep, rubber-gasketed rear light.
    m.shell(green,[(.821,.559,-.518,1.172),(1.363,.593,-.541,1.157),
                   (1.49,.643,-.526,1.131)],.107,.019)
    m.shell(GLASS,[(1.447,.643,-.535,1.108),(2.658,.682,-.659,1.033)],.107)
    m.shell(shade,[(2.608,.714,-.72,1.133),(2.703,.749,-.731,1.177)],.148)
    m.shell(green,[(2.679,.77,-.769,1.188),(2.772,.749,-.761,1.164),
                   (2.828,.636,-.691,1.121)],.151,.018)
    m.shell(green,[(.758,.44,1.077,3.031),(1.433,.471,1.064,3.044),
                    (1.561,.363,1.075,2.97)],.137,.027)
    m.box(INK,(0,3.021,1.193),(.69,.05,.394),.016)
    m.box(FRAME,(0,-.561,1.421),(1.187,.068,.092))
    m.pipe(INK,.015,(-.369,-.667,2.566),(.159,-.632,2.132))
    m.pipe(TYRE,.017,(-.165,-.636,2.217),(.481,-.622,2.023))
    m.box(INK,(0,-.688,2.61),(1.379,.066,.081),.015)
    m.box(INK,(0,-.558,1.533),(.224,.058,.056))
    m.box(FRAME,(0,-.579,1.552),(.162,.045,.044))
    flash(m,-.502,.281,2.811)
    # Enclosed exhaust, heat shield with slots, and intake.
    m.pipe(INK,.058,(.424,1.324,1.224),(.817,1.297,1.43),
           (.817,1.297,2.701),(.817,1.356,2.823))
    m.disc(FRAME,(.817,1.297,1.953),Z,.094,.781)
    for j in range(13):
        m.box(RUBBER,(.817,1.208,1.72+j*.044),(.096,.023,.023))
    mirrors(m,.667,.851,2.354)
    m.disc(INK,(0,-.437,.827),Y,.369,.396)
    m.disc(FRAME,(0,-.641,.792),Y,.197,.083,12)
    m.disc(STEEL,(0,-.697,.792),Y,.087,.085,12)
    m.disc(TYRE,(0,-.739,.792),Y,.054,.014)
    for i in range(8):
        m.disc(STEEL,(.154*cos(i*pi/4),-.69,.792+.154*sin(i*pi/4)),Y,.016,.033,6)
    m.box(FRAME,(0,-.579,1.071),(.615,.09,.235),.024)
    m.box(INK,(0,-.654,1.083),(.152,.074,.096))
    m.disc(STEEL,(0,-.686,1.081),Y,.036,.039,6)
    for s in SIDES:
        m.pipe(FRAME,.052,(s*.597,-.481,1.463),(s*.628,-.603,2.656))
        m.pipe(FRAME,.056,(s*.598,1.059,1.473),(s*.62,.98,2.669))
        m.box(gold,(s*.472,2.066,1.346),(.016,1.562,.084))
        # Curved pressed mudguards. The rear edge carries the lamp assembly.
        rows = []
        for j in range(35):
            q = -.925+j*1.879/34
            rows.append([(s*.841+dx,r*sin(q),.79+r*cos(q)) for dx,r in
                       ((-.327,.866),(-.327,.932),(.327,.932),(.327,.869),(.29,.832),(.277,.866))])
        m.rings(green,rows,.014)
        m.box(shade,(s*.877,-.658,1.431),(.497,.171,.174),.029)
        for j in range(3):
            step(m,s*.641,1.064,.45+j*.23,.284,.322)
        for x in (.439,.586):
            m.disc(INK,(s*x,-.724,2.674),Y,.073,.068)
            m.disc(WHITE,(s*x,-.766,2.674),Y,.053,.03)
        # Three-point hitch, links, pins, couplers and flexible return lines.
        m.pipe(FRAME,.059,(s*.342,-.261,.511),(s*.418,-.611,.487),(s*.438,-1.031,.552))
        m.pipe(INK,.054,(s*.351,-.456,1.129),(s*.413,-.824,.681))
        m.pipe(STEEL,.034,(s*.413,-.824,.681),(s*.434,-.931,.531))
        m.disc(STEEL,(s*.433,-1.041,.553),X,.083,.078,16)
        m.disc(FRAME,(s*.433,-1.043,.553),X,.044,.099)
        m.pipe(STEEL,.033,(s*.243,-.577,.449),(s*.41,-.921,.513))
        m.box(FRAME,(s*.354,-.59,.967),(.082,.181,.469),.014)
        for z in (.775,1.157):
            m.disc(STEEL,(s*.352,-.693,z),Y,.029,.021,6)
        m.pipe(TYRE,.022,(s*.213,-.638,.971),(s*.211,-.749,.886),
               (s*.268,-.796,.721),(s*.347,-.695,.618))
        m.pipe(STEEL,.027,(s*.288,-.522,1.146),(s*.393,-.781,1.024))
        m.disc(AMBER,(s*1.084,-.658,1.487),Y,.043,.082)
        for j in range(2):
            z = .932+j*.146
            m.disc(STEEL,(s*.217,-.653,z),Y,.054,.104,8)
            m.disc(RED if j else BLUE,(s*.217,-.719,z),Y,.039,.043)
            m.pipe(TYRE,.018,(s*.251,-.593,z),(s*.376,-.645,z-.052),
                (s*.422,-.679,z+.071),(s*.383,-.599,1.285))
    lights(m,.87,-.745,1.443,.337,.128)
    m.box(INK,(0,-.798,.476),(.167,.363,.09))
    m.disc(STEEL,(0,-.935,.497),Z,.037,.15)
    for mat,r,y in ((INK,.269,-.632),('d71718',.249,-.649),('ff771c',.176,-.658)):
        m.rings(mat,[[(r*sin(q),v,1.374+r*cos(q)) for q in (0,tau/3,2*tau/3)]
                      for v in (y-.01,y+.01)],.004)
    plate(m,-.374,-.707,2.475,'H4Y 600')


def plough(m):
    """Alpine service lorry with trapezoidal salt hopper and rear spinner."""
    orange,dark = 'ec6510','9a3114'
    wb = 3.074
    gear(m,wb,1.82,.503,.325,RIM,'winter')
    for y in (0,wb):
        arch(m,.884,y,.503,.423,FRAME,1.23)
    truck_cab(m,1.774,4.193,1.019,wb,2.603,orange,orange)
    for s in SIDES:
        flash(m,s*.711,2.957,2.723)
        m.box(orange,(s*.963,.156,1.219),(.182,2.962,.223),.02)
        m.box('ad3c16',(s*1.049,.138,1.242),(.043,2.874,.112))
        for j in range(9):
            m.box(IVORY if j%2 else HAZARD,(s*1.076,-1.06+j*.29,1.25),(.013,.284,.068))
        m.box(orange,(s*.947,-1.207,1.773),(.237,.216,1.088),.024)
        m.pipe(INK,.037,(s*.963,-1.255,1.43),(s*.963,-1.364,1.43),
               (s*.963,-1.364,2.071),(s*.963,-1.255,2.071))
        for y in (-.899,.232,1.258):
            m.pipe(dark,.057,(s*.395,y,1.185),(s*.94,y,2.219))
            m.pipe(orange,.049,(s*.977,y,1.229),(s*.94,y,2.204))
        m.box(FRAME,(s*.778,-1.185,.927),(.632,.253,.289),.029)
        m.pipe(FRAME,.043,(s*.737,-.851,.561),(s*.871,-1.207,.591),
               (s*.841,-1.241,1.217))
        m.box(INK,(s*.857,-.907,.454),(.409,.044,.49))
        m.box(STEEL,(s*.853,-.938,.661),(.404,.022,.066))
        m.box(orange,(s*.867,.969,.759),(.249,.619,.536),.031)
        m.box(FRAME,(s*.996,.957,.743),(.019,.542,.424))
        m.box(STEEL,(s*1.012,.959,.879),(.032,.152,.039))
        for z in (1.39,2.152):
            m.box(AMBER,(s*.947,-1.324,z),(.14,.041,.106))
    m.box(FRAME,(0,0,1.113),(1.329,2.949,.186),.038)
    m.shell(RIM,[(1.176,.39,-1.21,1.469),(1.943,.931,-1.21,1.539),
                 (2.204,.931,-1.21,1.539)],.072,.018)
    m.box(orange,(0,.159,2.239),(2.018,2.941,.134),.021)
    m.box(FRAME,(0,.162,2.311),(1.983,2.902,.072),.019)
    m.shell('455864',[(2.314,.971,-1.277,1.591),(2.391,.718,-1.197,1.526),
                    (2.435,.241,-1.08,1.431)],.063,.021)
    for y in (-.912,-.089,.763,1.427):
        m.pipe(INK,.017,(-.97,y,2.316),(-.718,y,2.406),(0,y,2.457),
               (.718,y,2.406),(.97,y,2.316))
    for j in range(8):
        m.box(IVORY if j%2 else HAZARD,((j-3.5)*.23,-1.318,2.228),(.229,.018,.093))
    # Gate slides down the two side channels. The drive chain and spinner
    # sit behind the frame so the grit can discharge clear of the tyres.
    m.box(FRAME,(0,-1.236,1.767),(1.317,.099,.749),.015)
    m.box(orange,(0,-1.29,1.766),(1.233,.064,.66),.017)
    for z in (1.514,1.914):
        m.box(dark,(0,-1.318,z),(1.195,.045,.048))
    m.box(INK,(0,-1.345,1.728),(.975,.021,.263))
    decal('GRITTING',(0,-1.358,1.728),X,Z,.812,.139,finish('ffe813'),.014)
    for s in SIDES:
        m.box(STEEL,(s*.603,-1.339,1.756),(.076,.074,.763))
        for j in range(5):
            m.disc(FRAME,(s*.603,-1.384,1.493+j*.126),Y,.017,.021,6)
        for j in range(3):
            m.disc(STEEL,(s*.224,-1.623,.786+j*.049),Y,.011,.017,6)
        m.box(FRAME,(s*.224,-1.633,1.046),(.09,.063,.029))
        m.box(WHITE,(s*.224,-1.669,1.041),(.056,.013,.017))
        m.pipe(FRAME,.042,(s*.934,-1.001,.592),(s*.413,-1.539,.647))
        m.pipe(STEEL,.029,(s*.901,-1.061,.616),(s*.223,-1.479,1.22))
        m.pipe(INK,.019,(s*.315,-1.229,1.401),(s*.42,-1.462,1.296),
               (s*.493,-1.556,.913),(s*.377,-1.584,.74),(s*.27,-1.546,.743))
    stripes(m,-1.328,1.208,.054,2.121,.258,INK,YELLOW,.389,-.84)
    lights(m,.817,-1.343,.936,.394,.181)
    m.shell(FRAME,[(.691,.227,-1.611,-1.181),(.861,.284,-1.613,-1.18),
                   (1.344,.385,-1.558,-1.192)],.037,.014)
    plate(m,0,-1.622,.961,'SN0 600')
    m.disc(INK,(0,-1.396,.597),Z,.163,.294)
    m.disc(STEEL,(0,-1.443,.47),Z,.383,.059,48)
    m.disc(FRAME,(0,-1.444,.418),Z,.339,.071,48)
    for j in range(12):
        a = j*pi/6
        m.box(RIM,(.227*sin(a),-1.443+.227*cos(a),.532),(.035,.291,.079),.008,(0,0,-a))
    # A concave mouldboard swept back on one side with a sacrificial edge.
    rows = []
    for x in (-1.345,-.998,.003,1.009,1.345):
        v = 4.631+.161*x
        rows.append([(x,v+d,z) for d,z in ((.107,.104),(.173,.102),(.059,.269),(-.062,.48),
            (-.072,.751),(.017,.997),(.131,1.136),(.096,1.193),(-.056,1.03),
            (-.141,.766),(-.138,.46),(-.019,.237))])
    m.rings(orange,rows,.015)
    m.box(STEEL,(0,4.749,.118),(2.756,.137,.135),.018,(0,0,.161))
    for s in SIDES:
        m.pipe(FRAME,.066,(s*.329,3.803,.541),(s*.793,4.49+s*.13,.461))
        m.pipe(HAZARD,.024,(s*1.312,4.651+s*.207,1.057),(s*1.312,4.651+s*.207,1.638))


def firetruck(m):
    """Crew cab pumper. Roll-up lockers, access ladder and exposed pump bay."""
    paint,dark = 'd71a21','80121b'
    wb = 3.659
    gear(m,wb,1.942,.485,.289,STEEL,dual=True)
    for y in (0,wb):
        arch(m,.981,y,.485,.369,INK,1.263)
    truck_cab(m,1.96,4.669,1.082,wb,2.637,paint,IVORY)
    m.box(paint,(0,.264,1.859),(2.246,3.334,1.629),.043)
    m.box(FRAME,(0,.249,.932),(1.336,3.289,.311))
    m.box(IVORY,(0,.262,2.663),(2.252,3.364,.112),.027)
    m.box(STEEL,(0,.262,2.726),(2.139,3.282,.034))
    m.box(INK,(0,-1.406,.638),(2.206,.315,.18),.033)
    step(m,0,-1.552,.714,2.29,.286)
    for s in SIDES:
        # Hinged side lockers and repeating retroreflective side panels.
        for y in (-.855,.231,1.317):
            m.box(dark,(s*1.119,y,1.957),(.041,1.043,1.199))
            m.box(RIM,(s*1.143,y,1.97),(.018,.991,1.153))
            for j in range(18):
                m.box(STEEL,(s*1.154,y,1.429+.063*j),(.022,.967,.054))
            m.box(INK,(s*1.167,y,1.501),(.048,.301,.073))
            m.box(BRIGHT,(s*1.194,y,1.506),(.021,.261,.031))
        for j in range(6):
            m.box(YELLOW if j%2 else HAZARD,(s*1.126,-1.096+j*.528,1.201),(.021,.521,.198))
        m.box(paint,(s*.966,1.514,.818),(.324,.671,.463),.022)
        m.box(paint,(s*.949,-1.132,.903),(.327,.584,.345),.012)
        flash(m,s*.947,-1.239,2.719,BLUE)
        flash(m,s*.848,3.793,2.749,BLUE)
        m.box(dark,(s*.977,-1.441,1.467),(.241,.086,1.267))
        for z,ink in ((1.434,RED),(1.669,RED),(1.906,WHITE)):
            m.box(INK,(s*.978,-1.496,z),(.216,.061,.207))
            m.box(ink,(s*.978,-1.533,z),(.163,.029,.156))
            for j in range(6):
                m.box(ink,(s*.978,-1.548,z+(j-2.5)*.023),(.148,.013,.011))
        m.box(BLUE,(s*.997,-1.466,2.517),(.162,.08,.113))
        # Ladder stack on roof with tie supports and short rail overhang.
        for z in (2.843,3.016):
            m.box(STEEL,(s*.346,1.29,z),(.07,5.589,.069))
        for j in range(17):
            y = -1.392+j*.322
            m.pipe(BRIGHT,.023,(s*.346,y,2.838),(s*.346,y+.123,3.019))
        for y in (-1.08,.431,1.699):
            m.box(FRAME,(s*.316,y,2.813),(.26,.114,.154))
        m.disc(FRAME,(s*.677,.194,2.823),Y,.103,3.119)
        for j in range(19):
            hoop(m,INK,(s*.677,-1.271+j*.15,2.823),Y,.105,.01)
        m.disc(STEEL,(s*.677,-1.389,2.823),Y,.125,.157)
        m.disc(INK,(s*.677,-1.476,2.823),Y,.085,.036)
    for j in range(18):
        m.disc(STEEL,(0,-1.415+j*.317,2.937),X,.023,.707)
    lights(m,.975,-1.487,1.084,.181,.362)
    stripes(m,-1.427,2.35,.054,2.198,.502,HAZARD,YELLOW,.364,.943)
    m.box(paint,(0,-1.467,2.347),(1.041,.021,.251))
    decal('FIRE',(0,-1.482,2.347),X,Z,.738,.181,finish('fffef3'),.026)
    m.box(INK,(0,-1.411,1.418),(1.653,.099,1.355),.038)
    m.box(FRAME,(0,-1.472,1.118),(1.565,.029,.712))
    # The shutter is partly raised above the bank of delivery outlets.
    for j in range(9):
        m.box(STEEL,(0,-1.491,1.563+j*.063),(1.592,.042,.055))
    m.box(INK,(0,-1.531,1.514),(1.601,.076,.083))
    for s in SIDES:
        m.box(BRIGHT,(s*.41,-1.589,1.534),(.331,.052,.034))
        m.box(RED,(s*.904,-1.572,.628),(.267,.039,.056))
        for x in (.171,.441):
            m.disc(INK,(s*x,-1.497,1.363),Y,.09,.06)
            m.disc(IVORY,(s*x,-1.531,1.363),Y,.065,.017)
            m.pipe(INK,.007,(s*x,-1.545,1.363),(s*x+.031,-1.545,1.397))
        for z in (.986,1.181,1.396,1.706):
            m.disc(STEEL,(s*.767,-1.523,z),Y,.016,.026,6)
        for j in range(3):
            x = s*(.324+.081*j)
            m.disc(INK,(x,-1.516,.881),Y,.03,.066)
            m.disc((BLUE,AMBER,RED)[j],(x,-1.558,.881),Y,.02,.025)
    for x,r in ((-.386,.114),(0,.151),(.386,.114)):
        m.disc(RUBBER,(x,-1.519,1.109),Y,r+.029,.076)
        m.disc(STEEL,(x,-1.568,1.109),Y,r,.123,10)
        m.disc('b38445',(x,-1.631,1.109),Y,r*.865,.054)
        m.disc(INK,(x,-1.669,1.109),Y,r*.678,.035)
        hoop(m,BRIGHT,(x,-1.665,1.109),Y,r*.845,.009)
        m.box(RED,(x,-1.586,1.109+r),(.169,.036,.035))
    for x in (-.818,-.542):
        m.pipe(STEEL,.022,(x,-1.456,.768),(x,-1.724,.792),(x,-1.724,2.656),
               (x,-1.611,2.776),(x,-1.226,2.776))
    for j in range(9):
        m.disc(BRIGHT,(-.68,-1.729,.877+.223*j),X,.019,.283)
    plate(m,0,-1.542,.859,'F1RE 6')



def build(name):
    m = Model()
    builders = {'car-jeep': jeep, 'car-tractor': tractor, 'car-plough': plough,
                'car-firetruck': firetruck}
    builders[name](m)
    existing = set(bpy.data.materials)
    m.emit(name)
    for mat in set(bpy.data.materials)-existing:
        key = mat.name.split('.')[0].removeprefix('Riviera ')
        if key in (TYRE,TREAD,FRAME,INK,STEEL,RIM,'363d3f'):
            road_spray(mat,key)
