"""Open two-seater for the Riviera. Metres, +Y forward, rear contact at Y=0.

Original body sections with the compact ND roadster's proportions. A separate
curved back panel lets the wraparound lamps, recess and seams follow the paint.
"""
from math import cos, pi, sin, sqrt, tau

from formula import decal, hull
from livery import BILLION, sticker
from sports import block, disc, lathe, loft, material, mesh, rail, sample, steps


WB = 2.310
R = .308
REAR = (0,-1,0)
# Station, beam radius, deck, fender and cockpit drop.
BODY = [
    (-.814,.823,.857,.802,0),(-.649,.84,.877,.849,0),
    (-.362,.857,.897,.891,0),(-.075,.8675,.902,.917,0),
    (.066,.866,.886,.913,0),(.125,.864,.868,.9,.312),
    (.475,.838,.84,.853,.475),(1.078,.805,.791,.827,.438),
    (1.355,.808,.782,.821,.349),(1.615,.814,.757,.8,0),
    (1.994,.84,.718,.789,0),(2.326,.858,.667,.792,0),
    (2.706,.827,.593,.711,0),(2.957,.769,.499,.558,0),
    (3.101,.623,.433,.444,0),
]
# Heights and half widths around the silhouette, bottom to top. The back
# surface rolls over the lip, pinches at the lights and swells at the bumper.
END = [
    (.192,.689),(.202,.731),(.251,.769),(.316,.795),(.397,.811),
    (.5,.821),(.572,.823),(.61,.82),(.663,.808),(.727,.755),
    (.789,.686),(.831,.621),(.85,.533),(.857,.41),
]


def ease(t):
    t = min(1,max(0,t))
    return t*t*(3-2*t)


def rear_y(x,z):
    u = abs(x)
    z_curve = sample([(.19,.092),(.26,.05),(.377,.018),(.539,0),(.606,.004),
                      (.664,.023),(.761,.037),(.83,.049),(.857,.073)],z)[0]
    pocket = ease((.43-u)/.116)*ease((z-.262)/.041)*ease((.469-z)/.045)
    return -.814 + .114*x*x + .122*(u/.834)**12 + z_curve + .046*pocket


def rear_point(x,z,offset=.004):
    return x,rear_y(x,z)-offset,z


def apron_z(x):
    return .192+.077*ease((.62-abs(x))/.271)


def surface(label,rows,mat):
    return loft(label,rows,mat,True,False,False)


class Roadster:
    def __init__(self):
        self.paint = material('Sakura pearl','FF429A',.35,.214,.78)
        self.shade = material('Paint return','9D194D',.22,.319,.47)
        self.gap = material('Panel gap','300C23',.04,.57)
        self.black = material('Obsidian','050711',.09,.35)
        self.trim = material('Piano lacquer','141320',.37,.17,.66)
        self.leather = material('Graphite leather','272330',.02,.51)
        self.stitch = material('Raspberry piping','ED4772',.04,.43)
        self.alloy = material('Forged aluminium','818495',.81,.244)
        self.bright = material('Polished stainless','D7DDE2',.88,.176,.22)
        self.bore = material('Carbon deposit','08070B',0,.79)
        self.rubber = material('Road tyre','15161D',.01,.63)
        self.garnet = material('Lamp housing','460A1E',.22,.222,.6)
        self.ruby = material('Ruby optic','C70619',.26,.184,.59,.23)
        self.led = material('LED light guide','FF181F',.06,.186,.43,2.54)
        self.white = material('Reverse optic','D4D5DD',.53,.196,.55)
        self.amber = material('Amber reflector','DB640E',.36,.264,.53)
        self.mirror = material('Mirror silver','687B95',.71,.15,.33)
        self.ink = material('Registration ink','09080A',0,.78)
        self.plate = material('Reflective yellow','FFD331',.035,.41,.16,.18)

    def shell(self):
        arch = R+.027
        ys = set(steps(-.814,3.101,146)+[q[0] for q in BODY])
        for axle in (0,WB):
            ys.update(axle+arch*sin(t) for t in steps(-pi/2,pi/2,46))
            ys.update([axle-arch-.013,axle+arch+.013])
        rows = []
        for y in sorted(ys):
            w,h,top,dip = sample(BODY,y)
            d = min(abs(y),abs(y-WB))
            bottom = R+sqrt(max(0,arch**2-d**2)) if d <= arch+.00001 else .138
            side = top-bottom
            f = ease((-.401-y)/.413)
            contour = [(0,h-dip),(.46*w,h-.004-dip),(.72*w,h-.015-dip),
                       (.781*w,h-.015),(.828*w,top-.004),(.885*w,top),
                       (.927*w,top-.022),(.954*w,top-.048),(.98*w,top-.095*side),
                       (.995*w,top-.166*side),(w,top-.302*side),
                       (.996*w,top-.414*side),(.98*w,top-.552*side),
                       (.967*w,top-.718*side),(.964*w,top-.87*side),
                       (.96*w,bottom+.028),(.944*w,bottom+.008),(.929*w,bottom),
                       (.672*w,bottom),(0,.138)]
            # Morph the constant-size perimeter into the rear moulding.
            end = [(0,.857),(.335,.857)]+[(x,z) for z,x in reversed(END)]
            end += [(.632,.193),(.542,.21),(.37,.267),(0,.269)]
            row = []
            for (x,z),(u,v) in zip(contour,end):
                row.append((x+(u-x)*f, y+(rear_y(u,v)+.814)*f, z+(v-z)*f))
            rows.append(row+[(-x,q,z) for x,q,z in reversed(row[1:-1])])
        loft('Fenders, bonnet and open cockpit',rows,self.paint,caps=False)
        mesh('Nose cap',rows[-1],[tuple(range(len(rows[-1])))],self.paint)
        # Preserve the recess in the pressed rear panel, including a little
        # vertical reveal above the plate and the twin scallops in the apron.
        face = []
        for z in sorted(set(steps(.192,.857,67)+[q[0] for q in END])):
            w = sample(END,z)[0]
            row = []
            for x in steps(-w,w,124):
                zz = z+(apron_z(x)-.192)*max(0,1-(z-.192)/.128)
                row.append((x,rear_y(x,zz),zz))
            face.append(row)
        surface('Sculpted tail',face,self.paint)
        block('Underbody',(0,1.09,.175),(1.127,3.27,.081),self.bore,.027)
        for side in (-1,1):
            for axle in (0,WB):
                rail('Wheel arch return',[(side*(sample(BODY,y)[0]*.951),y,R+arch*cos(a)+.006)
                     for a in steps(-pi/2,pi/2,46) for y in [axle+arch*sin(a)]],.011,self.paint)
            rail('Rocker moulding',[(side*(sample(BODY,y)[0]*.947),y,.174)
                 for y in steps(.372,1.928,26)],.022,self.paint)
            rail('Bonnet crease',[(side*.542,y,sample(BODY,y)[1]-.011)
                 for y in steps(1.622,2.943,25)],.003,self.gap)
            rail('Sidelight',[(side*x,y,z) for x,y,z in
                 ((.736,2.743,.659),(.679,2.866,.584),(.548,2.989,.511))],.026,self.white)
            # Lower edge of the door follows the waist as it tucks inwards.
            rail('Door shutline',[(side*sample(BODY,y)[0]*factor,y,z) for y,z,factor in
                 ((.372,.856,.885),(.399,.815,.949),(.426,.722,.997),(.456,.633,1.001),
                  (.473,.511,.999),(.488,.376,.975),(.561,.243,.964),
                  (1.52,.235,.964),(1.617,.287,.965),(1.655,.501,.991),
                  (1.646,.629,1.002),(1.594,.741,.979),(1.568,.796,.88))],.003,self.gap)
            x = side*.826
            block('Door cup',(x,.602,.697),(.019,.16,.045),self.shade,.009)
            block('Body colour pull',(x+side*.009,.596,.702),(.022,.148,.028),self.paint,.01)

    def wheels(self):
        for y,track in ((0,1.505),(WB,1.495)):
            for s in (-1,1):
                x = s*track*.5
                origin = (x,y,R)
                axis = (s,0,0)
                profile = [(-.102,.207),(-.104,.262),(-.095,.292),(-.079,.306),
                           (-.071,R),(.071,R),(.079,.306),(.095,.292),
                           (.104,.262),(.102,.207)]
                lathe('205 section tyre',origin,axis,profile,self.rubber,80)
                for t in (-.052,-.019,.019,.052):
                    lathe('Rain groove',origin,axis,[(t-.003,.3081),(t+.003,.3081)],self.bore,80)
                lathe('Diamond turned rim',origin,axis,[(-.075,.212),(.088,.217),
                      (.101,.216),(.102,.209),(.095,.199),(.083,.192)],self.bright,64)
                lathe('Inner barrel',origin,axis,[(-.072,.192),(.089,.193)],self.trim,64)
                disc('Brake rotor',(x+s*.056,y,R),axis,.159,.014,self.alloy,64)
                block('Caliper',(x+s*.071,y-.108,R),(.038,.058,.127),self.ruby,.018)
                disc('Wheel hub',(x+s*.089,y,R),axis,.054,.029,self.alloy,40)
                disc('Hub cap',(x+s*.105,y,R),axis,.023,.006,self.trim,38)
                for i in range(8):
                    a = tau*i/8
                    spoke = []
                    for r,q,w in ((.031,.089,.019),(.073,.087,.016),
                                  (.153,.101,.011),(.206,.092,.02)):
                        b = a+.42*r
                        spoke.append([(x+s*(q+h),y+r*sin(b)+t*cos(b),R+r*cos(b)-t*sin(b))
                                     for t,h in ((w,0),(.68*w,.005),(-.68*w,.005),
                                                 (-w,0),(-w,-.019),(w,-.019))])
                    loft('Swept spoke',spoke,self.alloy,False,edge=.0018)
                    if i%2 == 0:
                        disc('Lug nut',(x+s*.107,y+.038*sin(a),R+.038*cos(a)),
                             axis,.007,.006,self.bright,6)

    def lamps(self,s):
        # The outboard lens wraps into a point on the quarter panel.
        def blade(name, outline, mat, offset):
            surface(name, [[rear_point(s*x,z,offset) for z in (low,high)]
                           for x,low,high in outline],mat)
        blade('Teardrop gasket',[(.466,.642,.749),(.549,.65,.747),(.656,.656,.729),
              (.702,.662,.707),(.721,.675,.691)],self.garnet,.009)
        blade('Ruby wing',[(.489,.646,.746),(.549,.654,.745),(.65,.66,.725),
              (.698,.666,.706),(.717,.676,.689)],self.ruby,.012)
        blade('Turn signal pocket',[(.51,.663,.734),(.555,.67,.732),
              (.644,.673,.714),(.689,.679,.698),(.698,.684,.691)],self.black,.016)
        blade('Clear lens',[(.533,.676,.726),(.555,.676,.725),
              (.638,.679,.708),(.686,.684,.691)],self.white,.021)
        for i in range(9):
            x = s*(.554+.012*i)
            rail('Prismatic rib',[rear_point(x,z,.024) for z in (.68,.721-.002*i)],.0017,
                 self.amber if i<3 else self.alloy)
        x,z = .463*s,.691
        pos = rear_point(x,z,.021)
        def optic(name,profile,mat):
            lathe(name,pos,REAR,profile,mat,64)
        optic('Ring bezel',[(-.037,.073),(-.011,.079),(.004,.078),(.011,.073)],self.black)
        optic('Ruby optic',[(.001,.075),(.012,.071),(.018,.063),(.018,.033),(.009,.001)],self.garnet)
        optic('Light guide',[(.016,.065),(.021,.061),(.021,.046),(.016,.043)],self.ruby)
        optic('Central lens',[(.014,.038),(.021,.035),(.027,.013),(.027,.001)],self.ruby)
        for i in range(6):
            arc = steps(i*tau/6+.092,(i+1)*tau/6-.092,9)
            rail('LED sector',[(x+.053*cos(a),pos[1]-.023,z+.053*sin(a))
                 for a in arc],.007,self.led)
        # Angled low reverse lamps set into the bumper.
        for name,mat,depth,r in (('Reverse housing',self.black,.004,1),
                                 ('Chrome reflector',self.alloy,.006,.79),
                                 ('Reverse lens',self.white,.008,.68)):
            surface(name, [[rear_point(s*(.64+.044*u-.018*v),
                .337-.045*u-.018*v,depth)
                for v in steps(-lim,lim,8)] for t in steps(.012,pi-.012,30)
                for u,lim in [(r*cos(t),r*sin(t))]],mat)
        for i in range(-2,3):
            rail('Lens flutes',[rear_point(s*(.64+.009*i+t),.337-.009*i+t,.009)
                 for t in (-.007,.007)],.0015,self.alloy)

    def back(self):
        for s in (-1,1):
            self.lamps(s)
            rail('Boot reveal',[rear_point(s*x,z) for x,z in
                 ((0,.739),(.16,.738),(.322,.735),(.412,.731))],.0035,self.gap)
            rail('Deck shutline',[(s*x,y,z) for x,y,z in
                 ((.493,-.745,.749),(.509,-.718,.816),(.54,-.676,.858),
                  (.57,-.502,.877),(.607,-.344,.891),(.618,-.107,.895))],.003,self.gap)
            rail('Plate recess bevel',[rear_point(s*x,z,.006) for x,z in
                 ((0,.451),(.248,.451),(.301,.44),(.344,.4),(.39,.333))],.005,self.shade)
            for x in (.319,.746):
                disc('Flush parking sensor',rear_point(s*x,.518 if x<.4 else .437,.003),
                     REAR,.011,.004,self.shade,24)
        rail('Lower lip',[rear_point(x,apron_z(x)+.006,.002) for x in steps(-.626,.626,61)],.01,self.trim)
        block('Silencer',(0,-.491,.199),(1.017,.228,.13),self.black,.048)
        for x in (.275,.363):
            origin = (x,-.696,.176)
            lathe('Rolled stainless outlet',origin,REAR,[(-.115,.039),(.037,.041),
                  (.047,.039),(.048,.035),(.039,.034)],self.bright,48)
            lathe('Exhaust bore',origin,REAR,[(.041,.035),(-.044,.034)],self.bore,48)
            disc('Bore end',origin,REAR,.036,.002,self.bore)
        # UK-style retroreflective number plate. Fit the actual glyphs so
        # the space survives reduction to the game atlas.
        block('Registration mount',(0,-.77,.368),(.569,.021,.152),self.black,.01)
        block('Registration plate',(0,-.782,.368),(.558,.007,.139),self.plate,.003)
        for glyph,x in zip('AJ M4N',(-.174,-.099,-.05,.015,.093,.171)):
            if glyph != ' ':
                decal(glyph,(x,-.787,.368),(1,0,0),(0,0,1),
                      .065 if glyph!='J' else .048,.09,self.ink,.016)
        for s in (-1,1):
            disc('Plate screw',(s*.249,-.788,.368),REAR,.006,.002,self.alloy,16)
        disc('Club enamel bezel',(0,-.809,.627),REAR,.092,.021,self.bright,68)
        disc('Club enamel',(0,-.821,.627),REAR,.088,.005,self.black,68)
        sticker(BILLION,(0,-.825,.627),.174)
        rail('Aerial',[(.633,-.43,.855),(.634,-.464,1.186)],.0035,self.black)
        lathe('Aerial socket',(.633,-.43,.862),(0,-.1,1),
              [(-.037,.021),(.021,.019),(.04,.011),(.066,.006)],self.trim)
        block('Third brake light',(0,-.161,.906),(.384,.045,.019),self.garnet,.009)
        block('Centre LED strip',(0,-.182,.906),(.345,.009,.008),self.led,.004)

    def cockpit(self):
        glass = material('Solar glass','5A7993',.08,.15,.09)
        tree = glass.node_tree
        film = tree.nodes.new('ShaderNodeBsdfTransparent')
        film.inputs['Color'].default_value = (.81,.918,.961,1)
        mix = tree.nodes.new('ShaderNodeMixShader')
        mix.inputs[0].default_value = .14
        tree.links.new(film.outputs[0],mix.inputs[1])
        tree.links.new(tree.nodes.get('Principled BSDF').outputs[0],mix.inputs[2])
        tree.links.new(mix.outputs[0],tree.nodes.get('Material Output').inputs[0])
        def screen(t,u):
            return ((.722-.151*t)*u,1.637-.497*t-.124*u*u,.765+.437*t-.018*u*u)
        surface('Raked screen',[[screen(t,u) for u in steps(-1,1,48)]
                for t in steps(0,1,13)],glass)
        rail('Black windscreen header',[screen(1,u) for u in steps(-1,1,48)],.023,self.trim)
        block('Cockpit mirror',(0,1.104,1.084),(.217,.04,.072),self.black,.019)
        rail('Mirror post',[(0,1.142,1.177),(0,1.112,1.11)],.012,self.black)
        block('Dashboard',(0,1.358,.707),(1.302,.315,.164),self.leather,.073)
        block('Transmission tunnel',(0,.89,.531),(.224,.868,.239),self.black,.066)
        block('Folded soft top',(0,.063,.875),(1.258,.219,.08),self.leather,.037)
        rail('Hood edge',[(x,-.026,.902-.018*x*x) for x in steps(-.585,.585,34)],.012,self.trim)
        for s in (-1,1):
            rail('A pillar',[screen(t,s*(1-.051*t**9)) for t in steps(0,1,23)],.043,self.trim)
            rail('Pillar brightwork',[(x,y-.037,z) for x,y,z in
                 [screen(t,s*(1-.051*t**9)) for t in steps(.068,.996,22)]],.009,self.alloy)
            rail('Door seal',[(s*w*.787,y,h-.004) for y in steps(.092,1.542,29)
                 for w,h,_,_ in [sample(BODY,y)]],.019,self.black)
            rail('Mirror stalk',[(s*.707,1.396,.803),(s*.822,1.363,.868)],.022,self.trim)
            block('Mirror housing',(s*.859,1.369,.874),(.196,.16,.111),self.paint,.055)
            block('Mirror gasket',(s*.859,1.302,.874),(.184,.033,.098),self.trim,.016)
            block('Mirror glass',(s*.859,1.284,.875),(.166,.016,.079),self.mirror,.008)
            x = s*.351
            block('Seat squab',(x,.681,.49),(.445,.449,.157),self.leather,.07)
            back = block('Seatback',(0,0,0),(.473,.144,.534),self.leather,.069)
            back.location = (x,.474,.757)
            back.rotation_euler.x = .225
            block('Head restraint',(x,.395,1.02),(.257,.164,.196),self.leather,.076)
            for t in (-1,1):
                rail('Seat piping',[(x+t*.173,.51,.711),(x+t*.149,.447,.922),
                     (x+t*.104,.426,1.055)],.005,self.stitch)
            # Satin hoops around the integrated head restraints.
            path = [(x+u,.203,z) for u,z in
                    ((-.152,.866),(-.112,1.075),(-.092,1.112),(-.066,1.125),
                     (.066,1.125),(.092,1.112),(.112,1.075),(.152,.866))]
            rail('Roll hoop',path,.03,self.black)
            rail('Satin hoop cover',[(a,b-.013,z) for a,b,z in path],.022,self.alloy)
        block('Wind deflector',(0,.176,.956),(.407,.021,.089),self.black,.01)
        for i in range(-15,16):
            rail('Deflector mesh',[(i*.012,.164,.921),(i*.012,.164,.992)],.0015,self.alloy)
        # Instrument binnacle and a stitched brow under the screen.
        block('Mirror silver',(0,1.083,1.084),(.202,.008,.057),self.mirror,.006)
        rail('Dashboard seam',[(x,1.226,.767+.011*cos(x*3)) for x in steps(-.59,.59,58)],
             .0024,self.stitch)
        block('Receiver',(0,1.252,.84),(.232,.047,.135),self.black,.016)
        block('Glass display',(0,1.227,.84),(.21,.004,.112),self.trim,.002)
        decal('600.WTF',(0,1.223,.84),(1,0,0),(0,0,1),.149,.026,self.white)
        for x in (-.538,.535,.116,-.116):
            disc('Vent ring',(x,1.193,.73),REAR,.049,.037,self.alloy)
            disc('Air vent',(x,1.171,.73),REAR,.044,.014,self.black)
            for z in (-.025,-.012,0,.012,.025):
                r = sqrt(.043**2-z*z)
                rail('Vent vane',[(x-r,1.162,.73+z),(x+r,1.162,.73+z)],.0028,self.trim)
        for i in range(3):
            x = .35 + .109*(i-1)
            r = .067 if i==1 else .049
            disc('Gauge barrel',(x,1.202,.799),REAR,r+.008,.082,self.leather,64)
            disc('Gauge alloy',(x,1.155,.799),REAR,r,.016,self.alloy,64)
            disc('Gauge face',(x,1.145,.799),REAR,r-.004,.007,self.black,64)
            for a in steps(-.73,pi+.73,24):
                rail('Tick',[(x+cos(a)*q,1.14,.799+sin(a)*q)
                     for q in (r-.011,r-.007)],.0012,self.white)
            rail('Needle',[(x,1.138,.799),(x+r*.62*cos(i+1),1.138,.799+r*.62*sin(i+1))],.002,self.led)
        disc('Column',(.349,1.141,.748),REAR,.046,.16,self.black)
        for angle in (0,pi,-pi/2):
            rail('Spoke',[(.349+cos(angle)*r,1.069-.034*sin(angle),.748+sin(angle)*r)
                 for r in (.017,.153)],.022,self.trim)
        disc('Steering boss',(.349,1.054,.748),REAR,.069,.063,self.leather)
        disc('Centre trim',(.349,1.022,.748),REAR,.032,.004,self.bright)
        self.driver()

    def driver(self):
        # AJ sits on the right. The light satin, sweep of dark curls and
        # spiral earrings have to read against the headrest from behind.
        jacket = material('Champagne satin','BC9674',.18,.4,.07)
        jacket.node_tree.nodes.get('Principled BSDF').inputs['Sheen Weight'].default_value = .38
        silk = material('Satin piping','EBD0AC',.11,.37)
        gold = material('Rose gold','FFD7AB',.79,.19,.26)
        skin = material('Warm complexion','AD603D',0,.53)
        hair = material('Soft black','120E15',0,.47,.08)
        wave = material('Espresso','201419',0,.44,.12)
        light = material('Sunlit ends','422731',0,.39)
        # Fine, mostly vertical fibres catch the rim light along the waves.
        for shade in (hair, wave, light):
            nodes = shade.node_tree.nodes
            wire = shade.node_tree.links.new
            shader = nodes.get('Principled BSDF')
            shader.inputs['Specular IOR Level'].default_value = .215
            shader.inputs['Roughness'].default_value = .56
            shader.inputs['Coat Weight'].default_value = .018
            coord = nodes.new('ShaderNodeTexCoord')
            scale = nodes.new('ShaderNodeVectorMath')
            scale.operation = 'MULTIPLY'
            scale.inputs[1].default_value = (1,1,.14)
            noise = nodes.new('ShaderNodeTexNoise')
            noise.inputs['Scale'].default_value = 620
            bump = nodes.new('ShaderNodeBump')
            bump.inputs['Strength'].default_value = .32
            bump.inputs['Distance'].default_value = .00065
            wire(coord.outputs['Object'],scale.inputs[0])
            wire(scale.outputs[0],noise.inputs['Vector'])
            wire(noise.outputs['Fac'],bump.inputs['Height'])
            wire(bump.outputs['Normal'],shader.inputs['Normal'])
        x = .349
        hull('Tailored jacket',[(.48,x,.755,.131,.142),(.574,x,.77,.21,.207),
             (.66,x,.761,.182,.183),(.744,x,.764,.119,.127)],jacket,.91)
        hull('Black top',[(.614,x,.812,.122,.138),(.693,x,.811,.101,.131),
             (.753,x,.81,.061,.088)],self.black,.93)
        disc('Neck',(x,.604,.965),(0,0,1),.059,.171,skin)
        hull('Driver',[(.491,x,1.088,.039,.074),(.578,x,1.096,.09,.125),
             (.659,x,1.088,.081,.111),(.709,x,1.074,.042,.078),
             (.718,x,1.086,.008,.031)],skin,1)
        # The hair falls in layers from an off-centre part. A continuous
        # underlayer fills the silhouette between the tapered wavy locks.
        hull('Crown',[(.461,x,1.103,.029,.031),(.508,x,1.122,.101,.103),
             (.588,x,1.136,.116,.107),(.646,x,1.164,.096,.062),
             (.689,x,1.164,.052,.031),(.701,x,1.16,.01,.011)],hair,.99)
        def lock(theta,t):
            side = sin(theta)
            crown = min(1,t/.435)
            drop = max(0,(t-.435)/.565)
            a = crown*pi*.5
            mass = sin(a)
            sway = sin(drop*6.8+theta*2+.6)
            r = mass*(.116+.009*side+.005*cos(13*theta+t*7)+.016*drop)
            px = x + side*r - .041*(1-mass) + drop*(.017*sway+.028*drop)
            py = .58 - cos(theta)*r - .026*drop - .012*mass*sin(theta*4+drop*7)
            pz = 1.135+.112*cos(a) - drop*(.204+.021*sin(3*theta)+.013*cos(11*theta))
            # Tuck the right side behind the ear, then flare the tips.
            py -= .071*ease((theta-.96)/.67)*ease((t-.25)/.3)
            return px,py,pz
        surface('Wavy bob',[[lock(theta,t) for theta in steps(-1.89,1.65,108)]
                for t in steps(.009,1,56)],hair)
        for i,theta in enumerate(steps(-1.88,1.63,54)):
            path = [lock(theta+.063*sin(t*5+i*.86),t) for t in steps(.073,1+.05*sin(2*i),41)]
            curl = rail('Waves',path,.011 if i%3 else .014,wave if i%4==0 else hair)
            for point,t in zip(curl.data.splines[0].points,steps(0,1,41)):
                point.radius = min(1,.26+5*t,.08+7*(1-t))
            if i%2:
                rail('Flyaway',[(u+.009*sin(theta),v-.01*cos(theta),w+.004)
                     for u,v,w in path[3:-2]],.0011,light if i%5==0 else wave)
        rail('Leather steering wheel',[(x+.169*cos(t),1.055-.034*sin(t),.748+.163*sin(t))
             for t in steps(0,tau,55)],.016,self.leather,True)
        for s in (-1,1):
            hull('Shoulder',[(.5,x+s*.161,.893,.03,.022),(.577,x+s*.17,.887,.073,.08),
                 (.646,x+s*.178,.873,.071,.074),(.717,x+s*.181,.827,.042,.056)],jacket,1)
            rail('Sleeve',[(x+s*.171,.605,.88),(x+s*.208,.74,.726),
                 (x+s*.193,.79,.72),(x+s*.163,.963,.798)],.055,jacket)
            rail('Shoulder seam',[(x+s*.211,.542,.911),(x+s*.208,.593,.955),
                 (x+s*.211,.626,.94),(x+s*.221,.667,.903)],.002,silk)
            rail('Collar',[(x+s*.072,.492,.932),(x+s*.089,.523,.968),
                 (x+s*.125,.602,.945),(x+s*.052,.709,.832)],.014,silk)
            disc('Cuff',(x+s*.164,.953,.793),(0,1,.45),.054,.043,silk)
            hull('Wrist and palm',[(.946,x+s*.168,.788,.024,.024),
                (.988,x+s*.17,.805,.027,.026),(1.018,x+s*.173,.813,.035,.039),
                (1.048,x+s*.17,.815,.031,.042),(1.066,x+s*.165,.813,.016,.026)],skin,.98,20)
            for j in range(4):
                dx = .168-.006*j
                z = .79+.017*j
                rail('Curled finger',[(x+s*(dx+.022),1.036,z),
                    (x+s*(dx+.017),1.06,z+.006),(x+s*dx,1.07,z+.007),
                    (x+s*(dx-.019),1.055,z+.005)],.009,skin)
            rail('Thumb',[(x+s*.155,1.005,.82),(x+s*.134,1.023,.82),
                 (x+s*.133,1.039,.834)],.012,skin)
            hull('Ear',[(.592,x+s*.087,1.072,.005,.013),(.604,x+s*.092,1.072,.017,.032),
                 (.622,x+s*.092,1.072,.015,.029),(.63,x+s*.088,1.073,.008,.018)],skin,1,18)
            rail('Sunglass temple',[(x+s*.094,.594,1.09),(x+s*.099,.633,1.106),
                 (x+s*.093,.68,1.101),(x+s*.081,.703,1.097)],.0048,self.trim)
            disc('Temple pin',(x+s*.098,.672,1.101),(s,0,0),.003,.004,gold)
            hull('Smoked lens',[(.679,x+s*.071,1.096,.014,.008),(.7,x+s*.06,1.094,.025,.025),
                 (.717,x+s*.039,1.09,.034,.026),(.728,x+s*.032,1.09,.018,.02)],self.trim,.88,14)
            rail('Gold hook',[(x+s*.102,.608,1.065),(x+s*.112,.61,1.047),
                 (x+s*.117,.615,1.04)],.0026,gold)
            rail('Spiral earring',[(x+s*(.12+.014*f*cos(a)),.611+.017*f*cos(a),
                 1.023+.021*f*sin(a)) for a in steps(.5*pi,4.25*pi,80)
                 for f in [1-.064*(a-.5*pi)]],.0023,gold)
        belt = [(.246,.439,.79),(.229,.533,.944),(.197,.568,.965),
                (.165,.602,.98),(.127,.67,.962),(.094,.707,.919),(-.147,.747,.609)]
        surface('Shoulder belt',[[(x+u+w,v,z+.45*w) for w in (-.018,.018)]
                for u,v,z in belt],self.leather)
        for s in (-1,1):
            rail('Binding',[(x+u+s*.018,v,z+s*.008) for u,v,z in belt],.002,self.black)


def build(name):
    if name != 'car-roadster':
        raise ValueError(name)
    car = Roadster()
    car.shell()
    car.wheels()
    car.cockpit()
    car.back()
