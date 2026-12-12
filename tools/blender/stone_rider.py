"""The 600B Years BC double act, seen from behind. +Y runs up the road.

The origin is the centre of the rear contact line. Steering changes the
uprights, the sprung body and the occupants separately. Both riders stay
in their seats, even at the extremes of the nine-pose sequence.
"""
from math import cos, pi, radians, sin, tau
from random import Random

import bpy
from mathutils import Matrix, Vector

from scooters import X, Y, Z, _Mesh, _smooth
from sports import colour, material, steps


COLOURS = {
    'bark': 'a45121', 'wood': 'd98135', 'heart': 'ffb957',
    'grain': '652713', 'cut': 'f39e47', 'lash': '783611', 'rope': 'ce8332',
    'stone': '8c8892', 'fissure': '4b4352', 'chip': 'd5c6af',
    'hide': 'f6bd70', 'fringe': 'ffdb8d', 'leather': 'a35024',
    'skin': 'a85b3b', 'warm': 'd68853', 'ear': '993f2b',
    'lip': '9e4836', 'white': 'd8aa82', 'iris': '414635',
    'coat': 'ff9d12', 'spot': '35151a', 'russet': '983c16',
    'hair': '502012', 'dark': '281213', 'copper': '813617', 'honey': 'cf732e',
    'umber': '361711', 'strap': '402017', 'stitch': 'da9349', 'charcoal': '19151a',
    'pelt': '362a27', 'bristle': '514139',
    'fur': '8a351c', 'fluff': 'ae481d', 'peach': 'ffac62', 'apricot': 'ec7542',
    'eye': '190d17', 'bone': 'fff0bd', 'jade': '11e7b3', 'rose': 'ff3358',
}


def _paint(tag):
    mat = material('Bedrock / ' + tag, COLOURS[tag], rough=.58)
    if tag in ('charcoal', 'pelt', 'bristle'):
        bsdf = mat.node_tree.nodes.get('Principled BSDF').inputs
        bsdf['Specular IOR Level'].default_value = .09
        bsdf['Roughness'].default_value = .83
    if tag in ('dark', 'hair', 'copper', 'umber', 'honey'):
        bsdf = mat.node_tree.nodes.get('Principled BSDF').inputs
        bsdf['Specular IOR Level'].default_value = .18
        bsdf['Roughness'].default_value = .47
        bsdf['Sheen Weight'].default_value = .08
    if tag not in ('bark','wood','stone','hide','fur','coat'):
        return mat
    # Grain follows the long axis of the hollow log. The two noise scales
    # on the wheels break up both the silhouette-sized patches and the grit.
    nodes, wire = mat.node_tree.nodes, mat.node_tree.links.new
    stone = tag == 'stone'
    wood = tag in ('bark','wood')
    vector = nodes.new('ShaderNodeTexCoord').outputs['Object']
    if wood:
        stretch = nodes.new('ShaderNodeVectorMath')
        stretch.operation = 'MULTIPLY'
        stretch.inputs[1].default_value = (.77, 5.5, 8)
        wire(vector, stretch.inputs[0])
        vector = stretch.outputs[0]
    noise = nodes.new('ShaderNodeTexNoise')
    wire(vector, noise.inputs[0])
    noise.inputs['Scale'].default_value = 13 if stone else 6 if wood else 33
    noise.inputs['Detail'].default_value = 4
    noise.inputs['Distortion'].default_value = .38
    ramp = nodes.new('ShaderNodeValToRGB')
    if stone:
        stops = ((.23,'393342'),(.436,'686679'),(.54,'a3a0a5'),(.691,'e4d5bb'))
    elif wood:
        stops = ((.22,'431817'),(.418,'803415'),(.56,'b85a21'),(.791,'ffc266'))
    else:
        stops = ((.24,COLOURS[{'coat':'honey','fur':'hair','hide':'rope'}[tag]]),
                 (.65,COLOURS[tag]))
    colours = ramp.color_ramp.elements
    for i, (pos,rgb) in enumerate(stops):
        stop = colours[i] if i < 2 else colours.new(pos)
        stop.position = pos
        stop.color = colour(rgb)
    shader = nodes.get('Principled BSDF')
    wire(noise.outputs['Fac'], ramp.inputs[0])
    wire(ramp.outputs[0], shader.inputs['Base Color'])
    bump = nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = .48 if stone else .33
    bump.inputs['Distance'].default_value = .008 if stone or wood else .002
    wire(noise.outputs['Fac'], bump.inputs['Height'])
    wire(bump.outputs[0], shader.inputs['Normal'])
    return mat


def _transform(m, start, pivot, rotation, shift=Vector()):
    pivot = Vector(pivot)
    offset = pivot - rotation @ pivot + shift
    m.vertices[start:] = [rotation @ v + offset for v in m.vertices[start:]]


def _disc(m, tag, pos, r, length, axis=X):
    c = Vector(pos)
    m.tube(tag, [c-axis*length/2, c+axis*length/2], r,
           axis=Y if axis == X else X, n=32, steps=1)


def _roller(m, side, front, lean):
    x = side*(.825 if front else .66)
    y, r, w = (1.2,.266,.111) if front else (0,.294,.138)
    axle = Vector((x,y,r))
    first = len(m.vertices)
    # Cut shoulders, chipped edges, and a circular load-bearing track.
    rings = []
    for u,ratio in ((-1,.724),(-.976,.864),(-.825,.978),(-.64,1),
                    (.64,1),(.825,.976),(.976,.874),(1,.738)):
        ring = []
        for i in range(48):
            a = tau*i/48
            chip = sin(13*a+u)*sin(7*a+side)**2
            radial = r*ratio - (.004+.004*chip if ratio < 1 else 0)
            ring.append(axle + Vector((w*u,radial*cos(a),radial*sin(a))))
        rings.append(ring)
    m.surface('stone',rings)
    # Flint veins wrap onto the rear tread. Low contrast keeps them quiet
    # as the wheel yaws while still showing the stone at sprite resolution.
    for j in range(5):
        centre = pi + j*1.23 + side*.28 + front*.65
        path = []
        for i,u in enumerate((-.91,-.79,-.55,-.29,.012)):
            a = centre + (.012,-.056,.054,.035,.131)[i]
            d = r*(.91,.967,1,1,1)[i] - .007*max(0.,-sin(a))**15
            path.append((x+w*u,y+d*cos(a),r+d*sin(a),(.003,.006,.005,.004,.0005)[i]))
        m.tube('fissure',path,steps=1,n=6)
    for dx, radius, tag in ((w,.137,'fissure'),(w+.019,.11,'grain'),
                            (w+.037,.087,'wood'),(w+.055,.066,'cut')):
        _disc(m,tag,(x+side*dx,y,r),radius,.037)
    _disc(m,'grain',(x+side*(w+.074),y,r),.024,.008)
    if front:
        _transform(m,first,axle,Matrix.Rotation(radians(-12*lean),3,'Z'))


def _binding(m, x, y, z, radius=.059):
    # Two counter-wound ropes cross over the upright.
    for side in (-1,1):
        path = [(x+radius*cos(t),y+radius*sin(t),z+side*.041*sin(t))
                for t in steps(0,tau,30)]
        m.tube('lash',path,.022,steps=1)
        m.tube('rope',[(a,b,c+.008) for a,b,c in path],.014,steps=1)


def _canopy(m, lean):
    for s in (-1,1):
        x = s*.668
        m.tube('wood',[(x,.617,.622,.052),(x,.61,1.135,.042),
                       (x,.653,1.656,.036),(x,.659,1.979,.045)],n=18)
        m.tube('cut',[(x-.01,.568,1.031),(x-.019,.593,1.43),
                     (x-.013,.621,1.8)],.006)
        _disc(m,'cut',(x,.659,1.98),.034,.015,Z)
        _binding(m,x,.61,.883)
        _binding(m,x,.648,1.863)
        for i in range(2):
            m.tube('lash',[(x,.609,1.852),(x+s*.074,.559,1.81),
                            (x+s*(.055+.054*i),.527,1.752+.032*i)],.012)
    for y in (.389,.951):
        m.tube('wood',[(-.748,y,1.888),(0,y,1.821),(.748,y,1.888)],.037)
        for side in (-1,1):
            _disc(m,'cut',(side*.748,y,1.888),.03,.008)
    for s in (-1,1):
        m.tube('wood',[(s*.667,.322,1.895),(s*.667,.662,1.851),
                       (s*.667,1.018,1.91)],.037)
        _disc(m,'cut',(s*.667,.318,1.895),.034,.009,Y)

    def edge(u,v):
        # The hide gathers at its poles and billows behind the occupants.
        ripple = .012*sin(17*u+v*2)+.006*cos(31*u-v*5)
        return (.691*u,.39+.572*v,1.811+.089*u*u+.036*sin(pi*v)+ripple)
    for i in range(42):
        a,b = -1+i/21,-1+(i+1)/21
        rows = []
        for v in steps(0,1,10):
            x,y,z = edge(a,v)
            q,p,h = edge(b,v)
            rows.append([Vector(pt) for pt in ((x,y,z),(q,p,h),(q,p,h-.019),(x,y,z-.019))])
        m.surface('hide',rows)
    rng = Random(612)
    for i in range(19):
        t = -1+(2*i+1)/19
        x,y,z = edge(t,0)
        d = rng.uniform(.062,.129)
        m.tube('hide' if i%4 else 'fringe',[(x,.43,z-.003,.054),
               (x,.355,z-.017,.047),(x-.021*lean,.316,z-.55*d,.036),
               (x-.052*lean+rng.uniform(-.018,.018),.295,z-d,.002)],
               axis=X,flat=.25,steps=4)


def _carriage(m, lean):
    m.oval('bark',(0,.611,.515),(.707,.768,.189),.53)
    m.oval('leather',(0,.612,.68),(.585,.373,.126),.52)
    for s in (-1,1):
        # Bowed gunwales, cut log ends, bearing timbers and lashings.
        x = .666*s
        m.tube('bark',[(x,-.205,.59,.137),(x,.245,.656,.109),
                       (x,.759,.691,.116),(x,1.398,.606,.13)],axis=X,flat=1.65,n=18)
        m.tube('cut',[(x,-.201,.805),(x,.525,.873),(x,1.333,.827)],.032)
        m.tube('wood',[(s*.433,-.362,.316),(s*.433,.365,.29),
                       (s*.433,1.449,.308)],.087,axis=X,n=16)
        _disc(m,'grain',(s*.433,-.364,.316),.082,.027,Y)
        _disc(m,'cut',(s*.433,-.382,.316),.066,.021,Y)
        _disc(m,'wood',(s*.433,-.398,.316),.036,.012,Y)
        for y in (.055,1.173):
            _binding(m,x,y,.845,.117)
    # The curved stern is carved across the trunk. The two shoulders taper
    # inwards above the rear rollers to give the wheels clearance to travel.
    m.loft('bark',[(0,-.117,.338,.423,.084),(0,-.132,.391,.508,.126),
                   (0,-.131,.558,.53,.179),(0,-.129,.669,.709,.183),
                   (0,-.097,.796,.746,.14),(0,-.077,.857,.699,.112)],.45,steps=4)
    m.tube('heart',[(-.717,-.083,.851),(-.523,-.157,.86),(0,-.167,.834),
                    (.524,-.157,.86),(.717,-.083,.851)],.031)
    m.oval('bark',(0,1.376,.655),(.704,.153,.207),.5)
    m.oval('cut',(0,1.375,.843),(.667,.135,.038),.6)
    for s in (-1,1):
        x = s*.693
        for i in range(3):
            a = -.032+i*.04
            m.tube('lash',[(x+a,-.002,.817),(x+a,-.18,.856),
                            (x+a,-.261,.771),(x+a,-.253,.68),
                            (x+a,-.188,.636)],.021)
        for i in range(3):
            z = .499+.061*i
            m.tube('grain',[(s*.198,-.303,z,.001),(s*.32,-.307,z+.011,.008),
                            (s*.41,-.292,z+.004,.007),(s*.496,-.269,z+.018,.001)])
    # Hand-cut lettering on a bone plate, held by two turquoise pegs.
    m.oval('grain',(0,-.32,.638),(.45,.046,.12),.43)
    m.oval('bone',(0,-.361,.641),(.43,.022,.105),.49)
    for s in (-1,1):
        m.oval('jade',(s*.397,-.382,.641),(.017,.012,.017))
    for path in [
            [(-.337,.581),(-.337,.701),(-.29,.701),(-.253,.674),(-.253,.612),(-.289,.581),(-.337,.581)],
            [(-.202,.581),(-.202,.701),(-.122,.581),(-.122,.701)],
            [(-.061,.701),(-.061,.581)]]:
        m.tube('dark',[(x,-.386,z) for x,z in path],.015,axis=Y,steps=1)
    for i in range(3):
        x = .064+i*.123
        if i == 0:
            path = [(x+.037,-.386,.705),(x-.012,-.386,.707),(x-.044,-.386,.67),
                    (x-.043,-.386,.603),(x,-.386,.579),(x+.04,-.386,.607),
                    (x+.026,-.386,.646),(x-.038,-.386,.635)]
        else:
            path = [(x+.041*cos(a),-.386,.643+.064*sin(a)) for a in steps(0,tau,20)]
        m.tube('dark',path,.015,axis=Y,steps=2)
    _canopy(m,lean)


def _tunic(m, torso):
    sections = list(_smooth(torso, 12))
    m.loft('coat', sections, n=48)

    def point(angle, row, lift):
        i = min(len(sections)-2, max(0, int(row)))
        x,y,z,w,d = [u+(v-u)*(row-i) for u,v in zip(sections[i], sections[i+1])]
        return Vector((x+(w+lift)*sin(angle),y-(d+lift)*cos(angle),z))

    # Flat rosettes follow the skin of the garment, including its folds.
    rng = Random(600)
    for i, count in enumerate((14,15,16,15,12)):
        for j in range(count):
            a = tau*(j+.46*(i%2)+rng.uniform(-.15,.15))/count
            t = 15+i*8.7+rng.uniform(-1.8,1.8)
            w,h = rng.uniform(.113,.187),rng.uniform(1.92,3.19)
            for colour, scales, lift in [('spot',(.043,.55,1),.003),('russet',(.043,.23,.47),.004)]:
                if colour == 'russet' and (j+i)%3:
                    continue
                rows = []
                for scale in scales:
                    ring = []
                    for phi in steps(0,tau,16)[:-1]:
                        radius = scale*(1+.19*cos(3*phi+j)+.08*sin(5*phi+i))
                        ring.append(point(a+w*radius*cos(phi),t+h*radius*sin(phi),lift))
                    rows.append(ring)
                m.surface(colour,rows)


def _dni(m, head, lean):
    """The opening rider, looking into the bend. Local +Y is his gaze."""
    start = len(m.vertices)
    # Broad brow, high hairline, taper from the cheekbones to a square jaw.
    m.loft('warm',[(0,.051,-.146,.076,.09),(0,.028,-.114,.129,.133),
                   (0,.008,-.047,.16,.161),(0,.001,.003,.159,.158),
                   (0,.003,.043,.155,.157),(0,-.004,.089,.151,.155),
                   (0,-.013,.136,.137,.134),(0,-.022,.173,.099,.098),
                   (0,-.023,.197,.028,.04)],.91,n=44,steps=4)
    for s in (-1,1):
        m.oval('warm',(s*.156,.002,-.018),(.028,.035,.056))
        m.oval('ear',(s*.179,.003,-.018),(.009,.024,.037))
        m.tube('skin',[(s*.184,.017,-.033),(s*.188,.003,-.011),
                       (s*.183,-.01,-.018)],.006)
        # Recessed eyes under knitted brows, with a catchlight on each iris.
        m.oval('skin',(s*.064,.144,.016),(.042,.012,.018))
        m.oval('white',(s*.064,.151,.013),(.032,.007,.01))
        m.oval('iris',(s*.064,.157,.015),(.013,.005,.011))
        m.oval('eye',(s*.064,.161,.015),(.008,.003,.009))
        m.oval('bone',(s*.061,.164,.019),(.0026,.002,.0026))
        m.tube('hair',[(s*.021,.161,.014,.001),(s*.062,.161,.025,.004),
                       (s*.103,.142,.017,.001)])
        m.tube('warm',[(s*.015,.15,.038,.013),(s*.065,.148,.052,.019),
                       (s*.128,.091,.047,.007)])
        m.tube('hair',[(s*.017,.166,.042,.004),(s*.062,.161,.049,.007),
                       (s*.101,.138,.049,.007),(s*.127,.106,.035,.001)])
        m.tube('skin',[(s*.008,.162,.032,.003),(s*.013,.157,.054,.002),
                       (s*.023,.153,.068,.0004)])
    m.loft('warm',[(0,.172,-.047,.018,.018),(0,.188,-.036,.03,.031),
                   (0,.185,-.019,.024,.028),(0,.162,.019,.02,.024),
                   (0,.15,.061,.024,.011)],n=24,steps=4)
    for s in (-1,1):
        m.oval('warm',(s*.026,.176,-.037),(.018,.02,.014))
        m.oval('ear',(s*.024,.192,-.044),(.011,.008,.005))
    # Dense beard with a separate moustache and irregular, curling ends.
    m.loft('umber',[(0,.158,-.354,.068,.056),(0,.124,-.282,.128,.087),
                    (0,.084,-.174,.149,.119),(0,.079,-.114,.16,.112),
                    (0,.069,-.078,.146,.082)],.85,n=44,steps=4)
    m.oval('lip',(0,.191,-.086),(.062,.012,.013))
    m.tube('dark',[(-.062,.203,-.09),(0,.204,-.083),(.061,.203,-.09)],.003)
    for s in (-1,1):
        m.tube('umber',[(s*.129,.037,.12,.017),(s*.149,.041,.072,.018),
                        (s*.152,.051,.047,.019),(s*.147,.056,-.036,.026),
                        (s*.119,.1,-.095,.044),(s*.115,.129,-.166,.047)])
        for k in range(6):
            m.tube('copper' if k%3==2 else 'hair',
                   [(s*.003,.188,-.056+.001*k,.006),(s*.036,.201,-.059-.003*k,.009),
                    (s*.071,.187,-.082-.004*k,.011),(s*.092,.189,-.139+.006*k,.001)],steps=5)
    rng = Random(614)
    tones = ('umber','hair','dark','hair','copper')
    for j in range(108):
        a = (j/107-.5)*pi*1.16
        f = sin(a)
        length = .281+.061*cos(a)+rng.uniform(-.035,.042)
        root = -.091+.067*abs(f)**3+rng.uniform(-.009,.005)
        depth = rng.uniform(-.013,.018)
        phase = rng.uniform(0,tau)
        path = []
        for t in steps(0,1,33):
            curl = .005*sin(t*22+phase)+.002*sin(t*43+j)
            # Taper the root into the cheek, then let the curl lift clear.
            inset = .044*max(0,1-t*7)**2
            x = f*(.154+depth-.062*t**2-inset)+curl-.013*t*t
            y = .067+(.128+depth-inset)*cos(a)+t*(.094-.036*cos(a))+curl*.5+.027*sin(t*3)
            z = root-length*t
            path.append((x,y,z,.011*(1-t**4)*min(1,12*t)+.0006))
        m.tube(rng.choice(('umber','hair','hair','umber','dark')),path,steps=1,n=8)
        m.tube('copper' if j%12 else 'honey',[(x+r*f,y+r*cos(a),z,r*.09)
               for x,y,z,r in path],steps=1,n=5)
    # Hair is rooted in the turning skull. The tips stream back along the
    # road, swinging outside the corner independently of his line of sight.
    m.oval('umber',(0,-.055,.063),(.178,.164,.155),n=40)
    m.oval('dark',(0,-.109,-.041),(.183,.123,.166),n=32)
    # Look through the bend before the cart reaches its full steering lock.
    gaze = Matrix.Rotation(-1.43*sin(lean*pi/2),3,'Z') @ Matrix.Rotation(.065*lean,3,'Y')
    _transform(m,start,(0,0,0),gaze,head)
    for i in range(68):
        a = -1.66+3.32*i/67
        f = sin(a)
        reach = .38+rng.uniform(-.071,.071)-.062*abs(f)
        sway = -.131-.172*lean+.04*sin(i*7.1)
        root = Vector((.114*f,.081-.035*f*f,.123-.052*f*f))
        crown = Vector((.171*f,-.048,.21-.113*f*f))
        neck = Vector((.183*f,-.056-.154*cos(a),.067-.092*f*f))
        # Soft curls with fine flyaways around the windward shoulder.
        path = []
        for t in steps(0,1,29):
            u = min(1,t/.45)
            v = max(0,(t-.45)/.55)
            p = root*(1-u)**2 + 2*u*(1-u)*crown + neck*u*u
            p.z += .067*sin(pi*u)
            p = gaze @ p
            ripple = (.004+.012*v)*sin(i*.93+t*18)+.006*sin(t*26+i*.76)
            p.x += (sway+.058*f)*v+ripple
            p.y -= .316*v+.034*sin(i*3)*v+.009*sin(i*4.11+t*14)
            p.z -= reach*v-.012*sin(t*13+i*2.7)-.038*v*v*abs(lean)
            path.append((*(head+p),.001+.022*(1-t**6)*min(1,t*9)))
        m.tube(tones[i%5],path,steps=2,n=8)
        if i%3:
            m.tube('copper' if i%4 else 'honey',
                   [(x+.007*f+.005*sin(i+j*.67),y-r*.92,z+r*.28,r*.119)
                    for j,(x,y,z,r) in enumerate(path)],steps=2,n=6)


def _driver(m, lean):
    hip = -.285
    shoulder = hip+.097*lean
    # Project the rosettes onto the actual rounded cross-section of the
    # tunic. The same spots follow him through every pose.
    torso = [(hip,.524,.716,.149,.151),(hip,.509,.864,.226,.184),
             (hip+.063*lean,.514,1.047,.221,.175),
             (shoulder,.575,1.228,.254,.162),(shoulder,.584,1.303,.211,.14),
             (shoulder,.589,1.352,.104,.081)]
    _tunic(m,torso)
    m.oval('skin',(shoulder,.569,1.33),(.095,.091,.146))
    # The steering hoop is lashed to a single tiller down to the front axle.
    m.tube('wood',[(hip,1.247,.46),(hip,1.159,.909),(hip,.995,1.072)],.041)
    def grip(a):
        return Vector((hip+.202*cos(a),1.018+.077*sin(a),1.072+.186*sin(a)))
    m.tube('grain',[grip(a) for a in steps(0,tau,36)],.026,steps=1)
    for k in range(3):
        m.tube('rope',[(hip,1.018,1.072),grip(k*tau/3-.51*lean)],.018)
    for s in (-1,1):
        m.tube('warm',[(hip+s*.094,.532,.796,.101),(hip+s*.116,.92,.813,.086),
                       (hip+s*.146,.937,.618,.065)],n=16)
        m.oval('warm',(hip+s*.135,1.032,.58),(.066,.137,.052))
        hand = grip((0 if s == 1 else pi)-.51*lean)
        root = Vector((shoulder+s*.221,.567,1.205-.039*s*lean))
        elbow = Vector((hip+s*.319+.067*lean,.603,.954-.06*s*lean))
        m.oval('warm',root,(.082,.091,.091))
        m.tube('warm',[(*root,.079),(*root.lerp(elbow,.421),.087),
                       (*elbow,.064),(*elbow.lerp(hand,.395),.066),(*hand,.041)],n=16)
        m.tube('leather',[elbow.lerp(hand,.711),elbow.lerp(hand,.814)],.059,n=16)
        m.oval('warm',hand,(.061,.056,.056),.84)
        for i in range(4):
            m.oval('warm',hand+Vector((s*.009,.04,(i-1.5)*.023)),(.046,.027,.014),n=8)

    # The dark shoulder wrap and cross-body satchel echo the title art.
    m.oval('charcoal',(shoulder+.166,.575,1.208),(.13,.148,.108),.9)
    rng = Random(7)
    for i in range(69):
        phi = i*tau/69
        px,py = cos(phi),sin(phi)
        path = []
        length = rng.uniform(1.98,2.55)
        for t in steps(.1,length,9):
            path.append((shoulder+.166+.142*px*sin(t)+.009*t,
                         .575+.177*py*sin(min(t,1.88))-.006*t*t,
                         1.212+.115*cos(t),.019*(1-(t/length)**3)+.0004))
        m.tube(rng.choice(('pelt','charcoal','charcoal','bristle')),path,n=6,steps=2)
    strap = [(hip-.18,.653,.881),(hip-.078+.056*lean,.699,1.028),
             (shoulder+.081,.746,1.203),(shoulder+.144,.702,1.289),
             (shoulder+.17,.62,1.342),(shoulder+.154,.481,1.323),
             (shoulder+.098,.412,1.238),(hip+.03+.08*lean,.339,1.136),
             (hip-.122+.05*lean,.342,.981),(hip-.193,.378,.887)]
    m.tube('strap',strap,.036,axis=X,flat=.42,n=16)
    m.tube('stitch',[(x+.023,y-.012,z) for x,y,z in strap],.003)
    m.oval('strap',(hip-.162,.35,.891),(.131,.078,.097),.63)
    m.oval('leather',(hip-.162,.307,.928),(.122,.046,.046),.71)
    m.oval('bone',(hip-.162,.255,.912),(.015,.009,.015))
    _dni(m,Vector((shoulder+.014*lean,.541,1.479-.025*lean**2)),lean)


def _monkey(m, lean):
    hip = .274
    neck = hip+.108*lean
    m.loft('fur',[(hip,.463,.74,.11,.137),(hip,.466,.895,.162,.151),
                  (hip+.067*lean,.482,1.073,.131,.119),
                  (neck,.489,1.157,.129,.103),(neck,.492,1.218,.082,.077)],steps=4)
    m.oval('peach',(hip+.063*lean,.572,.985),(.118,.062,.179))
    for s in (-1,1):
        m.tube('fur',[(hip+s*.11,.488,.841,.069),(hip+s*.136,.716,.817,.072),
                      (hip+s*.089,.716,.656,.042)])
        m.oval('peach',(hip+s*.102,.761,.641),(.05,.084,.026))
        # One arm braces on the log. The other holds the grab rail.
        hand = Vector((.592 if s==1 else .098,.729 if s==1 else .88,.895))
        root = Vector((neck+s*.132,.492,1.118))
        elbow = Vector((hip+s*.203+.044*lean,.532,.968-.027*lean*s))
        m.oval('fur',root,(.061,.061,.061))
        m.tube('fur',[(*root,.053),(*elbow,.049),(*hand,.035)],n=16)
        m.oval('peach',hand,(.045,.054,.036))
        for i in range(4):
            m.oval('peach',hand+Vector(((i-1.5)*.02,.03,-.011)),(.011,.03,.019),n=8)
    m.tube('wood',[(.069,.841,.651),(.101,.881,.899),(.488,.887,.903),(.508,.862,.677)],.029)
    # A string of irregular teeth follows the shoulders.
    collar = [(neck+.147*sin(a),.489-.119*cos(a),1.166-.025*cos(a))
              for a in steps(0,tau,36)]
    m.tube('dark',collar,.017,steps=1)
    for i in range(15):
        a = i*tau/15
        c = Vector((neck+.153*sin(a),.489-.131*cos(a),1.163-.019*cos(a)))
        m.oval('jade' if i in (4,11) else 'bone',c,(.023,.024,.026+.006*cos(i*2)))
        if i%3 == 0:
            m.tube('bone',[(*c,.021),(*(c+Vector((0,-.006,-.061))),.003)])

    start = len(m.vertices)
    head = Vector((neck+.029*lean,.49,1.292-.022*lean**2))
    x,y,z = head
    m.oval('fur',head,(.146,.131,.151))
    for i in range(11):
        f = (i-5)/5
        m.tube('fluff' if i%3 == 0 else 'fur',
               [(x+.088*f,y-.075,z+.078,.022),
                (x+.11*f,y-.105+.039*f*f,z+.042,.026),
                (x+.123*f,y-.116+.043*f*f,z-.037+.012*cos(i*3),.005)])
    m.oval('peach',(x,y+.124,z-.055),(.105,.066,.062))
    m.oval('dark',(x,y+.189,z-.035),(.022,.009,.012))
    m.tube('dark',[(x-.061,y+.17,z-.064),(x,y+.188,z-.082),
                   (x+.061,y+.17,z-.064)],.005)
    for side in (-1,1):
        ex = x+side*.146
        m.oval('fur',(ex,y,z-.014),(.071,.045,.082))
        m.oval('peach',(ex+side*.008,y-.019,z-.016),(.052,.04,.061))
        m.oval('apricot',(ex+side*.014,y-.047,z-.023),(.031,.015,.038))
        m.oval('peach',(x+side*.058,y+.094,z+.017),(.065,.046,.077))
        m.oval('eye',(x+side*.053,y+.137,z+.019),(.026,.017,.032))
        m.oval('bone',(x+side*.046,y+.151,z+.029),(.008,.005,.009))
    for i in range(7):
        f = (i-3)/3
        m.tube('fluff' if i%3 else 'fur',
               [(x+f*.079,y+.038,z+.097,.028),(x+f*.073,y-.013,z+.133-.031*f*f,.028),
                (x+f*.071-.046*lean,y-.081,z+.174-.043*f*f,.003)])
    _transform(m,start,head,Matrix.Rotation(-.41*lean-.13,3,'Z') @ Matrix.Rotation(.145*lean,3,'Y'))

    # Let the curl trail outside the canopy pole. Its base stays attached
    # and the free tip counter-swings as the passenger moves across the seat.
    cx,cz = .8-.078*lean,1.13-.085*lean
    tail = [(hip,.365,.87,.045),(.386,.236,.904,.038),(.537,.176,.93,.036),
            (cx-.03,.107,cz-.174,.034)]
    for a in steps(-pi/2,1.08*pi,12):
        t = (a+pi/2)/(1.58*pi)
        r = .157-.091*t
        tail.append((cx+cos(a)*r,.06-.085*t,cz+sin(a)*r,.034-.011*t))
    m.tube('fur',tail,n=14,steps=4)
    m.oval('fluff',tail[-1][:3],(.031,.03,.033))


def build(name, lean=0):
    if name != 'stone-hero' or not -1 <= lean <= 1:
        raise ValueError('Expected stone-hero and lean in [-1, 1]')
    m = _Mesh()
    for front in (False,True):
        for side in (-1,1):
            _roller(m,side,front,lean)
        y,r = (1.2,.266) if front else (0,.294)
        _disc(m,'grain',(0,y,r),.067,1.65 if front else 1.32)
    first = len(m.vertices)
    _carriage(m,lean)
    _driver(m,lean)
    _monkey(m,lean)
    _transform(m,first,(0,.61,.56),Matrix.Rotation(radians(4.3*lean),3,'Y'))
    _transform(m,0,(0,0,0),Matrix.Rotation(radians(-6*lean),3,'Z'))
    data = bpy.data.meshes.new(name)
    data.from_pydata(m.vertices,[],m.faces)
    for tag in m.slots:
        data.materials.append(_paint(tag))
    data.polygons.foreach_set('material_index',m.indices)
    data.polygons.foreach_set('use_smooth',[True]*len(m.faces))
    data.update()
    obj = bpy.data.objects.new(name,data)
    bpy.context.collection.objects.link(obj)
    return obj
