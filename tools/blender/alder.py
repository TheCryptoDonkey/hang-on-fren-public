"""Alder Valley Grid Response, from The Winter Grid.

The section table and fittings are in the donor van's longitudinal coordinates.
P() shifts the origin to the rear axle and uses Blender Z for height.
"""
from math import cos, sin, sqrt, pi, tau
from mathutils import Vector
from formula import decal
from livery import BILLION, sticker
from sports import block, colour, disc, lathe, loft, material, mesh, panel, rail

AXLES = (-1.22, 1.25)
R = .495
# Longitudinal station, half width, sill, belt and crown, in metres.
SECTIONS = (
    (-2.130,.865,.840,1.470,2.059), (-2.085,.977,.779,1.490,2.159),
    (-1.926,1.035,.705,1.540,2.228), (-1.660,1.054,.696,1.550,2.244),
    (-.640,1.048,.697,1.550,2.258), (.310,1.041,.706,1.520,2.245),
    (.578,1.038,.707,1.500,2.177), (.689,1.037,.708,1.500,2.119),
    (1.141,1.043,.713,1.440,1.568), (1.225,1.046,.714,1.400,1.465),
    (1.680,1.033,.732,1.345,1.414), (1.966,1.003,.768,1.280,1.381),
    (2.095,.940,.795,1.250,1.315), (2.152,.844,.820,1.228,1.275),
)


def P(x,y,z):
    return (x, y-AXLES[0], z)


def box(mat,x,y,z,w,d,h,edge=.012,yaw=0):
    obj = block(mat.name, (0,0,0), (w,d,h), mat, edge)
    obj.location = P(x,y,z)
    obj.rotation_euler.z = yaw
    return obj


def weathering(paint,trim=False):
    """Two scales of salt spatter and vertical streaks, faded into powder at the crown."""
    tree = paint.node_tree
    shader = tree.nodes.get('Principled BSDF').inputs
    link = tree.links.new
    new = tree.nodes.new
    def op(kind,a,b):
        node = new('ShaderNodeMath')
        node.operation = kind
        for i,source in enumerate((a,b)):
            if isinstance(source,(int,float)):
                node.inputs[i].default_value = source
            else:
                link(source,node.inputs[i])
        return node.outputs[0]

    xyz = new('ShaderNodeNewGeometry').outputs['Position']
    split = new('ShaderNodeSeparateXYZ')
    link(xyz,split.inputs[0])
    x,y,z = split.outputs
    scale = new('ShaderNodeVectorMath')
    scale.operation = 'MULTIPLY'
    scale.inputs[1].default_value = (27,30,2.5)
    link(xyz,scale.inputs[0])

    def noise(size,source=xyz):
        node = new('ShaderNodeTexNoise')
        node.inputs['Scale'].default_value = size
        node.inputs['Detail'].default_value = 2.1
        link(source,node.inputs[0])
        return node.outputs['Fac']

    def fade(value,low,high):
        node = new('ShaderNodeMapRange')
        node.interpolation_type = 'SMOOTHSTEP'
        link(value,node.inputs[0])
        node.inputs[1].default_value = low
        node.inputs[2].default_value = high
        return node.outputs[0]

    def mix(a,b,f):
        node = new('ShaderNodeMixRGB')
        link(f,node.inputs[0])
        for i,v in enumerate((a,b),1):
            if isinstance(v,tuple):
                node.inputs[i].default_value = v
            else:
                link(v,node.inputs[i])
        return node.outputs[0]

    grain = noise(85)
    cloud = noise(13)
    streak = noise(1,scale.outputs[0])
    low = fade(op('ADD',z,op('MULTIPLY',.36,streak)),1.58,.95)
    salt = fade(op('ADD',cloud,op('MULTIPLY',grain,.36)),.49,.87)
    dirt = op('MULTIPLY',low,op('ADD',.36,op('MULTIPLY',.5,salt)))
    edge = fade(op('ABSOLUTE',x,0),.99,.51)
    roof = fade(op('ADD',z,op('MULTIPLY',.056,cloud)),2.12,2.24)
    hood = op('MULTIPLY',fade(y,2.45,2.68),fade(y,3.29,3.10))
    hood = op('MULTIPLY',hood,fade(z,1.34,1.44))
    dust = op('MAXIMUM',op('MULTIPLY',roof,op('ADD',.52,op('MULTIPLY',edge,.46))),
              op('MULTIPLY',hood,edge))
    powder = op('MULTIPLY',dust,fade(op('ADD',cloud,grain),.82,1.35))
    # Broken-up deposits behind the wheels, with thinner vertical run marks.
    grit = fade(op('ADD',op('MULTIPLY',streak,.68),grain),.94,1.18)
    spray = op('MULTIPLY',grit,fade(z,1.57,.93))
    substrate = tuple(shader['Base Color'].default_value)
    if trim:
        dirt = op('MULTIPLY',op('MULTIPLY',dirt,salt),.27)
    base = mix(substrate,(.24,.20,.15,1),dirt)
    base = mix(base,(.106,.077,.058,1),spray)
    if trim:
        link(base,shader['Base Color'])
        return
    link(mix(base,(.66,.72,.77,1),powder),shader['Base Color'])
    weather = op('MAXIMUM',dirt,powder)
    link(op('ADD',.42,op('MULTIPLY',.42,weather)),shader['Roughness'])
    bump = new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = .22
    bump.inputs['Distance'].default_value = .0018
    link(op('MULTIPLY',grain,weather),bump.inputs['Height'])
    link(bump.outputs[0],shader['Normal'])


def section(y):
    a,b = next((a,b) for a,b in zip(SECTIONS,SECTIONS[1:]) if y<=b[0])
    t = (y-a[0])/(b[0]-a[0])
    w,sill,belt,roof = (u+(v-u)*t for u,v in zip(a[1:],b[1:]))
    lower = max(sill,R+sqrt(max(0,.627**2-min((y-axle)**2 for axle in AXLES))))
    h = roof-belt
    return [(w*.86,lower),(w*.965,lower),(w,lower+.035),(w,belt-.069),
            (w*.997,belt-.018),(w*.985,belt+.018),(w*.942,belt+h*.76),
            (w*.902,roof-h*.08),(w*.819,roof-h*.022),(0,roof)]


def skin(y,z):
    profile = section(y)
    for (a,lo),(b,hi) in zip(profile,profile[1:]):
        if lo<=z<=hi and hi>lo:
            return a+(z-lo)/(hi-lo)*(b-a)
    return profile[0][0]


def shell(paint, seal, glass):
    stations = {r[0] for r in SECTIONS}
    stations.update(a+i*.047 for a in AXLES for i in range(-14,15))
    rings = []
    for y in sorted(stations):
        row = section(y)
        rings.append([P(-x,y,z) for x,z in row[:-1]]+[P(x,y,z) for x,z in reversed(row)])
    body = loft('Pressed monocoque',rings,paint)
    for face in body.data.polygons[-2:]:
        face.use_smooth = False

    for gasket in (True, False):
        mat = seal if gasket else glass
        wind = []
        for i in range(25):
            t = i/24 if gasket else .045+.91*i/24
            y = .671+.483*t
            width = (.758+.076*t)*(1 if gasket else .965)
            wind.append([P(x,y,section(y)[-1][1]-.016*abs(x)+(.022 if gasket else .026))
                         for x in (width*(j/8-1) for j in range(17))])
        loft('Windscreen',wind,mat,True,False,False)
        for s in (-1,1):
            window = []
            for i in range(41):
                t = i/40 if gasket else .023+.954*i/40
                y = -.615+1.614*t
                top = min(2.08+.016*t,2.096-.386*(y-.449),2.037-1.16*(y-.602))
                bottom = 1.553-.011*t
                if not gasket:
                    top -= .03
                    bottom += .03
                row = []
                for j in range(11):
                    z = bottom+(top-bottom)*j/10
                    row.append(P(s*(skin(y,z)+(.013 if gasket else .019)),y,z))
                window.append(row if s<0 else row[::-1])
            loft('Cab glass',window,mat,True,False,False)
    for s in (-1,1):
        rail('Quarter light seal',[P(s*(skin(-.41,z)+.018),-.41,z) for z in (1.55,1.8,2.08)],.024,seal)
        rail('Cab shut line',[P(s*(skin(y,z)+.002),y,z) for y,z in
             ((-.58,1.56),(-.58,1.43),(-.58,1.01),(-.55,.94),(.47,.94))],.008,seal)
    for x in (-.62,.11):
        def blade(u,v):
            return P(x+u,v+.007,section(v)[-1][1]-abs(x+u)*.016+.049)
        rail('Wiper arm',[blade(0,1.115),blade(.25,1.037)],.012,seal)
        rail('Wiper blade',[blade(.105,1.062),blade(.58,1.007)],.016,seal)


def wheels(rubber, bumper, alloy):
    tyre = material('All terrain rubber','1c2027',0,.98)
    steel = material('Pressed steel','646e76',.63,.43)
    ridge = material('Worn tread','343638',0,.91)
    for y in AXLES:
        disc('Axle',P(0,y,R),(1,0,0),.069,2.03,rubber)
        disc('Differential',P(0,y,R),(1,0,0),.155,.34,bumper)
        for s in (-1,1):
            box(rubber,s*1.09,y-.566,.638,.268,.046,.279)
            profile = ((.706,1.048),(.685,1.15),(.635,1.211),(.602,1.172),(.602,.79))
            rows = []
            for i in range(41):
                a = .37+(pi-.74)*i/40
                row = [P(s*x,y+cos(a)*r,R+sin(a)*r) for r,x in profile]
                rows.append(row if s>0 else row[::-1])
            loft('Flared arch',rows,bumper,True,False,False)
            centre = P(s*1.04,y,R)
            axis = (s,0,0)
            lathe('Tyre',centre,axis,[(-.19,.241),(-.2,.32),(-.201,.425),(-.196,.45),
                  (-.17,.472),(-.14,.479),(-.11,.473),(.11,.473),(.14,.479),
                  (.17,.472),(.196,.45),(.201,.425),(.2,.32),(.19,.241)],tyre,64)
            # Three staggered bands of 28 interlocking lugs, one mesh per wheel.
            points,faces = [],[]
            for band in (-1,0,1):
                for i in range(28):
                    a = tau*(i+(.5 if not band else 0))/28
                    n = len(points)
                    for r in (.466,.495):
                        for u,v in ((-1,-1),(1,-1),(1,1),(-1,1)):
                            d = (v*.041+band*u*.012)/r
                            points.append(P(s*1.04+band*.103+u*.0455,y+r*sin(a+d),R+r*cos(a+d)))
                    for face in ((3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)):
                        faces.append(tuple(n+j for j in face))
            mesh('Chevron tread',points,faces,ridge,False,.003)
            disc('Steel hub',centre,axis,.25,.37,steel,48)
            for r,wire,x,mat in ((.226,.018,.193,alloy),(.265,.004,.198,ridge),(.39,.004,.2,ridge)):
                lathe('Raised bead',centre,axis,[(x+wire*cos(i*pi/6),r+wire*sin(i*pi/6)) for i in range(13)],mat,56)
            for i in range(6):
                a = i*pi/3
                spoke = box(bumper,s*1.23,y+.145*sin(a),R+.145*cos(a),.032,.055,.124)
                spoke.rotation_euler.x = -a
                disc('Hex nut',P(s*1.257,y+.087*sin(a),R+.087*cos(a)),axis,.018,.024,alloy,6)
            disc('Grease cap',P(s*1.251,y,R),axis,.063,.028,steel,12)


def registration(black):
    ink = material('Plate ink','101418',.01,.86)
    for sign,y,z,width,height,bg in ((-1,-2.354,.915,.670,.157,'efbf46'),(1,2.267,.765,.552,.129,'e9edf0')):
        box(black,0,y,z,width,.012,height,.005)
        box(material('Reflective registration',bg,.075,.38,.12,.14),0,y+sign*.006,z,width*.97,.006,height*.87,.003)
        decal('R3T 4RD',P(0,y+sign*.010,z),(-sign,0,0),(0,0,1),width*.75,height*.61,ink,.018)
        for x in (-.445,.445):
            disc('Plate screw',P(x*width,y+sign*.011,z),(0,1,0),width*.011,.004,ink,12)


def rear(panel_mat, black, bumper, alloy, glass, amber, white):
    tail = material('Running lamp','f93125',.12,.25,.4,.7)
    red = material('Lamp surround','611d1f',.15,.31,.38)
    reverse = material('Reverse lens','e6efff',.25,.3,.5,.02)
    box(black,0,-2.137,1.494,1.579,.047,1.009)
    for x,width in ((-.423,.712),(.366,.832)):
        s = 1 if x>0 else -1
        box(panel_mat,x,-2.172,1.492,width,.056,.964,.018)
        box(bumper,x,-2.201,1.542,width*.92,.028,.034)
        box(black,x,-2.199,1.751,width*.89,.050,.344,.024)
        box(glass,x,-2.227,1.75,width*.80,.027,.274)
        for z in (1.654,1.741,1.827):
            box(bumper,x,-2.242,z,width*.83,.025,.017)
        for z in (1.164,1.862):
            box(bumper,s*.737,-2.229,z,.111,.055,.069)
            disc('Pivot pin',P(s*.782,-2.228,z),(0,0,1),.018,.079,alloy)
            disc('Hinge bolt',P(s*.745,-2.259,z),(0,1,0),.014,.012,alloy,6)
        box(black,s*.855,-2.084,1.286,.173,.118,.495,.024,s*.34)
        box(red,s*.871,-2.143,1.319,.124,.053,.358,.019,s*.34)
        for z in (1.23,1.377):
            box(tail,s*.869,-2.179,z,.071,.018,.071,.008,s*.34)
            for offset in (-.022,0,.022):
                box(tail,s*.87,-2.189,z+offset,.065,.005,.006,.002,s*.34)
        box(amber,s*.870,-2.161,1.152,.096,.024,.050)
        box(reverse,s*.867,-2.155,1.086,.109,.027,.05)
        box(amber,s*.792,-2.345,.785,.174,.023,.038)
        box(white,s*.243,-2.35,1.011,.066,.03,.016)
        rail('Recovery eye',[P(s*.568+.068*cos(i*pi/16),-2.264,.629+.068*sin(i*pi/16))
                             for i in range(32)],.022,alloy,True)
    sticker(BILLION,P(-.421,-2.204,1.327),.35)
    # Keep the door latch and the 600 Billion roundel clear. Lower the
    # service crest on the second door for the driver's mountain decal.
    sticker('crypto-donkey.jpg',P(.401,-2.205,1.368),.302)
    for side in (-1,1):
        sticker('crypto-donkey.jpg',P(side*1.052,.014,1.194),.411,(0,side,0),
                contour=lambda x,y,z:P(side*(skin(y+AXLES[0],z)+.004),y+AXLES[0],z))
    shield = material('Response crest','21292e',0,.73)
    gold = material('Lightning field','ecb668',0,.73)
    typeface = material('Fleet lettering','eeece0',0,.73,0,.09)
    box(shield,.354,-2.202,1.122,.60,.003,.157)
    box(gold,.127,-2.204,1.122,.106,.002,.123)
    bolt = [( .054+u*.60/768,1.2005-v*.157/203) for u,v in
            ((103,44),(57,113),(91,113),(83,158),(131,88),(95,88))]
    panel('Lightning flash',bolt[::-1],-2.206-AXLES[0],.001,shield,0)
    for text,x,z,w,h in (('ALDER VALLEY',.408,1.143,.416,.042),('GRID RESPONSE',.354,1.098,.303,.023)):
        decal(text,P(x,-2.205,z),(1,0,0),(0,0,1),w,h,typeface)
    box(black,.062,-2.209,1.461,.166,.025,.094)
    box(alloy,.063,-2.226,1.467,.104,.024,.027)
    box(bumper,0,-2.166,2.034,.441,.072,.066)
    box(tail,0,-2.205,2.039,.360,.014,.024)
    box(bumper,0,-2.171,.788,2.061,.345,.233,.037)
    box(black,0,-2.248,.928,.789,.201,.198,.024)
    box(alloy,0,-2.262,.709,1.43,.183,.081)
    for x in (-.645,-.43,.43,.645):
        disc('Bumper bolt',P(x,-2.355,.709),(0,1,0),.016,.009,bumper,6)


def rack(black,bumper):
    beacon = material('Amber beacon','ff9e34',.1,.23,.6,1.5)
    boards = material('Traction boards','a74525',0,.67)
    for s in (-1,1):
        box(bumper,s*.708,-.648,2.388,.062,2.378,.082)
        for y in (-1.69,.335):
            box(bumper,s*.705,y,2.311,.116,.146,.154)
        box(bumper,s*.614,.32,2.395,.39,.237,.082)
        box(beacon,s*.614,.32,2.456,.311,.171,.075,.026)
    for y in (-1.72,-1.24,-.76,-.22,.305):
        box(bumper,0,y,2.365,1.445,.073,.054)
    for x in (.27,.521):
        box(boards,x,-.767,2.415,.208,1.425,.068)
        for i in range(8):
            box(bumper,x,-1.31+i*.151,2.452,.157,.037,.025)
    for y in (-1.15,-.39):
        box(black,.395,y,2.444,.52,.051,.044)
    box(bumper,-.59,-1.684,2.309,.11,.104,.077)
    rail('Whip aerial',[P(-.59,-1.684,2.332),P(-.604,-1.75,2.809)],.008,black)


def build(name):
    paint = material('Alder Valley ochre','c2883a',.16,.42,.42)
    paint.node_tree.nodes.get('Principled BSDF').inputs['Coat Roughness'].default_value = .24
    pressed = paint.copy()
    pressed.name = 'Pressed return'
    pressed.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value = tuple(
        c*.82 for c in colour('c2883a')[:3])+(1.,)
    weathering(paint)
    weathering(pressed)
    black = material('Rubber trim','111a21',0,.92)
    bumper = material('Powder coat','26313b',.19,.73)
    weathering(bumper,True)
    alloy = material('Galvanised alloy','8b9295',.71,.47)
    glass = material('Cab glass','103344',.24,.17,1)
    amber = material('Reflex amber','d6872b',.25,.39,.32)
    lamps = material('Plate lamp','ffe9b9',0,.25,.3,.63)
    head = material('Headlamp','ffecd0',0,.3,.3,2.05)
    shell(paint,black,glass)
    backlight = material('Privacy glass','103344',.08,.24,.21)
    backlight.node_tree.nodes.get('Principled BSDF').inputs['Specular IOR Level'].default_value = .18
    rear(pressed,black,bumper,alloy,backlight,amber,lamps)
    registration(black)
    wheels(black,bumper,alloy)
    rack(black,bumper)
    box(black,0,.027,.548,1.53,3.79,.297,.055)
    box(bumper,0,2.087,.756,1.98,.31,.237,.04)
    box(alloy,0,2.17,.665,1.05,.205,.118)
    box(black,0,2.143,1.014,1.31,.072,.337)
    box(bumper,0,2.187,1.033,1.09,.045,.24)
    for z in (.957,1.007,1.057,1.107):
        box(black,0,2.211,z,1.02,.016,.022)
    box(alloy,0,2.224,1.043,.123,.019,.055)
    box(black,0,2.246,.765,.61,.035,.151)
    for s in (-1,1):
        box(bumper,s*.71,2.108,1.088,.282,.113,.235)
        disc('Lamp bezel',P(s*.71,2.167,1.092),(0,1,0),.096,.026,alloy)
        disc('Dipped beam',P(s*.71,2.184,1.092),(0,1,0),.071,.012,head)
        box(amber,s*.832,2.133,1.062,.036,.024,.079)
        box(black,s*1.057,-.449,1.464,.021,.148,.064)
        box(alloy,s*1.071,-.445,1.474,.016,.101,.026)
        box(black,s*1.106,.884,1.554,.31,.12,.085)
        for mat,offset,w,d,h in ((bumper,0,.251,.164,.368),(black,-.081,.232,.029,.342),
                                 (glass,-.098,.205,.008,.314)):
            box(mat,s*(1.24+offset*sin(.29)),.81+offset*cos(.29),1.66,w,d,h,.035,-s*.29)
        box(bumper,s*1.051,.006,.871,.068,1.138,.142)
        box(alloy,s*1.094,.077,.749,.174,1.167,.081)
        for y in (-.332,-.128,.076,.28,.484):
            box(black,s*1.113,y,.793,.115,.118,.019)
        box(pressed,s*1.023,-1.334,1.739,.075,.946,.422,.031)
        sticker(BILLION,P(s*1.064,-1.405,1.764),.317,(0,s,0))
        for z in (1.647,1.738,1.829):
            box(bumper,s*1.066,-1.035,z,.023,.184,.031)
