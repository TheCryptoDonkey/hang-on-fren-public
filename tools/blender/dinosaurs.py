"""600B BC, original posed meshes for the three moving creatures.

The two theropods run towards the camera (-Y), the mammoth walks away.
The origin stays on the road under the hips throughout a full stride.
"""
from math import cos, sin, pi, tau
from bisect import bisect_right
from random import Random

import bpy
from mathutils import Matrix, Vector
from scooters import X, Y, Z, _Mesh, _ring, _smooth
from sports import colour, material


# First two inks are the mottled light and dark regions of the scales or wool.
HIDES = {
    'leaf': ('819649','263f27'), 'forest': ('496538','162723'),
    'lime': ('bbc56d','687c30'), 'ochre': ('c7934b','a9672c'),
    'honey': ('e1cb92','9b622b'), 'ginger': ('dd8b3c','943e14'),
    'copper': ('b5672d','6b2f17'), 'teal': ('337570','183331'),
    'sea': ('88a176','40605b'), 'mask': ('20645d','09232e'),
    'sable': ('80432c','382119'), 'russet': ('994620','4d2115'),
    'chestnut': ('873819','431c14'), 'fox': ('b96336','7f3611'),
    'umber': ('743123','371721'), 'hide': ('675054','30232d'),
}
WOOL = {'sable','russet','chestnut','fox','umber'}
FINISHES = {
    # sRGB, roughness, coat, emission
    'nail': ('313040',.31,.3,0), 'horn': ('837573',.35,.3,0),
    'fang': ('f5e6c9',.28,.18,.04), 'ivory': ('ffe2ac',.33,.22,.10),
    'mouth': ('2c0a20',.61,0,0), 'gum': ('92203b',.37,.12,0),
    'tongue': ('b22c37',.32,.29,.12), 'lip': ('b24d46',.26,.12,.04),
    'pupil': ('0c0c17',.23,.45,0), 'black': ('211523',.63,0,0),
    'amber': ('ffb012',.25,.25,.38), 'iris': ('eaa035',.22,.36,.38),
    'spark': ('fffbed',.1,.36,1), 'ear': ('9d5344',.56,0,0),
}


def finish(key):
    if key in FINISHES:
        pigment,rough,coat,light = FINISHES[key]
        return material(key,pigment,0,rough,coat,light)
    wool = key in WOOL
    light,dark = HIDES[key]
    mat = material(key,light,0,.82 if wool else .53,0 if wool else .08)
    tree = mat.node_tree
    new,link = tree.nodes.new,tree.links.new
    inputs = tree.nodes.get('Principled BSDF').inputs
    # Sample a neutral skin position, so the scales move with the jaw, fingers
    # and toes instead of sliding through the model as it crosses a noise field.
    coord = new('ShaderNodeAttribute')
    coord.attribute_name = 'skin_position'
    pos = coord.outputs['Vector']
    cloud = new('ShaderNodeTexNoise')
    link(pos,cloud.inputs['Vector'])
    cloud.inputs['Scale'].default_value = 6.4
    cloud.inputs['Detail'].default_value = 4
    ramp = new('ShaderNodeValToRGB')
    link(cloud.outputs['Fac'],ramp.inputs[0])
    for stop,t,ink in zip(ramp.color_ramp.elements,(.29,.70),(dark,light)):
        stop.position,stop.color = t,colour(ink)
    link(ramp.outputs[0],inputs['Base Color'])
    scale = new('ShaderNodeVectorMath')
    scale.operation = 'MULTIPLY'
    link(pos,scale.inputs[0])
    scale.inputs[1].default_value = (135,135,14) if wool else (32,32,38)
    cells = new('ShaderNodeTexNoise' if wool else 'ShaderNodeTexVoronoi')
    if wool:
        inputs['Sheen Weight'].default_value = .067
    else:
        cells.feature = 'DISTANCE_TO_EDGE'
    cells.inputs['Scale'].default_value = 1.
    link(scale.outputs[0],cells.inputs['Vector'])
    relief = new('ShaderNodeBump')
    relief.inputs['Distance'].default_value = .006 if wool else .009
    relief.inputs['Strength'].default_value = .51 if wool else .39
    link(cells.outputs['Fac' if wool else 'Distance'],relief.inputs['Height'])
    link(relief.outputs[0],inputs['Normal'])
    return mat


class Creature(_Mesh):
    def profile(self,ink,sections,power=1,n=32,steps=4):
        """Cross sections running nose to tail. Rows are x,y,z,width,height."""
        self.surface(ink,[_ring(Vector((x,y,z)), X*max(.001,w), -Z*max(.001,h),n,power)
                          for x,y,z,w,h in _smooth(sections,steps)])

    def transform(self,start,rotation,centre=(0,0,0)):
        origin = Vector(centre)
        for i in range(start,len(self.vertices)):
            self.vertices[i] = origin+rotation @ self.vertices[i]

    def publish(self,name,rest):
        geo = bpy.data.meshes.new(name)
        geo.from_pydata(self.vertices,[],self.faces)
        for key in self.slots:
            geo.materials.append(finish(key))
        geo.polygons.foreach_set('material_index',self.indices)
        geo.polygons.foreach_set('use_smooth',[True]*len(self.indices))
        skin = geo.attributes.new('skin_position','FLOAT_VECTOR','POINT')
        skin.data.foreach_set('vector',rest)
        geo.update()
        obj = bpy.data.objects.new(name,geo)
        bpy.context.collection.objects.link(obj)
        return obj


def tooth(m,x,y,z,r,h,tilt):
    m.tube('fang',[(x,y,z,r*.93),(x,y-.007,z+h*.25,r),
                   (x*tilt,y+.01,z+h*.75,r*.51),(x*tilt,y+.038,z+h,.001)],
           flat=.85,n=12)


def muzzle(m,swift,a):
    """The upper snout is arched. The teeth grow along the two U-shaped rims."""
    skin,shadow,crest = ('ginger','teal','ginger') if swift else ('leaf','forest','lime')
    m.profile(skin,[
        (0,-.021,.17,.13,.074),(0,.003,.17,.289,.137),(0,.105,.19,.411,.201),
        (0,.298,.218,.435,.258),(0,.485,.239,.523,.341),(0,.69,.222,.635,.426),
        (0,.98,.181,.59,.435),(0,1.22,.153,.412,.346),(0,1.37,.10,.18,.182)],.74,40)
    # A concave velvet throat, with the palate darkening behind the tongue.
    aperture = (.535 if swift else .783)+.06*sin(2*a+.2)
    def floor(t):
        return -aperture+(t-.21)*aperture*.84
    m.profile('mouth',[(0,.42,-.22,.11,.18),(0,.50,-.242,.316,.281),
               (0,.65,-.182,.403,.303),(0,.786,-.101,.497,.362),
               (0,1.01,-.015,.401,.238)],.71)
    m.profile('honey',[(0,y,floor(y)-h+.03,w,h) for y,w,h in
        ((.134,.072,.043),(.174,.237,.088),(.25,.361,.114),(.46,.383,.122),
         (.78,.454,.151),(.93,.48,.19),(1.14,.34,.173),(1.24,.15,.09))],.71)
    m.profile('gum',[(0,y,floor(y)+.016,w,h) for y,w,h in
        ((.16,.097,.016),(.21,.295,.048),(.37,.364,.045),(.659,.391,.055),
         (.81,.40,.06),(.99,.386,.065))],.83)
    m.profile('tongue',[(.012,y,floor(y)+lift,w,h) for y,lift,w,h in
        ((.267,.10,.021,.019),(.30,.112,.16,.07),(.406,.083,.245,.103),
         (.585,.073,.258,.093),(.707,.127,.24,.087),(.823,.147,.149,.045))])
    m.tube('gum',[(.022,.28,floor(.28)+.157,.007),(.015,.34,floor(.34)+.193,.011),
                  (0,.423,floor(.423)+.18,.004)],steps=4)
    for s in (-1,1):
        def side(ink,pts,**kwargs):
            m.tube(ink,[(s*x,y,z,r) for x,y,z,r in pts],**kwargs)
        # Hinge and cheek folds frame the mouth without closing its silhouette.
        side('gum',[(.414,.761,.101,.109),(.449,.69,-.123,.097),
                    (.431,.632,floor(.632)+.08,.079),(.398,.582,floor(.582),.046)],n=16)
        side(skin,[(.502,.88,.176,.152),(.564,.759,-.091,.107),
                   (.508,.768,floor(.768)+.062,.088),(.457,.767,floor(.767)-.08,.04)],n=14)
        side('gum',[(0,.016,.02,.035),(.218,.028,.011,.047),(.365,.104,-.018,.047),
                    (.397,.312,-.047,.051),(.44,.549,-.079,.069),(.48,.703,-.033,.074)])
        side('honey',[(0,.003,.054,.039),(.209,.021,.048,.04),(.349,.075,.03,.045),
                      (.407,.257,.006,.053),(.468,.44,.022,.045),(.505,.591,.079,.035)])
        # Alternate longer and shorter teeth with wider roots at the corners.
        for x,y,z,r,h in ((.049,.018,.029,.045,.177),(.144,.027,.024,.047,.16),
                          (.235,.05,.013,.046,.191),(.322,.092,-.006,.048,.221),
                          (.376,.167,-.015,.046,.181),(.39,.255,-.032,.042,.147),
                          (.4,.345,-.044,.041,.173),(.418,.433,-.05,.04,.152),
                          (.424,.513,-.054,.036,.129),(.435,.59,-.054,.031,.101)):
            tooth(m,s*x,y,z,r,-h*(.79 if swift else 1),.943)
        for j,(x,y) in enumerate(((.043,.193),(.126,.199),(.206,.209),(.28,.24),(.331,.307),
                                  (.354,.387),(.36,.464),(.374,.54),(.389,.617),(.401,.693))):
            tooth(m,s*x,y,floor(y)+.024,.037,.107+(.057 if j in (2,4,7) else .022),.975)
        # Deep sockets, amber irises, heavy swept brows and two catchlights.
        m.oval(shadow,(s*.467,.493,.364),(.192,.177,.215),n=24)
        m.oval('black',(s*.462,.372,.359),(.137,.102,.135),n=24)
        m.oval('amber',(s*.466,.329,.363),(.093,.097,.094),n=24)
        m.oval('iris',(s*.459,.271,.361),(.075,.048,.078))
        m.oval('pupil',(s*.449,.239,.354),(.027,.035,.063))
        m.oval('spark',(s*.443-.021,.208,.394),(.012,.014,.013),n=12)
        m.oval('spark',(s*.464,.214,.322),(.005,.009,.006),n=10)
        side(skin,[(.249,.268,.396,.097),(.389,.256,.459,.093),(.561,.308,.556,.102),
                   (.651,.49,.603,.079),(.563,.789,.471,.063)],n=18,flat=.89)
        side(crest,[(.264,.208,.432,.019),(.41,.207,.505,.036),(.566,.261,.587,.045),
                    (.659,.488,.632,.024),(.59,.676,.569,.005)])
        side(shadow,[(.492,.331,.218,.015),(.579,.338,.284,.037),(.646,.486,.392,.031),
                     (.66,.746,.41,.024),(.569,1.076,.329,.003)])
        # Raised nasal rims and small pebbled scales along the muzzle.
        side(shadow,[(.145,-.009,.236,.015),(.185,-.018,.312,.031),
                     (.256,.007,.338,.031),(.315,.057,.297,.01)])
        m.oval('black',(s*.215,-.018,.271),(.051,.021,.059),n=16)
        for j in range(5):
            x = .075+j*.065
            m.oval(shadow,(s*x,-.019+.081*(j/4)**2,.115+.018*(j%2)),(.012,.009,.014),n=8)
        for j in range(4):
            m.oval(crest,(s*(.038+.063*j),.003+j*.009,.327-.02*j),(.029,.033,.02),n=10)
    if swift:
        for y,z,r in ((.201,.419,.143),(.44,.53,.164),(.691,.61,.23),(.955,.59,.16)):
            m.oval('teal',(0,y,z),(r,.071,.069),n=16)
        for s in (-1,1):
            m.tube('teal',[(s*.297,.174,.372,.044),(s*.414,.112,.471,.044),
                       (s*.552,.246,.59,.043),(s*.65,.49,.622,.021)],n=14)
        for i in range(-4,5):
            x = i*.076
            m.tube('teal' if i%2 else 'sea',[(x,.676,.51,.07),(x,.859,.669,.068),
                    (x*1.24,1.16,.776-.025*abs(i),.044),(x*1.51,1.39,.789-.037*abs(i),.002)],flat=.58)
    else:
        for j in range(6):
            m.oval('lime',(0,.123+j*.121,.385+.054*j),(.069,.081,.035),n=14)


def running_leg(m,swift,a,s,bob):
    """Hip, forward knee, high rear hock, metatarsus and three weight-bearing toes."""
    skin,shadow,pad = ('ginger','teal','copper') if swift else ('leaf','forest','ochre')
    q = a+(pi if s<0 else 0)
    stride = cos(q)
    lift = max(0,-sin(q))
    reach = stride*(.74 if swift else .55)
    heel = -.99*reach+.16
    ankle = .149+lift*(.52 if swift else .417)
    knee = -.398-.336*reach
    hock = .278-.53*reach
    hip = .63*s
    x = s*(.666+.084*lift)
    m.tube(skin,[(hip*.8,.114,1.921+bob,.234),(hip,.035,1.756+bob,.435),
                 (hip*1.085,knee*.55,1.527+bob,.438),(hip*1.111,knee,1.247+lift*.222,.354),
                 (hip*1.125,knee+.114,1.11+lift*.183,.252)],flat=1.19,n=24,steps=5)
    m.tube(shadow,[(hip*1.114,knee,1.31+lift*.24,.193),(hip*1.129,knee+.081,1.187+lift*.186,.281),
               (hip*1.13,(knee+hock)*.5,1.013+lift*.24,.235),(x,hock,.724+lift*.373,.144),
               (x,hock+.018,.654+lift*.371,.097)],n=20,steps=4)
    m.tube(pad,[(x,hock,.798+lift*.357,.116),(x,hock,.684+lift*.356,.15),
                (x,.6*hock+.4*heel,.439+lift*.39,.113),(x,heel,ankle,.15)],n=18,steps=5)
    m.oval(pad,(x,heel-.008,ankle),(.194,.216,.141),n=18)
    for j in range(4):
        z = ankle+.085+j*.073
        y = heel+(hock-heel)*(.12+j*.13)-.085
        m.oval('honey' if not swift else skin,(x,y,z),(.123,.064,.047),n=12)
    for i in (-1,0,1):
        raised = swift and i==-1
        tip = (.432 if i else .587)-.14*lift
        tx = x+s*i*.246
        z = ankle-.05+(.211 if raised else .06*lift)
        m.tube(pad,[(x+s*i*.084,heel-.028,ankle,.102),
            (x+s*i*.17,heel-tip*.46,z+.031,.111),(tx,heel-tip*.863,z,.099),
            (tx+s*i*.017,heel-tip,z,.071)],flat=.91,n=14)
        base = heel-tip*.924
        m.tube('nail',[(tx,base,z,.081),(tx+s*i*.024,base-.105,z+.029,.079),
                (tx+s*i*.043,base-.196,z-.013,.052),
                (tx+s*i*.063,base-.246,z-(.25 if raised else .092),.002)],n=14,flat=1.08)
        m.oval('horn',(tx,base-.031,z+.048),(.051,.049,.036),n=10)
    if swift:
        for j in range(3):
            y = knee*.55+.126*j
            m.tube(shadow,[(hip*1.12,y,1.972+bob,.122),(hip*1.54,y,1.782+bob,.084),
                      (hip*1.757,y-.183,1.546+bob,.013)],n=10)


def grasp(m,swift,a,s,bob):
    skin,shadow = ('ginger','teal') if swift else ('leaf','forest')
    step = cos(a)*s
    wrist = 1.19 if swift else .86
    elbow = 1.067 if swift else .99
    y = (-1.79 if swift else -1.565)+.218*step
    z = (1.78 if swift else 1.425)+.176*step+bob
    joint = 1.42+bob-.082*step
    m.tube(skin,[(s*.534,-1.019,1.98+bob,.15),(s*.749,-1.143,1.871+bob,.213),
           (s*.921,-1.095,1.622+bob,.184),(s*elbow,-1.01,joint,.152),
           (s*elbow,-1.082,joint-.068,.122)],steps=5,n=18)
    m.tube(skin,[(s*elbow,-1.022,joint,.14),(s*(elbow+.036),-1.199,joint-.02,.16),
           (s*(wrist+.043),.5*y-.57,.47*z+.53*joint,.151),(s*wrist,y,z,.103)],n=16)
    if swift:
        for j in range(2):
            m.tube(shadow,[(s*(.9+.077*j),-1.067,1.926+bob-.193*j,.04),
                       (s*(.832+.132*j),-1.265,1.818+bob-.163*j,.063),
                       (s*(.678+.139*j),-1.294,1.742+bob-.14*j,.019)],n=10)
        # Folded bands of flight feathers follow the outside of each forelimb.
        for i in range(7):
            t = i/7
            u = (1-t)*elbow+t*wrist
            v = (1-t)*(-1.1)+t*y
            h = (1-t)*joint+t*z
            m.tube('sea' if i%3==0 else 'teal',[(s*u,v,h,.067),(s*(u+.157),v+.028,h,.078),
                (s*(u+.281),v+.267,h-.17,.047),(s*(u+.328),v+.599,h-.393,.002)],flat=.64)
    m.oval(skin,(s*wrist,y-.04,z),(.163,.151,.142))
    for j in range(3 if swift else 2):
        i = j-(1 if swift else .5)
        x = s*(wrist+.139*i)
        h = z-.054*i
        m.tube(skin,[(s*wrist,y,z,.083),(x,y-.145,h+.049,.077),
                     (x+.047*s*i,y-.239,h+.039,.063)],n=12)
        m.tube('nail',[(x+.038*s*i,y-.208,h+.039,.065),
                  (x+.068*s*i,y-.302,h-.005,.066),(x+.05*s*i,y-.389,h-.115,.043),
                  (x-.02*s,y-.438,h-.217,.002)],flat=1.04,n=12)
    m.tube(shadow,[(s*.767,-1.303,1.919+bob,.073),(s*.922,-1.236,1.778+bob,.054),
               (s*1.043,-1.141,1.586+bob,.004)],n=12)


def theropod(m,swift,a):
    skin,shadow = ('ginger','teal') if swift else ('leaf','forest')
    bob = (.096 if swift else .069)*cos(2*a-.4)
    # The heavy root carries the pelvis into the tapering tail. Its last
    # third lags behind the hips, helping the silhouette read at an angle.
    sections = [(0,-1.86,2.495,.294,.319),(0,-1.558,2.378,.531,.599),
           (0,-1.3,2.123,.672,.742),(0,-.985,1.935,.802,.826),
           (0,-.526,1.863,.864,.826),(0,.032,1.815,.788,.668),
           (0,.613,1.789,.575,.47),(.0,1.234,1.699,.39,.343),
           (.0,1.947,1.683,.265,.248),(.0,2.609,1.825,.178,.191),
           (.0,3.295,2.049,.127,.143),(.0,3.985,2.191,.078,.083),
           (.0,4.466,2.225,.003,.003)]
    rings = []
    for i,(x,y,z,w,h) in enumerate(_smooth(sections,6)):
        t = max(0,y/4.466)
        x += (.057+.95*t)*sin(a-2.9*t)
        z += bob+.089*t*sin(2*a-4*t)+(t*.38 if swift else 0)
        if swift:
            w *= .90
            h *= .89
        ring = []
        for j in range(44):
            u = tau*j/44
            ridge = abs(cos(u))**2
            # The stripe boundary bows back on the two flanks.
            v = y+.17*ridge*(1-t) if 0<i<72 else y
            ring.append(Vector((x+cos(u)*w,v,z-sin(u)*h)))
        rings.append(ring)
    m.surface(skin,rings)
    for i in range(len(rings)-1):
        for j in range(44):
            u = tau*(j+.5)/44
            if sin(u)>.58+(i/200):
                ink = 'honey'
            elif (i%6 in (0,1) and sin(u)<.16) or (i%6==2 and sin(u)<-.76):
                ink = shadow
            elif sin(u)<-.952:
                ink = 'sea' if swift else 'forest'
            else:
                continue
            m.indices[i*44+j] = m.slots.setdefault(ink,len(m.slots))
    for i in range(6,67,3):
        x,y,z = rings[i][33]
        r = .118*(1-i/81)
        m.tube('teal' if swift else 'lime',[(x,y,z-.041,r),(x,y+.028,z+.12,r*.77),
                   (x,y+.131,z+.177,.002)],flat=.92,n=10)
    for s in (-1,1):
        running_leg(m,swift,a,s,bob)
        grasp(m,swift,a,s,bob)
    start = len(m.vertices)
    muzzle(m,swift,a)
    scale = Matrix.Diagonal((1.03,1.19,1.01) if swift else (1.167,1.02,1.082))
    yaw = Matrix.Rotation(.084*sin(a),3,'Z')
    pitch = Matrix.Rotation((.052 if swift else .029)*sin(2*a),3,'X')
    m.transform(start,yaw @ pitch @ scale,(.082*sin(a),-2.831,2.62+bob))
    if swift:
        m.transform(0,Matrix.Diagonal((.703,.756,.698)))


def locks(m,rand,point,radial,tangent,width,length,colour_key,drift=0.,bend=.04):
    """A folded tapered lock follows the coarse lay of the undercoat."""
    rows = []
    wave = rand.uniform(-.61,.61)*width
    flip = rand.uniform(-.33,.33)*width
    for u,r in ((0.,.11),(.2,.907),(.48,1),(.77,.566),(.932,.233),(1.,.013)):
        p = (point+tangent*(u*wave+sin(tau*u)*flip)-Z*u*length
             +radial*(u*drift+bend*sin(pi*u)+.035*u*u*u))
        # A raised central fold makes the clumps legible under a rim light.
        rows.append([p+tangent*(i*width*r)+radial*(j*width*r) for i,j in
                     ((-1,0),(-.58,.31),(-.08,.58),(.57,.344),(1,0),(.45,-.384),(-.58,-.37))])
    m.surface(colour_key,rows)


def shaggy(m,rand,rows,counts,length,ink,edge):
    # Horizontal cross sections also give the direction of growth. A strand
    # stays just outside its skin even as the rump tapers under the tail.
    m.loft(ink,rows,steps=4,n=36)
    stations = list(_smooth(rows,4))
    heights = [p[2] for p in stations]
    def section_at(h):
        n = max(1,min(len(stations)-1,bisect_right(heights,h)))
        p,q = stations[n-1:n+1]
        t = max(0,min(1,(h-p[2])/(q[2]-p[2])))
        return tuple(a+(b-a)*t for a,b in zip(p,q))
    for i,(x,y,z,w,d) in enumerate(rows[1:-1],1):
        count = round(counts[i-1]*1.31)
        density = (d+w)*pi/count
        for k in range(count):
            t = tau*(k+(i%2)*.5+rand.uniform(-.238,.238))/count
            radial = X*cos(t)+Y*sin(t)
            tangent = Z.cross(radial)
            root = min(heights[-1],z+rand.uniform(-.071,.071)*length/.4)
            breadth = density*rand.uniform(.527,.877)
            fall = length*rand.uniform(.77,1.41)
            key = rand.choice(edge)
            wave = rand.uniform(-.48,.48)*breadth
            drift = rand.uniform(-.97,.97)*breadth
            points = []
            for u,r in ((0.,.19),(.225,.88),(.43,1),(.718,.672),(.889,.344),(1.,.017)):
                h = root-u*fall
                px,py,_,rw,rd = section_at(max(h,rows[1][2]))
                loc = Vector((px+rw*cos(t),py+rd*sin(t),h))
                loc += radial*(.014+.066*u+.032*sin(pi*u))
                loc += tangent*(drift*u+wave*sin(u*pi*1.62))
                points.append([loc+tangent*(v*breadth*r)+radial*(q*breadth*r)
                            for v,q in ((-1,0),(-.6,.29),(-.12,.516),(.492,.344),(1,0),(0,-.276))])
            m.surface(key,points)


def mammoth_leg(m,rand,a,s,front):
    q = a+(pi if s<0 else 0)+(pi*.795 if front else 0)
    lift = max(0,-sin(q))**1.4
    anchor = 1.661 if front else 0
    step = .351*cos(q)
    foot = anchor+step
    x = (.599 if front else .626)*s
    rise = .263*lift
    m.tube('umber',[(x,anchor,1.72,.319),(x,anchor,1.345,.414),
        (x,anchor+.125*step,.942+.085*lift,.338),
        (x,anchor+.425*step,.584+rise,.292),(x,foot,.291+rise,.27)],n=20,steps=4)
    start = len(m.vertices)
    m.loft('hide',[(0,0,0,.19,.215),(0,0,.035,.272,.299),
          (0,0,.122,.303,.324),(0,0,.246,.272,.286),(0,0,.39,.252,.259)],
          power=.87,n=28,steps=4)
    for i in range(5):
        u = -.28+i*.918
        m.oval('horn',(cos(u)*.268,sin(u)*.287,.104),(.073,.071,.096),n=12)
    m.oval('black',(0,0,.004),(.218,.229,.019),n=16)
    for j in range(3):
        h = .225+j*.069
        m.oval('sable',(0,0,h),(.298-.009*j,.299-.01*j,.073),n=16)
    m.transform(start,Matrix.Rotation(-.943*lift,3,'X'),(x,foot,rise))
    shaggy(m,rand,[(x,foot,.321+rise,.235,.243),
              (x,foot,.491+rise,.293,.314),(x,anchor+.67*step,.685+rise,.312,.338),
              (x,anchor+.366*step,.882+rise,.328,.362),(x,anchor+.2*step,1.125+.45*rise,.354,.389),
              (x,anchor,1.438,.393,.431),(x,anchor,1.655,.297,.339)],
           (13,16,16,17,16),.247,'sable',('russet','chestnut','sable','chestnut','fox'))


def mammoth(m,a):
    rand = Random(6342)
    bob = .042*cos(2*a-.219)
    sway = .06*sin(a)
    for s in (-1,1):
        mammoth_leg(m,rand,a,s,False)
        mammoth_leg(m,rand,a,s,True)
    start = len(m.vertices)
    shaggy(m,rand,[(0,.859,.935,.525,.762),(0,.824,1.155,.817,1.373),
        (0,.828,1.373,.961,1.526),(0,.829,1.593,1.036,1.624),
        (0,.868,1.813,1.071,1.692),(0,.891,2.044,1.044,1.655),
        (0,.981,2.243,.982,1.538),(0,1.037,2.457,.834,1.363),
        (0,1.136,2.633,.619,1.098),(0,1.28,2.787,.46,.776),
        (0,1.378,2.895,.196,.348),(0,1.378,2.923,.018,.029)],
        (36,42,48,51,51,47,39,32,23,9),.414,'sable',
        ('russet','russet','chestnut','fox','chestnut','russet'))
    # Low-hanging tail with a pendulous dark brush.
    tail = [(0,-.668,2.244,.126),(.061*sin(a),-.894,1.986,.109),
        (.163*sin(a-.326),-.963,1.708,.088),(.249*sin(a-.624),-.972,1.371,.068),
        (.291*sin(a-.937),-.927,1.106,.057)]
    m.tube('fox',tail,steps=5,n=16)
    x,y,z,r = tail[-1]
    m.oval('umber',(x,y,z-.076),(.116,.118,.172),n=16)
    for j in range(9):
        t = j*tau/9
        direction = X*cos(t)+Y*sin(t)
        locks(m,rand,Vector((x,y,z+.025))+direction*.053,direction,Z.cross(direction),
              .056,rand.uniform(.213,.327),rand.choice(('sable','chestnut','umber')),-.038)
    m.transform(start,Matrix.Rotation(.038*sin(a),3,'Y'),(sway*.046,0,bob))

    # The head and the tusk roots nod together. Seen from the road the tips
    # frame the bulky body, with the inner curve still clear against the fur.
    start = len(m.vertices)
    m.oval('sable',(0,2.358,2.201),(.781,.791,.851),n=32)
    m.oval('hide',(0,2.769,1.842),(.563,.411,.466),n=24)
    m.tube('hide',[(0,3.024,2.364,.287),(0,3.19,1.887,.244),
             (.021,3.246,1.349,.189),(.169*sin(a),3.442,.78,.142),
             (.22*sin(a),3.772,.663,.111),(.27*sin(a),3.905,.913,.093)],n=22,steps=6)
    for j in range(12):
        m.oval('sable',(.01,3.217+j*.007,1.893-j*.056),(.251-j*.005,.248-j*.005,.049),n=14)
    for s in (-1,1):
        m.oval('chestnut',(s*.811,2.21,2.33),(.294,.194,.422),n=20)
        m.oval('ear',(s*.852,2.339,2.338),(.213,.086,.279),n=16)
        m.oval('black',(s*.495,2.941,2.368),(.115,.082,.111),n=16)
        m.oval('amber',(s*.493,3.009,2.36),(.088,.056,.089),n=12)
        m.oval('pupil',(s*.489,3.059,2.368),(.064,.039,.07),n=12)
        m.oval('spark',(s*.509,3.08,2.402),(.019,.021,.022),n=10)
        m.tube('fox',[(s*.281,3.006,2.468,.05),(s*.486,2.964,2.504,.079),
                       (s*.638,2.811,2.414,.064)],n=14)
        m.oval('sable',(s*.458,2.878,1.839),(.265,.293,.268))
        m.tube('ivory',[(s*.434,2.83,1.889,.177),(s*.59,3.109,1.643,.172),
             (s*.925,3.439,1.407,.149),(s*1.229,3.536,1.428,.125),
             (s*1.381,3.552,1.688,.104),(s*1.396,3.451,2.031,.071),
             (s*1.287,3.282,2.325,.042),(s*1.081,3.104,2.526,.002)],n=24,steps=6)
    for j in range(48):
        t = j*tau/48
        radial = X*cos(t)+Y*sin(t)
        r = .64 if j%2 else .504
        locks(m,rand,Vector((0,2.358,2.963+(j%2)*.07))+radial*r,
              radial,Z.cross(radial),.141,rand.uniform(.31,.461),
              rand.choice(('fox','russet','chestnut')),.149,.073)
    m.transform(start,Matrix.Rotation(.048*sin(a+.42),3,'Z'),(0,0,-bob*.69))


def pose(name,a):
    creature = Creature()
    if name=='mammoth':
        mammoth(creature,a)
    elif name in ('dino-trex','dino-raptor'):
        theropod(creature,name=='dino-raptor',a)
    else:
        raise ValueError(name)
    ground = min(p.z for p in creature.vertices)
    for p in creature.vertices:
        p.z -= ground
    return creature


_NEUTRAL = {}


def build(name,phase=0.):
    animal = pose(name,phase*tau)
    if name not in _NEUTRAL:
        neutral = animal if phase==0 else pose(name,0.)
        _NEUTRAL[name] = [v for p in neutral.vertices for v in p]
    return animal.publish(name,_NEUTRAL[name])
