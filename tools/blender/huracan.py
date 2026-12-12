"""A rear-priority, unbadged EVO coupe. All geometry in metres, +Y forward."""
from math import cos, pi, sin, sqrt
from livery import BILLION, sticker
from formula import decal
from sports import Car, material, mesh, block, loft, lathe, rail, disc, sample, steps, panel


def fascia(x, y, z):
    # Pull the wraparound lamp corners and flank vents forward at the haunch.
    return x, y + .178 * abs(x)**3, z


def casting(label, path, y, depth, mat, bevel=.005, side=1):
    outline = [fascia(side*x, y, z) for x,z in path]
    if side == -1:
        outline.reverse()
    return loft(label, [outline, [(x,t+depth,z) for x,t,z in outline]], mat, False, edge=bevel)


def trim(label, path, y, radius, mat, side=1):
    rail(label, [fascia(side*x,y,z) for x,z in path],radius,mat)


def honeycomb(y, z, rows, width, slope, mat):
    # One mesh for an entire recessed grille, with physically open cells.
    verts, faces = [], []
    for row in range(rows):
        height = z + row*.0255
        for col in range(-27,28):
            x = (col+(row%2)*.5)*.02945
            if abs(x) > width-slope*row:
                continue
            start = len(verts)
            for radius in (.017,.0139):
                for k in range(6):
                    a = pi/6 + k*pi/3
                    verts.append(fascia(x+radius*cos(a), y, height+radius*sin(a)))
            for k in range(6):
                i = start+k
                j = start+(k+1)%6
                faces.append((i,j,j+6,i+6))
    mesh('Perforated alloy grille', verts, faces, mat)


class Coupe(Car):
    def __init__(self):
        super().__init__('lambo')
        self.r, self.wb, self.sill = .347, 2.62, .124
        self.paint = material('Sunburst pearl', 'FFCA03',.29,.218,.46)
        self.edge = material('Saffron clearcoat', 'FFCE19',.32,.19,.58)
        self.tint = material('Graphite privacy glass','142630',.025,.315)
        self.glass = material('Rear screen','215063',.106,.283)
        for mat in (self.tint,self.glass):
            mat.node_tree.nodes.get('Principled BSDF').inputs['Roughness'].default_value=.40
            mat.node_tree.nodes.get('Principled BSDF').inputs['Specular IOR Level'].default_value=.066
        self.grille = material('Blackened alloy','43454C',.65,.33)
        self.ink = material('Air duct liner','090B0E',.0,.92)
        self.ruby = material('Garnet lenses','630416',.38,.19,.69)
        self.drl = material('Scarlet light guide','FF0312',.0,.18,.45,1.78)
        self.hull = [
            (-.69,.919,.782),(-.5,.937,.81),(-.09,.966,.846),(.21,.961,.853),
            (.54,.916,.831),(1.03,.878,.791),(1.7,.874,.75),(2.14,.902,.706),
            (2.6,.929,.662),(2.93,.916,.59),(3.24,.882,.51),(3.565,.729,.339),
        ]

    def shell(self):
        gap = self.r+.027
        ys = steps(-.69,3.565,86)
        for y in (0,self.wb):
            ys += [y+gap*sin(a) for a in steps(-pi/2,pi/2,36)] + [y-gap-.021,y+gap+.021]
        sections=[]
        for y in sorted(set(round(a,6) for a in ys)):
            w,h = sample(self.hull,y)
            d = min(abs(y), abs(y-self.wb))
            low = self.r+sqrt(max(0,gap**2-d**2)) if d<=gap+.000001 else self.sill
            crown = max(low+.094,h+.026*max(0,1-(d/.6)**2))
            lip = low + .65*(crown-low)
            half = [(.39*w,h),(.585*w,h+.002),(.726*w,crown-.009),
                    (.794*w,crown),(.843*w,crown-.007),(.918*w,crown-.034),
                    (.963*w,crown-.058),(.989*w,lip+.015),(w,lip),
                    (.997*w,lip-.018),(.968*w,low+.019),(.955*w,low),(.586*w,low)]
            row = [(0,h)]+half+[(0,.139)]+[(-x,z) for x,z in reversed(half)]
            sections.append([(x,y,z) for x,z in row])
        hull=loft('One-piece rear quarters and door skins',sections,self.paint)
        hull.data.polygons[-1].use_smooth=hull.data.polygons[-2].use_smooth=False
        block('Lower enclosure',(0,1.31,.181),(1.16,3.85,.117),self.ink,.032)
        for s in (-1,1):
            for axle in (0,self.wb):
                arch=[]
                for a in steps(-pi/2,pi/2,36):
                    y=axle+gap*sin(a)
                    arch.append((s*sample(self.hull,y)[0]*.969,y,self.r+gap*cos(a)))
                rail('Rolled arch',arch,.013,self.paint)
            rail('Lower sill',[(s*sample(self.hull,y)[0]*.977,y,.147)
                 for y in steps(.405,2.21,25)],.04,self.carbon)
            outline=[(.359,.623),(.887,.69),(.685,.461),(.406,.267)]
            mouth=[(s*sample(self.hull,y)[0]*1.007,y,z) for y,z in outline]
            mesh('Side duct',mouth,[(0,1,2,3)],self.ink)
            rail('Intake edge',mouth[:3],.016,self.edge)
            rail('Door shut line',[(s*sample(self.hull,y)[0]*.992,y,z)
                 for y,z in [(.61,.769),(.831,.629),(.649,.231),(1.97,.204),(2.044,.663)]],.006,self.grille)
            block('Flush handle',(s*.886,1.091,.681),(.031,.182,.028),self.carbon,.012)
            block('Headlamp',(s*.613,3.521,.298),(.235,.094,.056),self.glass,.024)

    def canopy(self):
        # The rear windscreen and its broad flying buttresses taper into the
        # engine deck. Side glass rises to a much narrower roof than the sill.
        q=[(-.636,.794,.755),(-.31,.907,.763),(.12,1.043,.761),(.41,1.126,.738),
           (.712,1.158,.719),(1.033,1.16,.729),(1.361,1.105,.731),(1.913,.858,.748),
           (2.263,.681,.748)]
        def pt(u,y,delta=0):
            h,w=sample(q,y)
            base=sample(self.hull,y)[1]-.033
            t=abs(u)
            z=h-.025*t*t-(h-base-.025)*max(0,(t-.608)/.392)**1.36
            return u*w,y,z+delta
        ys=steps(q[0][0],q[-1][0],64)
        loft('Panoramic glazing',[[pt(u,y) for u in steps(-1,1,54)] for y in ys],self.tint,True,False,False)
        loft('Roof skin',[[pt(u,y,.009) for u in steps(-.674,.674,22)]
             for y in steps(.315,1.275,24)],self.paint,True,False,False)
        for s in (-1,1):
            ribs=[]
            for y in steps(-.638,.724,29):
                t=(y+.638)/1.362
                inner=.575+.074*t
                outer=.995-.331*t**3
                ribs.append([pt(s*(inner+(outer-inner)*u),y,.009+.014*sin(u*pi)) for u in steps(0,1,17)])
            loft('Sculpted flying buttress',ribs,self.paint,True,False,False)
            rail('Roof shoulder',[pt(s*.651,y,.011) for y in steps(-.578,1.331,32)],.024,self.paint)
            rail('A pillar',[pt(s*(.66+t*.284),1.26+t*.976,.011) for t in steps(0,1,24)],.029,self.paint)
            rail('Door frame',[pt(s*u,1.033,.005) for u in steps(.642,.999,14)],.016,self.carbon)
            rail('Mirror support',[(s*.664,1.759,.852),(s*.889,1.704,.925)],.021,self.carbon)
            block('Mirror shell',(s*.946,1.729,.941),(.221,.14,.099),self.paint,.04)
            block('Mirror glass',(s*.946,1.665,.937),(.188,.031,.076),self.steel,.015)
            # Individual fluted cooling slots on each side of the glass spine.
            for i in range(7):
                y=-.502+i*.116
                base=.424-.023*i
                line=[pt(s*(base+(.559-base)*t),y-.047*t,.008) for t in steps(0,1,8)]
                rail('Vent shadow',line,.021,self.ink)
                rail('Vent blade',[(x,y-.012,z+.017) for x,y,z in line],.006,self.steel)
            rail('Engine hatch gasket',[pt(s*(.464-.223*t),-.58+.874*t,.008) for t in steps(0,1,20)],.009,self.carbon)
        for y in (-.51,-.265,-.02,.218):
            rail('Cover step',[pt(t,y,.004) for t in steps(-.29,.29,16)],.008,self.carbon)
        # Muted sky reflection at the upper edge of the dark glass.
        loft('Rear screen',[[pt(t*(.24+.055*(.29-y)),y,.009) for t in steps(-1,1,10)]
             for y in steps(.048,.279,10)],self.glass,True,False,False)

    def tail(self):
        # The upper spoiler is suspended above an open, full-width exit.
        casting('Rear structural crossmember',[(-.713,.759),(.713,.759),(.893,.635),(.913,.314),
                (.792,.17),(-.792,.17),(-.913,.314),(-.893,.635)],-.882,.268,self.ink,.014)
        casting('Vent backplane',[(-.76,.712),(.76,.712),(.813,.566),(.744,.305),
                (-.744,.305),(-.813,.566)],-.913,.09,self.ink)
        honeycomb(-.927,.575,4,.717,-.002,self.grille)
        honeycomb(-.938,.329,8,.619,.027,self.grille)
        # Upper bridge, with a thin third brake light below the integral wing.
        casting('Upper bridge',[(-.434,.741),(-.331,.765),(.331,.765),(.434,.741),
                (.473,.674),(-.473,.674)],-.945,.155,self.carbon)
        trim('Centre brake strip',[(-.254,.733),(.254,.733)],-.951,.006,self.ruby)
        # Curved lip on the two diagonal supports. The underside is in shadow.
        blade=[]
        for x in steps(-.769,.769,48):
            u=min(1,max(0,(abs(x)-.325)/.177))
            z=.815-u*u*(3-2*u)*.04
            y=-.955+.18*abs(x)**3
            blade.append([(x,y+.018,z),(x,y+.124,z+.012),(x,y+.297,.804),
                          (x,y+.297,.76),(x,y+.024,z-.023),(x,y,z-.012)])
        loft('Aero bridge',blade,self.paint)
        for s in (-1,1):
            casting('Rear quarter wrap',[(.439,.776),(.747,.782),(.851,.748),(.933,.663),
                (.967,.534),(.948,.292),(.897,.261),(.821,.505),(.681,.522),(.694,.556),
                (.843,.616),(.765,.72),(.448,.718)],-.933,.297,self.paint,.014,s)
            casting('Vent brow',[(.419,.558),(.79,.58),(.889,.605),(.841,.478),(.513,.48)],
                    -.952,.109,self.paint,.009,s)
            casting('Side duct',[(.47,.493),(.813,.492),(.907,.313),(.658,.309)],
                    -.949,.059,self.ink,.007,s)
            trim('Side duct vane',[(.565,.417),(.842,.417)],-.961,.012,self.grille,s)
            trim('Chine',[(.824,.535),(.912,.319),(.955,.293)],-.958,.012,self.edge,s)
            # Smoked, faceted housing, ruby lining and bifurcated light guide.
            casting('Lamp carrier',[(.415,.734),(.751,.735),(.818,.705),(.894,.608),
                (.81,.578),(.71,.652),(.452,.659)],-.959,.095,self.black,.008,s)
            casting('Tinted rear lens',[(.437,.721),(.753,.72),(.804,.694),(.867,.617),
                (.805,.599),(.735,.669),(.461,.675)],-.969,.048,self.ruby,.006,s)
            for j in range(5):
                a=.486+j*.048
                trim('Segmented optic',[(a,.704),(a+.034,.705)],-.976,.009,self.grille,s)
            trim('Swept red guide',[(.454,.688),(.643,.689),(.741,.682),(.776,.719)],-.984,.011,self.drl,s)
            trim('Outer light fork',[(.741,.682),(.791,.613)],-.985,.012,self.drl,s)
            trim('Lower lens seal',[(.437,.649),(.715,.641),(.768,.573)],-.961,.007,self.carbon,s)
            trim('Upper opening seam',[(.477,.789),(.427,.72),(.451,.661)],-.969,.004,self.black,s)
            trim('Exhaust bay return',[(0,.557),(.393,.552),(.691,.309)],-.972,.021,self.carbon,s)
            trim('Edge bevel',[(0,.561),(.391,.557),(.682,.316)],-.986,.005,self.steel,s)
            self.exhaust(s)
        block('Registration surround',(0,-.964,.432),(.568,.056,.143),self.black,.012)
        block('Registration panel',(0,-.996,.432),(.539,.021,.115),self.grille,.01)
        for s in (-1,1):
            disc('Plate pin',(s*.239,-1.009,.435),(0,-1,0),.008,.006,self.metal,12)
        # Give K1TH M00T a distinctive numeral 1 even at road scale.
        for ch,x in zip('K1TH M00T',(-.199,-.151,-.105,-.054,0,.028,.085,.138,.193)):
            if ch == '1':
                panel('Registration numeral 1',[(x+u,.433+v) for u,v in
                      ((-.019,.025),(.001,.038),(.011,.038),(.011,-.038),
                       (-.002,-.038),(-.002,.021),(-.019,.011))],
                      -1.012,.002,self.cream,0)
            elif ch != ' ':
                decal(ch,(x,-1.011,.433),(1,0,0),(0,0,1),.05 if ch=='M' else .043,.076,self.cream,.015)
        sticker(BILLION,(-.317,-.958,.718),.097)
        for side in (-1,1):
            sticker(BILLION,(0,1.153,.492),.221,(0,side,0),
                    contour=lambda x,y,z:(side*(sample(self.hull,y)[0]+.006),y,z))
        self.diffuser()

    def exhaust(self,s):
        centre=(.378*s,-.939,.423)
        axis=(0,-1,0)
        lathe('Double-wall tailpipe',centre,axis,[(-.045,.08),(.052,.08),(.071,.076),
              (.073,.066),(.065,.063),(-.026,.063)],self.steel,48)
        lathe('Polished rolled edge',centre,axis,[(.067,.076),(.073,.075),(.074,.07),
              (.072,.066),(.066,.065)],self.metal,48)
        disc('Hollow centre',centre,axis,.064,.026,self.ink,42)
        for i in range(26):
            a=i*pi/13
            x=.378*s+.064*cos(a)
            z=.423+.064*sin(a)
            rail('Perforated liner',[(x,-.973,z),(x,-1.002,z)],.002,self.black)

    def diffuser(self):
        casting('Valance',[(-.916,.318),(.916,.318),(.859,.173),(.678,.155),(.57,.207),
                (.389,.207),(.323,.157),(-.323,.157),(-.389,.207),(-.57,.207),(-.678,.155),
                (-.859,.173)],-.977,.223,self.carbon,.016)
        block('Underside tunnel',(0,-.837,.173),(1.347,.273,.127),self.rubber,.042)
        for s in (-1,1):
            casting('Diffuser port',[(.349,.258),(.632,.258),(.732,.139),(.311,.123)],
                    -.988,.193,self.black,.018,s)
            casting('Outer exit',[(.708,.256),(.89,.257),(.847,.168),(.745,.165)],
                    -.987,.171,self.ink,.007,s)
            trim('Outer blade',[(.722,.217),(.873,.212)],-.994,.007,self.steel,s)
            trim('Suspended crossbeam',[(0,.302),(.628,.302),(.895,.296)],-.984,.015,self.grille,s)
        for x in (-.69,-.343,0,.343,.69):
            y=-.998+.148*abs(x)**3
            stations=[[(x+u,a,b) for a,b in [(y,.224),(y+.263,.25),(y+.406,.128),(y-.012,.075)]]
                      for u in (-.011,.011)]
            loft('Diffuser fence',stations,self.carbon,False,edge=.006)


def build(name):
    if name != 'car-lambo':
        raise ValueError(name)
    car=Coupe()
    car.shell()
    car.canopy()
    car.tail()
    # The deep-dish wheels sit completely inside the body silhouette, including
    # their raised centre caps. The rear track is wider than the front track.
    car.hull=[(y,w-.045,z) for y,w,z in car.hull]
    car.wheels()
