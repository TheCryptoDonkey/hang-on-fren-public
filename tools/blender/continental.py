"""Bentley Continental GT, rear-priority model for the Riviera.

Metres and +Y forward, with the origin between the rear contact patches.
The labelled plate, metallic lettering and wing feathers are actual geometry.
"""
from math import cos, pi, sin, sqrt, tau

from formula import decal, hull
from sports import TouringCar, block, colour, disc, loft, material, mesh, rail, sample, steps


# Longitudinal sections: station, half width, centre and haunch height.
SECTIONS = [
    (-1.064,.933,.888,.855),(-.865,.953,.911,.895),
    (-.531,.971,.938,.957),(-.131,.983,.941,.996),
    (.282,.972,.956,.981),(.81,.938,.913,.932),(1.346,.922,.87,.901),
    (2.03,.937,.857,.895),(2.851,.968,.83,.935),
    (3.239,.956,.814,.905),(3.641,.907,.764,.818),(3.786,.763,.718,.729),
]
# The curved back panel meets a subtle kick-up at the centre of the boot lid.
BACK = [
    (.16,.782),(.182,.857),(.221,.891),(.318,.908),(.429,.928),
    (.502,.933),(.557,.932),(.611,.923),(.671,.91),(.733,.89),
    (.791,.854),(.832,.797),(.851,.735),(.866,.656),(.88,.572),(.888,.443),
]
PROFILE = [
    (.16,.136),(.233,.07),(.328,.039),(.422,.01),(.519,0),(.557,.006),
    (.584,.031),(.674,.043),(.752,.045),(.823,.032),(.862,.021),(.888,.045),
]
# Fastback glass and roof: half width and crown.
ROOF = [
    (-.728,.638,.89),(-.482,.687,.996),(-.081,.737,1.183),
    (.331,.774,1.333),(.659,.784,1.391),(1.109,.788,1.399),
    (1.403,.782,1.371),(1.717,.79,1.268),(2.402,.823,.849),
]
REAR = (0,-1,0)


def skin(label,rows,mat):
    loft(label,rows,mat,smooth=True,closed=False,caps=False)


def ease(value):
    x = min(1,max(0,value))
    return x*x*(3-2*x)


class Continental(TouringCar):
    def __init__(self):
        # Reuse the machined split-spoke wheels, panel strips and curved
        # bezels. The pressings and cabin are unique to this two-door coupé.
        super().__init__('bentley')
        self.hull = [(y,w,h) for y,w,h,_ in SECTIONS]
        self.r,self.wb = .367,2.851
        self.rear = SECTIONS[0][0]
        self.paint = material('British racing green','004225',.38,.198,.87)
        self.bright = material('Platinum trim','E4E8EB',.79,.18,.38,.083)
        self.dark = material('Piano black','070B0E',.12,.243,.46)
        self.cream = material('Champagne nappa','EDC995',.018,.54,0,.14)
        self.stitch = material('Quilt stitch','A57548',.01,.52)
        self.gem = material('Ruby crystal','AE061F',.37,.167,.78,.29)
        self.glow = material('Scarlet guide','FF1022',.11,.19,.27,1.84)
        self.gold = material('Reflective yellow','FFCD18',.02,.36,.12,.29)
        self.letter = material('Bright lettering','F5F5F5',.58,.194,.13,.43)
        self.titanium = material('Exhaust polished lip','ABB6BB',.74,.183,.35)
        self.red = material('Ceramic brake calliper','21252A',.43,.235)
        self.glass.node_tree.nodes.get('Mix Shader').inputs[0].default_value = .642
        # Smoked side and rear panes. Keep the windscreen clear and the
        # curved sky reflection visible over the dimmed champagne leather.
        self.privacy = self.glass.copy()
        self.privacy.name = 'Continental / graphite privacy glass'
        nodes, wire = self.privacy.node_tree.nodes, self.privacy.node_tree.links.new
        nodes.get('Mix Shader').inputs[0].default_value = .064
        nodes.get('Transparent BSDF').inputs['Color'].default_value = (.36,.47,.51,1)
        pane = nodes.get('Principled BSDF').inputs
        pane['Base Color'].default_value = colour('070f16')
        pane['Specular IOR Level'].default_value = .084
        pane['Roughness'].default_value = .21
        pane['Coat Weight'].default_value = .012
        # Attenuate the broad softbox at grazing angles. Without the film
        # the upper half of the rear screen blows out in the chase camera.
        graphite = nodes.new('ShaderNodeBsdfDiffuse')
        graphite.inputs['Color'].default_value = colour('07111a')
        film = nodes.new('ShaderNodeMixShader')
        film.inputs[0].default_value = .14
        wire(graphite.outputs[0],film.inputs[1])
        wire(nodes.get('Mix Shader').outputs[0],film.inputs[2])
        wire(film.outputs[0],nodes.get('Material Output').inputs[0])
        self.heater = material('Embedded demister','293239',.19,.44)

    def tail(self,x,z,offset=0):
        # Raised shoulders, scalloped boot and a broad horizontal ledge above
        # the tapered registration surround. Keep the recess in the actual mesh.
        u = abs(x)/.933
        lower = .32+.56*(z-.314)
        pocket = ease((lower-abs(x))/.057)*ease((z-.307)/.028)*ease((.533-z)/.033)
        curve = .091*u*u+.119*u**12
        return x,self.rear+sample(PROFILE,z)[0]+curve+.027*pocket-offset,z

    def body(self):
        gap = self.r+.026
        stations = set(steps(self.rear,3.786,130)+[q[0] for q in SECTIONS])
        for y in (0,self.wb):
            stations.update(y+gap*sin(a) for a in steps(-pi/2,pi/2,48))
            stations.update((y-gap-.012,y+gap+.012))
        rows = []
        for y in sorted(stations):
            w,h,top = sample(SECTIONS,y)
            d = min(abs(y),abs(y-self.wb))
            low = self.r+sqrt(max(0,gap*gap-d*d)) if d<=gap+.00001 else .139
            height = top-low
            side = [(0,h),(.381*w,h-.002),(.553*w,h-.012),(.667*w,h-.019),
                    (.724*w,top-.027),(.789*w,top-.006),(.836*w,top),
                    (.872*w,top-.005),(.914*w,top-.021),(.951*w,top-.064*height),
                    (.981*w,top-.126*height),(.994*w,top-.209*height),
                    (w,top-.306*height),(.995*w,top-.431*height),
                    (.981*w,low+.341*height),(.965*w,low+.203*height),
                    (.962*w,low+.106*height),(.966*w,low+.021),(.951*w,low),
                    (.596*w,low),(.553*w,.139),(0,.139)]
            end = [(0,.888),(.302,.888)]+[(x,z) for z,x in reversed(BACK)]
            end += [(.613,.16),(.514,.16),(.372,.16),(0,.16)]
            f = ease((-.417-y)/.647)
            row = []
            for (x,z),(u,v) in zip(side,end):
                row.append((x+(u-x)*f,y+f*(self.tail(u,v)[1]-self.rear),z+(v-z)*f))
            rows.append(row+[(-x,q,z) for x,q,z in reversed(row[1:-1])])
        loft('Superformed aluminium shell',rows,self.paint,caps=False)
        mesh('Front panel',rows[-1],[tuple(range(len(rows[-1])))],self.paint)
        levels = sorted(set(steps(.16,.888,80)+[z for z,_ in BACK]))
        skin('Pressed boot and rear bumper',[[self.tail(x,z) for x in steps(-w,w,120)]
             for z in levels for w, in [sample(BACK,z)]],self.paint)
        block('Underbody',(0,1.178,.163),(1.338,3.722,.096),self.liner,.037)
        for s in (-1,1):
            for a in (0,self.wb):
                rail('Arch return',[(s*.957*sample(SECTIONS,y)[0],y,self.r+gap*cos(t)+.006)
                     for t in steps(-pi/2,pi/2,45) for y in [a+gap*sin(t)]],.009,self.paint)
            rail('Polished sill',[(s*.969*sample(SECTIONS,y)[0],y,.197)
                 for y in steps(.44,2.392,36)],.012,self.bright)
            for y in (.658,2.261):
                w,_,h = sample(SECTIONS,y)
                rail('Door reveal',[(s*w*u,y+.016*t,.139+(h-.139)*t) for u,t in
                     ((.965,.076),(.967,.207),(.983,.349),(.997,.565),(1.002,.694),
                      (.995,.79),(.983,.875),(.953,.936))],.003,self.gap)
            block('Bright door handle',(s*.938,.826,.756),(.025,.174,.029),self.bright,.012)
            self.side_detail(s)

    def side_detail(self,s):
        # The signature fender blade points back towards the sill.
        x = .941*s
        rail('Wing recess',[(x,2.384,.744),(x,2.372,.689),(x,2.315,.655),
             (x,2.131,.651)],.016,self.dark)
        rail('Wing spear',[(x+.014*s,2.381,.751),(x+.014*s,2.367,.687),
             (x+.014*s,2.31,.658),(x+.014*s,2.131,.655)],.006,self.bright)
        x = s*.868
        if s==1:
            rail('Filler cap',[(x+.056*cos(t),-.316+.083*sin(t),.929-.042*cos(t))
                 for t in steps(0,tau,48)[:-1]],.0027,self.gap,True)

    def cabin(self):
        def point(y,u,d=0):
            w,h = sample(ROOF,y)
            base = sample(SECTIONS,y)[1]-.045
            k = abs(u)
            return w*u,y,h-(h-base)*(.153*k*k+.847*k**7)+d
        def cover(label,a,b,lo,hi,d,mat):
            skin(label,[[point(y,u,d) for u in steps(lo,hi,54)] for y in steps(a,b,61)],mat)
        cover('Privacy rear screen',-.728,1.498,-.828,.828,0,self.privacy)
        cover('Laminated windscreen',1.498,2.402,-.828,.828,0,self.glass)
        for s in (-1,1):
            cover('Smoked door and quarter glass',-.728,2.402,.828*s,s,0,self.privacy)
        cover('Crowned roof',.397,1.498,-.825,.825,.009,self.paint)
        cover('Boot return',-.728,-.478,-.878,.878,.011,self.paint)
        for y in (-.48,.396,1.498):
            rail('Window gasket',[point(y,u,.011) for u in steps(-.812,.812,64)],.009,self.gap)
        block('Parcel shelf',(0,-.028,.961),(1.158,.916,.04),self.dark,.02)
        block('Centre mirror',(0,1.574,1.256),(.234,.054,.063),self.dark,.027)
        rail('Mirror stem',[(0,1.553,1.325),(0,1.54,1.26)],.014,self.dark)
        for s in (-1,1):
            buttress = []
            for t in steps(0,1,56):
                y = -.635+1.05*t
                edge = .806-.077*t-.082*t**11
                buttress.append([point(y,u*s,.012) for u in steps(edge,1.003,26)])
            skin('Swept C pillar',buttress,self.paint)
            rail('Rear glass seal',[p[0] for p in buttress],.008,self.gap)
            rail('Side window chrome',[point(y,s*.828,.011) for y in steps(.401,1.496,33)],.013,self.bright)
            rail('A pillar',[point(y,s*.828,.005) for y in steps(1.486,2.382,34)],.029,self.paint)
            rail('Door glass seal',[point(1.01-.117*t,s*(.825+.17*t),.009)
                 for t in steps(0,1,20)],.012,self.dark)
            rail('Chrome waist',[(s*sample(ROOF,y)[0],y,sample(SECTIONS,y)[1]+.01)
                 for y in steps(.121,2.361,46)],.011,self.bright)
            rail('Mirror arm',[(s*.804,1.98,.904),(s*.896,1.905,.981)],.026,self.dark)
            hull('Mirror cap',[(1.824,s*.975,.99,.095,.048),
                 (1.856,s*.975,.99,.1185,.061),(1.918,s*.968,.992,.107,.053),
                 (1.976,s*.951,1.001,.023,.013)],self.paint,.78,18)
            block('Silvered mirror',(s*.976,1.821,.99),(.187,.01,.078),self.steel,.005)
            # Contrast piping and diamond stitching sit under tinted glass.
            for y,z in ((.243,1.033),(1.084,1.131)):
                x = s*.346
                block('Champagne backrest',(x,y,z-.218),(.473,.178,.317),self.cream,.083)
                block('Hide headrest',(x,y-.036,z),(.263,.163,.157),self.cream,.071)
                for a in (-1,1):
                    for i in range(-2,3):
                        rail('Diamond quilt',[(x+.035*i-.02,y-.118,z-.036*a),
                             (x+.035*i+.02,y-.118,z+.036*a)],.0014,self.stitch)
        for y in steps(-.365,.27,9):
            rail('Heated screen',[point(y,u,.003) for u in steps(-.734,.734,32)],.00052,self.heater)
        rail('High stop strip',[point(.366,u,.007) for u in steps(-.347,.347,28)],.006,self.ruby)

    def jewels(self,s):
        x,z = .689*s,.725
        tilt = .047*s
        for label,w,h,d,mat in [('Lamp gasket',.39,.149,.009,self.dark),
                ('Polished oval surround',.378,.14,.014,self.bright),
                ('Ruby lens',.359,.121,.022,self.gem),('Light guide',.324,.098,.026,self.glow),
                ('Reflector',.285,.073,.032,self.lens),('Focal lens',.211,.048,.036,self.ruby)]:
            self.bezel(label,x,z,w,h,mat,d,1,tilt)
        # Individual cut facets break the reflected strip into a jewel ring.
        for i in range(42):
            a = tau*i/42
            def facet(t,r,d):
                u,v = .156*r*cos(t),.046*r*sin(t)
                return self.tail(x+u,z+v+tilt*u,d)
            pts = [facet(a,.81,.031),facet(a-.071,1,.032),facet(a,1.128,.03),
                   facet(a+.071,1,.032),facet(a,1,.036)]
            mesh('Prismatic cut',pts,[(k,(k+1)%4,4) for k in range(4)],
                 self.signal if i%2 else self.red)

    def badge(self):
        for s in (-1,1):
            for i in range(8):
                arc = [(s*x,z) for x,z in ((.022,.742-i*.0044),(.063-i*.003,.75-i*.0055),
                       (.12-i*.0098,.758-i*.0056))]
                self.strip('Wing vanes',arc,.0028,self.letter,.018)
            for i in range(3):
                self.strip('Lower feather',[(.014*s,.705),((.022-i*.005)*s,.688)],
                           .0025,self.bright,.014)
        for label,r,d,mat in [('Medallion rim',.036,.022,self.bright),
                              ('Black enamel',.029,.027,self.dark)]:
            disc(label,self.tail(0,.73,d),REAR,r,.011,mat,64)
        decal('B',self.tail(0,.73,.035),(1,0,0),(0,0,1),.026,.038,self.letter)
        for i,ch in enumerate('BENTLEY'):
            decal(ch,self.tail((i-3)*.056,.643,.014),(1,0,0),(0,0,1),
                  .034,.038,self.letter,.016)

    def apron(self):
        self.bezel('Lower mesh surround',0,.209,1.736,.135,self.dark,.016,.58)
        for i in range(-21,22):
            x = i*.023
            for s in (-1,1):
                self.strip('Diamond grille',[(x-.024*s,.182),(x+.024*s,.245)],
                           .0018,self.steel,.029)
        for s in (-1,1):
            x = .684*s
            for label,w,h,d,mat in [('Oval exhaust inlet',.413,.164,.014,self.dark),
                   ('Chrome outlet',.33,.129,.023,self.titanium),
                   ('Welded lip',.303,.111,.03,self.bright),
                   ('Carbon liner',.286,.096,.036,self.liner)]:
                self.bezel(label,x,.217,w,h,mat,d,1,.082*s)
            self.strip('Lower brightwork',[(s*x,.324+.01*x*x) for x in steps(.37,.894,41)],
                       .009,self.bright,.01)
            self.bezel('Lower reflector',s*.848,.395,.098,.018,self.ruby,.015,.48,s*.127)
            for u in (.473,.802):
                self.bezel('Parking sensor',s*u,.419,.022,.022,self.gap,.003,1)
            self.strip('Deck seam',[(s*x,z) for x,z in
                 ((.686,.847),(.64,.772),(.561,.661),(.527,.602),(.503,.588),(0,.586))],
                 .0037,self.gap)
            self.strip('Boot crease',[(s*x,.558+.014*x*x) for x in steps(0,.818,29)],
                       .005,self.paint,.003)
            self.strip('Plate recess rim',[(s*x,z) for x,z in
                 ((0,.521),(.364,.522),(.406,.516),(.412,.499),(.351,.356),
                  (.323,.326),(.301,.317),(0,.317))],.008,self.bright,.011)
        block('UK plate recess',(0,-1.032,.418),(.57,.016,.151),self.dark,.008)
        block('Reflective plate',(0,-1.043,.418),(.56,.007,.141),self.gold,.003)
        self.bentley_registration(-1.048,.418,self.liner)
        for s in (-1,1):
            disc('Plate stud',(s*.253,-1.05,.418),REAR,.005,.003,self.steel,16)


def build(name):
    if name != 'car-continental':
        raise ValueError(name)
    car = Continental()
    car.body()
    car.cabin()
    car.wheels()
    for s in (-1,1):
        car.jewels(s)
    car.badge()
    car.apron()
