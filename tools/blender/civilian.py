"""Coach, camper, pickup and city traffic. Rear axle at the origin, +Y ahead."""
from math import cos, pi, sin, sqrt, tau
import bpy

from formula import decal
from livery import BILLION, sticker
from sports import Car, block, disc, lathe, loft, material, panel, rail, sample, steps

SIDES = (-1,1)
BACK = (0,-1,0)
UP = (0,0,1)


def badge(text,x,y,z,w,h,paint):
    decal(text,(x,y,z),(1,0,0),UP,w,h,paint,.013)


def rounded_pane(name, surface, glass, gasket, corner=.115):
    """Dished glass and a moulded seal, with corners cut in parameter space."""
    for edge,mat in ((1,gasket),(.937,glass)):
        rows = []
        for a in steps(-pi/2,pi/2,28):
            v = sin(a)
            d = max(0,abs(v)+corner-1)
            w = edge*(1-corner+sqrt(max(0,corner**2-d*d)))
            rows.append([surface(u*w,v*edge,.002 if edge==1 else .009)
                         for u in steps(-1,1,26)])
        loft(name,rows,mat,True,False,False)


def glass_finish():
    # The curved panes pick up the long studio reflections at grazing angles.
    mat = material('Smoked laminated glass','0d2235',.49,.116,.43)
    shader = mat.node_tree.nodes.get('Principled BSDF').inputs
    shader['Transmission Weight'].default_value = .13
    shader['IOR'].default_value = 1.51
    shader['Coat Roughness'].default_value = .104
    return mat


class Traffic(Car):
    def __init__(self, kind, rgb, radius, wb, rear, width):
        super().__init__('bentley')
        self.kind = kind
        self.r, self.wb, self.rear, self.width = radius, wb, rear, width
        self.paint = material('Two-pack enamel',rgb,.24,.214,.51)
        self.glass = glass_finish()
        self.seal = material('Window seals','0d121a',.09,.46)
        self.lens = material('Deep garnet lens','780816',.34,.18,.51)
        self.alloy = material('Satin extrusions','bbc0c9',.72,.31)
        self.paper = material('Reflective plate','f8fee9',.13,.37,.11,.17)
        self.navy = material('Midnight enamel','142543',.39,.226,.37)
        self.blue = material('Blue glass','0875f2',.19,.17,.24,1.32)

    def body(self):
        # The donor's chrome line crosses the taller truck's wheel arches.
        # Our markings follow each vehicle's own door and belt height.
        original = set(bpy.context.collection.objects)
        super().body()
        for obj in set(bpy.context.collection.objects)-original:
            if obj.name.startswith('Shoulder line'):
                bpy.data.objects.remove(obj,do_unlink=True)

    def registration(self, number, y, z, x=0):
        block('Plate frame',(x,y,z),(.549,.022,.142),self.black,.009)
        block('Enamel',(x,y-.012,z),(.516,.009,.112),self.paper,.004)
        block('Blue band',(x-.236,y-.018,z),(.04,.005,.11),self.navy,.002)
        badge(number,x+.012,y-.02,z,.392,.078,self.seal)
        for side in SIDES:
            disc('Plate stud',(x+.013+side*.213,y-.022,z),BACK,.005,.005,self.steel,12)
        for dx in (-.14,.14):
            block('Plate lamp',(x+dx,y-.008,z+.076),(.068,.036,.009),self.white,.003)

    def rear_glass(self, y, z, w, h, rake, wiper=True, divisions=0):
        def surface(u,v,lift=.012):
            return (w*u*(1-.029*v), y+.028*u*u+.011*v*v+rake*v-lift, z+h*v-.018*u*u)
        rounded_pane('Curved backlight',surface,self.glass,self.seal,.162)
        for i in range(divisions):
            u = (i+1)*2/(divisions+1)-1
            rail('Division bar',[surface(u,v,.016) for v in steps(-1,1,16)],.013,self.seal)
        if not divisions:
            trace = material('Demister traces','5f503e',.43,.38)
            for v in steps(-.64,.64,8):
                rail('Heated glass',[surface(u,v,.01) for u in steps(-.866,.866,25)],.0013,trace)
        if wiper:
            disc('Washer pivot',surface(.047,-.975,.026),BACK,.031,.032,self.seal)
            rail('Wiper arm',[surface(.047,-.98,.037),surface(-.025,-.783,.041),
                 surface(-.438,-.684,.034)],.012,self.seal)
            rail('Wiper blade',[surface(t,-.726-.094*t,.022)
                                for t in steps(-.84,-.078,18)],.011,self.seal)

    def rim_set(self, width, offset, spokes, flaps=False):
        r = self.r
        rim = r*(.541 if flaps else .628)
        for y in (0,self.wb):
            disc('Axle',(0,y,r),(1,0,0),.056,2*offset,self.black)
            for side in SIDES:
                axis = (side,0,0)
                face = side*(offset+width/2)
                c = (side*offset,y,r)
                profile = [(-1,.49),(-1,.791),(-.985,.883),(-.888,.968),(-.716,.995),
                           (-.58,1),(.58,1),(.721,.995),(.9,.963),(.988,.892),
                           (1.02,.794),(1,.514)]
                lathe('Radial tyre',c,axis,[(q*width/2,t*r) for q,t in profile],self.rubber,64)
                for k in (-.257,-.086,.086,.257):
                    lathe('Rain groove',c,axis,[(width*k-.006,r),(width*k+.006,r)],self.black,64)
                lathe('Machined lip',(face,y,r),axis,[(-width+.02,rim),(.004,rim),(.013,rim*.948),
                      (.009,rim*.874),(-.032,rim*.854)],self.metal,56)
                disc('Brake drum',(face-side*.074,y,r),axis,rim*.92,.075,self.carbon,48)
                disc('Hub',(face,y,r),axis,rim*.352,.053,self.alloy,36)
                disc('Centre cap',(face+side*.032,y,r),axis,rim*.191,.026,self.steel)
                for j in range(spokes):
                    a = tau*j/spokes
                    rib = block('Cast spoke',(0,0,rim*.583),(.025,.044,rim*.636),self.alloy,.009)
                    rib.rotation_euler.x = a
                    rib.location = (face-side*.008,y,r)
                    disc('Lug bolt',(face+side*.032,y+.056*sin(a),r+.056*cos(a)),axis,.008,.012,self.black,6)
                if flaps:
                    block('Rubber mud flap',(side*offset,y-r-.055,.272),(width+.043,.032,.289),
                          self.rubber,.011)
                    for dx in (-.073,.073):
                        disc('Flap bolt',(side*offset+dx,y-r-.076,.372),BACK,.009,.008,self.steel,8)

    def skirt(self, y, z, width, mat):
        # Sweep a multi-lipped bumper around both rear corners.
        rows = []
        for angle in steps(-pi/2,pi/2,64):
            u = sin(angle)
            x = width*u
            b = y + .032*u*u+.165*u**12
            rows.append([(x,b+q,z+h) for q,h in ((.09,-.064),(0,-.07),(-.03,-.048),
                        (-.042,.019),(-.027,.053),(.003,.072),(.122,.079))])
        loft('Formed bumper',rows,mat)

    def mirror(self, side, y, z, off, height):
        x = side*(self.width+off)
        rail('Mirror arm',[(side*(self.width-.189),y,z+.117),
                           (x,y+.059,z+.153),(x,y+.012,z)],.022,self.carbon)
        block('Wing mirror',(x,y,z),(.149,.114,height),self.carbon,.046)
        block('Mirror glass',(x,y-.058,z),(.119,.013,height-.047),self.steel,.006)


class Coach(Traffic):
    def __init__(self, alpine):
        self.alpine = alpine
        if alpine:
            super().__init__('coach','1264c6',.428,3.64,-1.229,1.132)
            self.front,self.base,self.top = 5.047,1.452,2.842
            self.accent = material('Porcelain','e6eff6',.25,.225,.49)
        else:
            super().__init__('camper','ec9c1a',.337,2.642,-.994,.918)
            self.front,self.base,self.top = 3.566,1.17,1.986
            self.accent = material('Buttermilk','fff2cf',.14,.27,.45)

    def shell(self):
        w,b,t = self.width,self.base,self.top
        back,nose,r = self.rear,self.front,self.r
        gap = r+.057
        stations = set(steps(back,nose,98))
        for end,d in ((back,1),(nose,-1)):
            stations.update(end+d*q for q in (.013,.033,.068,.11,.18,.28))
        for axle in (0,self.wb):
            stations.update(axle+gap*sin(a) for a in steps(-pi/2,pi/2,44))
            stations.update((axle-gap-.021,axle+gap+.021))
        rows = []
        for y in sorted(stations):
            a = min(abs(y),abs(y-self.wb))
            low = r+sqrt(max(0,gap**2-a*a)) if a<=gap+.00001 else .267
            d = min(y-back,nose-y)
            bend = .163*(1-min(1,d/.285))**3
            x = w-bend
            roof = t-bend*.85
            half = [(.424*x,roof-.009),(.733*x,roof-.027),(.871*x,roof-.058),
                    (.913*x,roof-.103),(.935*x,roof-.17),(.962*x,b+.182),
                    (.973*x,b+.091),(.986*x,b+.047),(.995*x,b-.067),
                    (x,b-.145),(.994*x,low+.111),(.975*x,low+.02),
                    (.945*x,low),(.638*x,low)]
            line = [(0,roof)]+half+[(0,.295)]+[(-u,h) for u,h in reversed(half)]
            rows.append([(u,y,h) for u,h in line])
        skin = loft('Rolled coachwork',rows,self.paint)
        skin.data.materials.append(self.accent)
        for face in skin.data.polygons:
            if face.center.z >= (t-.148 if self.alpine else b+.043):
                face.material_index = 1
        for f in skin.data.polygons[-2:]:
            f.use_smooth = False
        block('Belly pan',(0,self.wb/2,.299),(1.469,self.wb+1.389,.114),self.black,.038)
        self.rim_set(.254 if self.alpine else .214,w-.164,9 if self.alpine else 6,self.alpine)
        for s in SIDES:
            for axle in (0,self.wb):
                rail('Rolled arch',[(s*w*.977,axle+gap*sin(a),r+gap*cos(a))
                     for a in steps(-pi/2,pi/2,40)],.021,self.carbon if self.alpine else self.paint)
            rail('Drip rail',[(s*w*.93,y,t-.142) for y in (back+.167,nose-.196)],.018,self.metal)
            rail('Beltline',[(s*w*.994,y,b-.06) for y in (back+.141,nose-.158)],.029,self.accent)
            rail('Rubbing strip',[(s*w*.99,y,b-.123) for y in (back+.135,nose-.161)],.014,self.carbon)
            self.mirror(s,nose-.507,b+.384,.133,.422 if self.alpine else .211)
        self.skirt(back-.047,.387,w,self.paint if self.alpine else self.metal)
        self.skirt(nose+.017,.362,w*.949,self.carbon)
        if not self.alpine:
            block('Enamel hatch lip',(0,back-.005,1.511),(1.625,.051,.675),self.accent,.024)
        self.rear_glass(back-.076,(t+b)/2-.02,w*.84,(t-b)/2-.172,.016)
        self.registration('AL 600 WM' if self.alpine else 'GO 600 BC',back-.058,.541)

    def windows(self):
        w,b,t = self.width,self.base,self.top
        if self.alpine:
            columns = (-.94,.271,1.393,2.485,3.577,4.736)
        else:
            columns = (-.741,.277,1.319,2.473,3.273)
        for s in SIDES:
            for i,(a,e) in enumerate(zip(columns,columns[1:])):
                def point(u,v,d):
                    width = w*(.965-v*.018)+.022*(1-u*u)+d
                    return (s*width,(a+e)/2+s*u*(e-a-.024)/2,
                            b+.109+(t-b-.298)*(.5+.5*v))
                rounded_pane('Side glazing',point,self.glass,self.seal,.082 if self.alpine else .167)
                if self.alpine:
                    rail('Opening light rail',[point(u,.568,.014) for u in steps(-1,1,18)],.013,self.black)
                else:
                    rail('Sliding pane track',[point(.126,v,.015) for v in steps(-1,1,9)],.011,self.alloy)
                if i and e<self.wb+.38:
                    rail('Door seam',[(s*w*.994,e,h) for h in (.339,b-.116)],.004,self.seal)
                if i in (1,len(columns)-2):
                    block('Recessed handle',(s*w,e-.255,b-.236),(.042,.201,.033),self.metal,.012)
        def screen(u,v,d):
            return (-w*.862*u,self.front-.056*u*u+.099*(1-v*v)+d,
                    b+.414+(t-b-.392)*.5*v)
        rounded_pane('Windscreen',screen,self.glass,self.seal)
        for s in SIDES:
            disc('Headlamp surround',(s*w*.652,self.front+.014,b-.318),(0,1,0),.144,.068,self.metal)
            disc('Headlamp',(s*w*.652,self.front+.057,b-.318),(0,1,0),.12,.033,self.white)

    def alpine_tail(self):
        y,w = self.rear,self.width
        # Route display and a separate overrun stop lamp under the roof lip.
        block('Destination housing',(0,y-.075,2.456),(1.401,.062,.264),self.black,.029)
        badge('600   PRAGUE',0,y-.11,2.457,1.208,.138,self.amber)
        sticker(BILLION,(.576,y-.089,1.898),.406,up=(0,.034,1))
        block('Stop strip',(0,y-.046,2.642),(.656,.051,.029),self.stop,.01)
        for x in (-.936,-.776,-.613,.613,.776,.936):
            block('Clearance marker',(x,y+.028,2.662),(.087,.077,.034),self.red,.016)
        # Rear radiator access hatch and the louvred engine compartment.
        block('Boot shut line',(0,y-.012,.931),(1.68,.063,.914),self.seal,.028)
        block('Engine hatch',(0,y-.023,.931),(1.649,.063,.886),self.paint,.029)
        block('Cooling aperture',(0,y-.061,.973),(1.354,.032,.377),self.black,.014)
        for i in range(8):
            block('Airfoil vent',(0,y-.077,.81+i*.046),(1.326,.035,.016),self.steel,.007)
        for x in (-.497,0,.497):
            block('Vent brace',(x,y-.084,.972),(.019,.022,.391),self.black,.007)
        badge('M O N T A N A',0,y-.061,1.285,.746,.057,self.metal)
        for s in SIDES:
            x = s*.944
            block('Lamp surrounds',(x,y-.002,1.02),(.195,.14,1.121),self.black,.068)
            block('Rear lens cluster',(x,y-.076,1.022),(.153,.055,1.036),self.lens,.025)
            for i in range(3):
                z = .71+i*.344
                disc('Reflector',(x,y-.109,z),BACK,.071,.021,self.metal)
                disc('LED lens',(x,y-.122,z),BACK,.059,.025,(self.white,self.red,self.amber)[i])
                for j in range(8):
                    a = tau*j/8
                    disc('Perimeter light',(x+.044*cos(a),y-.137,z+.044*sin(a)),
                         BACK,.007,.005,self.stop if i==1 else self.white,10)
            rail('Vertical light guide',[(x+s*.085,y-.106,z) for z in (.681,1.491)],.012,self.stop)
            block('Reflector',(s*.676,y-.09,.551),(.197,.047,.034),self.red,.012)
            for i in range(3):
                q = .918+i*.906
                block('Locker recess',(s*w*.997,q,.737),(.019,.871,.603),self.seal,.009)
                block('Locker door',(s*w,q,.737),(.025,.85,.583),self.paint,.011)
                block('Locker latch',(s*w*1.014,q,.937),(.019,.171,.032),self.carbon,.009)
            for q in (-.774,.668,2.985,4.442):
                block('Marker lamp',(s*w,q,.576),(.047,.117,.041),self.amber,.019)
        block('Roof chiller',(0,1.911,2.9),(1.517,2.211,.221),self.accent,.107)
        for x in (-.36,.36):
            disc('Fan guard',(x,1.283,3.014),UP,.284,.014,self.carbon)
            for i in range(5):
                rail('Fan grille',[(x+(.095+i*.037)*sin(t),1.283+(.095+i*.037)*cos(t),3.026)
                     for t in steps(0,tau,36)],.007,self.alloy)
        for i in range(5):
            block('Air conditioning slots',(0,.826,2.849+.023*i),(1.167,.042,.012),self.carbon,.005)
        self.pipes(.792,.231,.054)

    def camper_tail(self):
        y = self.rear
        block('Two-tone belt',(0,y-.006,1.174),(1.632,.061,.089),self.accent,.022)
        rail('Belt trim',[(-.798,y-.036,1.132),(.798,y-.036,1.132)],.012,self.metal)
        block('Boot shut line',(0,y-.006,.812),(1.213,.043,.617),self.seal,.019)
        block('Rear hatch',(0,y-.016,.81),(1.185,.043,.598),self.paint,.02)
        block('Lift handle',(0,y-.061,1.001),(.241,.081,.044),self.metal,.02)
        for s in SIDES:
            for i in range(5):
                block('Vent slot',(s*.32,y-.044,.711+i*.042),(.451,.026,.016),self.seal,.007)
            x = s*.715
            block('Chromed bezel',(x,y-.02,.862),(.195,.099,.396),self.metal,.045)
            block('Gasket',(x,y-.072,.862),(.166,.029,.367),self.seal,.014)
            for z,h,mat in ((.738,.071,self.white),(.863,.154,self.red),(.992,.081,self.amber)):
                block('Ribbed lens',(x,y-.094,z),(.147,.046,h),mat,.022)
                for i in range(-3,4):
                    block('Optics',(x+i*.017,y-.119,z),(.004,.006,h*.81),mat,.002)
            block('Bumper overrider',(s*.583,y-.089,.398),(.091,.124,.203),self.rubber,.038)
            block('Latch pin',(s*.583,y-.153,.401),(.049,.019,.086),self.steel,.009)
            for q in (-.545,.194,1.061,1.854):
                rail('Rack foot',[(s*.791,q,1.836),(s*.774,q,2.039),(s*.641,q,2.078)],.018,self.alloy)
            rail('Basket side',[(s*.681,-.579,2.051),(s*.681,-.579,2.216),
                                (s*.681,1.892,2.216),(s*.681,1.892,2.051)],.018,self.metal)
        for y0 in steps(-.569,1.91,11):
            block('Teak slat',(0,y0,2.058),(1.417,.128,.036),self.gold,.011)
        for x,y0,w,d,h,rgb in ((-.286,-.214,.737,.653,.317,'934729'),
                               (.392,-.174,.559,.759,.388,'29867e'),
                               (-.181,.606,.923,.816,.27,'315d77')):
            case = material('Leather suitcase',rgb,.04,.504)
            block('Suitcase',(x,y0,2.077+h/2),(w,d,h),case,.051)
            block('Lid welt',(x,y0,2.077+h*.607),(w+.009,d+.009,.017),self.rubber,.007)
            for s in SIDES:
                u = x+s*w*.315
                block('Leather strap',(u,y0,2.077+h/2),(.033,d+.027,h+.027),self.seal,.016)
                block('Buckle',(u,y0-d/2-.021,2.077+h*.606),(.049,.026,.054),self.gold,.009)
            rail('Case handle',[(x-.076,y0-d/2,2.211),(x-.066,y0-d/2-.046,2.25),
                                (x+.066,y0-d/2-.046,2.25),(x+.076,y0-d/2,2.211)],.014,self.carbon)
        disc('Canvas roll',(0,1.391,2.243),(1,0,0),.166,1.115,self.accent)
        for x in (-.391,.391):
            disc('Roll strap',(x,1.391,2.243),(1,0,0),.17,.037,self.seal)
        self.pipes(.642,.227,.042)

    def build(self):
        self.shell()
        self.windows()
        if self.alpine:
            self.alpine_tail()
        else:
            self.camper_tail()


class Saloon(Traffic):
    def __init__(self, patrol):
        self.patrol = patrol
        if patrol:
            super().__init__('patrol','e9f1ff',.352,2.816,-1.077,.962)
            self.hull = [(-1.077,.776,.926),(-1.018,.866,.977),(-.863,.928,1.005),
                         (0,.962,1.017),(1.404,.931,.935),(2.816,.95,.896),
                         (3.435,.923,.849),(3.758,.756,.701)]
            self.cab = [(-.671,.811,.959),(-.465,.828,1.088),(-.018,.796,1.362),
                        (.311,.779,1.465),(.921,.764,1.502),(1.642,.773,1.471),
                        (1.937,.801,1.386),(2.748,.835,.872)]
            self.roof = self.navy
            self.trim = self.carbon
        else:
            super().__init__('city cab','ffbd08',.33,2.671,-.967,.912)
            self.hull = [(-.967,.733,.868),(-.896,.824,.907),(-.755,.887,.953),
                         (0,.912,.972),(1.203,.888,.945),(2.671,.908,.898),
                         (3.292,.869,.817),(3.535,.711,.68)]
            self.cab = [(-.548,.787,.926),(-.368,.792,1.106),(-.121,.757,1.401),
                        (.083,.742,1.519),(.836,.754,1.56),(1.64,.739,1.529),
                        (1.915,.759,1.392),(2.604,.791,.861)]
            self.roof = self.paint
            self.trim = self.metal
        self.sill = .193

    def glass_trim(self):
        # Place the filaments and wiper against the same twelfth-power
        # section used by Car.cabin, keeping them glued to the curved screen.
        def glass(y,u):
            w,h = sample(self.cab,y)
            base = min(sample(self.hull,y)[1]-.038,h-.022)
            return (w*u,y-.008,h+.007-(h-base)*(.061*u*u+.939*u**12))
        a,b = self.cab[0][0]+.166,self.cab[3][0]-.161
        demister = material('Rear demister','605149',.48,.45)
        for y in steps(a,b,9):
            rail('Demister',[glass(y,u) for u in steps(-.765,.765,28)],.0017,demister)
        rail('Rear wiper',[glass(a-.049,.036),glass(a+.023,-.06),glass(a+.067,-.374)],.013,self.black)
        rail('Wiper blade',[glass(a+.073,t) for t in steps(-.762,-.054,22)],.009,self.seal)
        for s in SIDES:
            for y in (.315,1.452):
                w,h = sample(self.hull,y)
                block('Door pull',(s*w,y,h-.122),(.048,.159,.032),self.metal,.014)
            for y, start in ((-.039,.749),(1.011,.244),(2.214,.362)):
                w,h = sample(self.hull,y)
                rail('Door shut line',[(s*w*.983,y-.043,start),(s*w*1.002,y,h-.182),
                                       (s*w*.949,y,h-.042)],.005,self.black)

    def roof_furniture(self):
        if self.patrol:
            for s in SIDES:
                block('Lightbar foot',(s*.46,1.072,1.486),(.133,.262,.102),self.carbon,.021)
                rail('Aerial',[(s*.447,.308,1.445),(s*.469,.123,1.83)],.006,self.seal)
                disc('Aerial foot',(s*.447,.308,1.445),UP,.042,.043,self.black)
            block('Roof light chassis',(0,1.072,1.556),(1.328,.307,.054),self.seal,.022)
            block('Extrusion',(0,1.072,1.604),(1.306,.288,.061),self.alloy,.02)
            for i in range(12):
                x=(i-5.5)*.107
                lens = self.white if i in (5,6) else self.blue if i>5 else self.red
                block('Lightbar lens',(x,1.073,1.609),(.104,.321,.083),lens,.023)
                for dx in (-.024,.024):
                    disc('Optical element',(x+dx,.909,1.609),BACK,.016,.008,self.white,12)
            block('Lightbar cap',(0,1.072,1.656),(1.309,.301,.02),self.carbon,.009)
        else:
            block('Taxi sign gasket',(0,1.083,1.562),(.731,.307,.045),self.black,.016)
            panel('Illuminated roof sign',[(-.343,1.581),(-.28,1.749),(-.236,1.771),
                  (.236,1.771),(.28,1.749),(.343,1.581)],1.086,.246,self.white,.022)
            badge('TAXI',0,.958,1.671,.423,.128,self.black)

    def doors(self):
        for s in SIDES:
            def outer(y,z):
                w,h = sample(self.hull,y)
                return (s*(w+.003),y,z)
            if self.patrol:
                # A secondary blue waistline runs through the shield.
                for z,thick in ((.582,.051),(.706,.012)):
                    rail('Fleet stripe',[outer(y,z) for y in steps(.365,2.43,24)],thick,self.navy)
                disc('Door shield',(s*.964,1.568,.59),(s,0,0),.157,.018,self.gold,6)
                disc('Shield enamel',(s*.977,1.568,.59),(s,0,0),.129,.018,self.navy,6)
            else:
                for j in range(22):
                    y = .255+.095*j
                    z = .653+.044*(-1)**j
                    w = sample(self.hull,y)[0]
                    block('Checker stripe',(s*w,y,z),(.018,.096,.09),self.black,.003)
                for z in (.56,.749):
                    rail('Checker edge',[outer(y,z) for y in steps(.201,2.308,24)],.007,self.seal)

    def boot(self):
        y = self.rear
        panel('Boot reveal',[(-.751,.846),(-.597,.866),(.597,.866),(.751,.846),
              (.595,.59),(-.595,.59)],y,.039,self.black,.011)
        block('Trunk pressing',(0,y-.018,.713),(1.23,.076,.288),self.paint,.037)
        block('Plate recess',(0,y-.057,.703),(.65,.031,.168),self.carbon,.014)
        self.registration('JED F3D' if self.patrol else 'TX 600 WT',y-.075,.699)
        self.skirt(y-.04,.447,self.width*.924,self.paint)
        self.skirt(y-.014,.312,self.width*.905,self.carbon)
        self.pipes(.60,.251,.053,self.patrol)
        if self.patrol:
            block('Full-width tail garnish',(0,y-.031,.863),(1.619,.072,.202),self.navy,.031)
            badge('P O L I C E',0,y-.072,.869,.567,.084,self.paper)
            block('Trunk lip',(0,y+.005,.97),(1.61,.154,.052),self.navy,.021)
        else:
            block('Chrome handle',(0,y-.04,.859),(1.363,.069,.059),self.metal,.024)
            block('Boot latch',(0,y-.067,.855),(.19,.051,.056),self.carbon,.021)
            badge('CITY CAB',0,y-.095,.856,.142,.034,self.paper)
        for s in SIDES:
            # Wrap the upper blade outwards around the rear shoulder.
            x = .576 if self.patrol else .561
            z = .824 if self.patrol else .778
            block('Lamp gasket',(s*x,y-.038,z),(.473,.109,.196),self.black,.046)
            block('Smoked red lens',(s*x,y-.088,z),(.443,.067,.161),self.lens,.029)
            if self.patrol:
                for d in (-1,1):
                    rail('LED signature',[(u*s,y-.126,h) for u,h in
                         ((.362,z+.054*d),(.743,z+.054*d),(.774,z+.028*d),(.777,z))],.014,self.red)
                block('Reversing strip',(s*.454,y-.126,z),(.173,.012,.027),self.white,.006)
                for i in range(6):
                    block('Turn signal',(s*(.58+.03*i),y-.128,z),(.022,.019,.02),self.amber,.007)
            else:
                for t in (-1,1):
                    c = (s*(x+.106*t),y-.129,z)
                    lathe('Round stop lens',c,BACK,[(-.012,.078),(.011,.077),(.016,.046),
                          (.009,.04)],self.red,44)
                    disc('Inset reflector',c,BACK,.04,.014,self.white if t<0 else self.amber)
            block('Bumper reflector',(s*.681,y-.083,.459),(.17,.033,.037),self.lens,.014)
        block('Bumper moulding',(0,y-.083,.527),(1.648,.029,.034),self.trim,.012)

    def build(self):
        self.body()
        self.cabin()
        self.rim_set(.234,self.width-.144,10 if self.patrol else 7)
        self.glass_trim()
        self.roof_furniture()
        self.doors()
        self.boot()


class Pickup(Traffic):
    def __init__(self):
        super().__init__('pickup','c47c38',.411,2.932,-1.064,.997)
        self.sill = .334
        self.hull = [(-1.064,.867,.916),(-.991,.949,.969),(-.804,.985,.977),
                     (0,.997,.982),(1.176,.953,.978),(2.936,.989,1.132),
                     (3.687,.953,1.035),(3.894,.815,.935)]
        self.trim = self.carbon
        self.brown = material('Umber coach line','6f2917',.17,.347)
        self.sand = material('Sandstone','edc475',.16,.287,.22)

    def bed(self):
        y = self.rear
        block('Sprayed liner',(0,.014,1.006),(1.729,2.001,.097),self.rubber,.043)
        for x in steps(-.739,.739,13):
            block('Floor rib',(x,.02,1.068),(.062,1.981,.043),self.carbon,.019)
        for s in SIDES:
            rows = []
            for q in steps(y,1.073,41):
                w,h = sample(self.hull,q)
                x = s*(w-.029)
                rows.append([(x+s*u,q,z) for u,z in ((-.133,.866),(-.115,1.356),(-.073,1.397),
                             (.024,1.397),(.031,1.284),(.032,1.134),(.029,.892))])
            loft('Load bed wall',rows,self.paint)
            rail('Load rail',[(s*(sample(self.hull,q)[0]-.053),q,1.407)
                               for q in steps(-1.025,1.071,43)],.022,self.seal)
            for z,thickness,mat in ((1.162,.029,self.brown),(1.203,.014,self.sand)):
                rail('Side stripe',[(s*sample(self.hull,q)[0],q,z)
                                     for q in steps(-1.01,1.044,27)],thickness,mat)
            for q in (-.797,.767):
                rail('Tie-down ring',[(s*.902,q-.048,1.389),(s*.902,q-.017,1.449),
                                      (s*.902,q+.027,1.449),(s*.902,q+.053,1.389)],.009,self.alloy)
            for axle in (0,self.wb):
                r = self.r+.046
                path = [(s*(sample(self.hull,axle+r*sin(a))[0]-.019),axle+r*sin(a),self.r+r*cos(a))
                        for a in steps(-pi/2,pi/2,32)]
                rail('Fender flare',path,.049,self.carbon)
            rail('Running board',[(s*.907,.664,.356),(s*.999,.771,.349),
                                  (s*.999,2.078,.349),(s*.891,2.186,.356)],.058,self.alloy)
            block('Step pad',(s,1.558,.391),(.117,.743,.044),self.rubber,.019)
        # Raised centre pressing and debossed band beneath the tailgate pull.
        block('Tailgate gasket',(0,y+.033,1.109),(1.666,.136,.592),self.seal,.025)
        block('Folded steel tailgate',(0,y+.012,1.108),(1.631,.127,.548),self.paint,.029)
        block('Stamped recess',(0,y-.055,1.073),(1.389,.029,.272),self.brown,.014)
        block('Infill',(0,y-.069,1.071),(1.357,.024,.243),self.paint,.012)
        badge('M E S A',0,y-.087,1.071,.777,.121,self.sand)
        block('Tailgate handle',(0,y-.072,1.286),(.288,.067,.068),self.carbon,.021)
        for s in SIDES:
            x = s*.879
            block('Hinge',(s*.578,y-.088,.867),(.162,.067,.041),self.steel,.015)
            block('Lamp gasket',(x,y-.013,1.09),(.164,.176,.55),self.black,.042)
            block('Lamp housing',(x,y-.103,1.09),(.147,.048,.523),self.lens,.022)
            for i,mat in enumerate((self.red,self.white,self.red,self.amber)):
                z = .926+.112*i
                block('Ribbed lens',(x,y-.125,z),(.124,.039,.096),mat,.016)
                for d in (-1,1):
                    block('Crystal prism',(x,y-.146,z+.02*d),(.112,.006,.011),mat,.003)
        self.skirt(y-.045,.586,.985,self.metal)
        self.skirt(y-.019,.439,.939,self.carbon)
        self.registration('BC 600 MX',y-.074,.617)
        rail('Towbar',[(0,y+.174,.381),(0,y-.176,.359),(0,y-.207,.427)],.04,self.steel)
        disc('Towing ball',(0,y-.211,.445),UP,.048,.062,self.alloy)
        self.pipes(.632,.358,.062)

    def truck_cab(self):
        # Radiused rear corners and broad C posts support a sliding backlight.
        stations = [(1.036,.718,1.759),(1.054,.815,1.839),(1.139,.872,1.9),
                    (1.221,.911,1.933),(1.826,.922,1.957),(2.169,.911,1.926),
                    (2.349,.908,1.819),(2.896,.888,1.111)]
        rows = []
        for y in steps(1.036,2.896,56):
            w,h = sample(stations,y)
            outline = [(.537*w,h-.011),(.771*w,h-.044),(.849*w,h-.078),
                       (.909*w,h-.151),(.978*w,1.319),(w,1.196),(w,.893),(.641*w,.893)]
            outline = [(0,h)]+outline+[(0,.853)]+[(-x,z) for x,z in reversed(outline)]
            rows.append([(x,y,z) for x,z in outline])
        frame = loft('Crew cab',rows,self.paint)
        frame.data.polygons[-2].use_smooth = frame.data.polygons[-1].use_smooth = False
        self.rear_glass(.961,1.581,.71,.221,.011,False,2)
        block('High stop lamp',(0,1.065,1.855),(.397,.072,.053),self.red,.018)
        for s in SIDES:
            for a,b in ((1.215,1.618),(1.649,2.536)):
                def surface(u,v,d):
                    y = (a+b)/2+s*u*(b-a)/2
                    w,h = sample(stations,y)
                    return (s*(w*(.965-.036*v)+d+.016),y,1.276+(.5+.5*v)*(h-1.42))
                rounded_pane('Side glazing',surface,self.glass,self.seal)
            self.mirror(s,2.459,1.428,.132,.231)
            block('Door handle',(s*.944,1.852,1.139),(.058,.197,.044),self.metal,.02)
            rail('Box gap',[(s*.953,1.083,.482),(s*.959,1.083,1.306)],.007,self.seal)
        rail('Roll hoop',[(-.759,.87,1.364),(-.734,.828,1.842),(-.656,.828,1.949),
                          (.656,.828,1.949),(.734,.828,1.842),(.759,.87,1.364)],.037,self.alloy)
        for s in SIDES:
            rail('Diagonal brace',[(s*.731,.836,1.803),(s*.856,-.017,1.389)],.031,self.steel)
            for u in (.173,.38):
                disc('Trail lamp casing',(s*u,.838,2.038),BACK,.082,.127,self.black,36)
                disc('Reflector',(s*u,.773,2.038),BACK,.063,.012,self.steel,36)

    def build(self):
        self.body()
        self.rim_set(.293,.856,8,True)
        self.bed()
        self.truck_cab()


def build(name):
    if name in ('car-taxi','car-police'):
        Saloon(name == 'car-police').build()
    elif name in ('car-bus','car-camper'):
        Coach(name == 'car-bus').build()
    elif name == 'car-pickup':
        Pickup().build()
    else:
        raise ValueError(name)
