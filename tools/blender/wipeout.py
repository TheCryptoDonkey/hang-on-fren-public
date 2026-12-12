"""Choreography for the two 1.1 second wipeouts. +Y is down the road.

Use the riding meshes and the same orthographic camera for the whole shot.
Only the bodies move. The fixed world origin is the rear contact on remount.
"""
from math import pi, radians, sin
from mathutils import Matrix, Vector

import scooters
import stone_rider

FRAMES = 32


def turn(degrees, axis):
    return Matrix.Rotation(radians(degrees), 3, axis)


def ramp(t, a, b):
    k = min(1, max(0, (t-a)/(b-a)))
    return k*k*(3-2*k)


def arc(t, a, b):
    # Free flight with constant gravitational acceleration.
    u = (t-a)/(b-a)
    return max(0, 4*u*(1-u))


def chassis(obj, pivot, rotation, slide, lift):
    pivot = Vector(pivot)
    offset = pivot - rotation @ pivot + Vector((slide, 0, 0))
    obj.rotation_mode = 'QUATERNION'
    obj.rotation_quaternion = rotation.to_quaternion()
    # Find the real rolling contact after pitch, yaw and bank. The mirror,
    # handlebar or running board can touch down before either tyre.
    points = [rotation @ v.co + offset for v in obj.data.vertices if v.co.z < 1.3]
    lowest = min(p.z for p in points)
    offset.z += lift - lowest
    obj.location = offset
    tread = [p for p in points if p.z < lowest + .021]
    return (sum(p.x for p in tread)/len(tread), sum(p.y for p in tread)/len(tread), lift)


def cart(t):
    # The outer rollers dig in, carrying the log up on one side. It skitters
    # round to face the camera, lands hard, rocks across and comes to rest.
    sweep = ramp(t, 0, .96)
    lean = .86*sin(t*3.6*pi)*sin(t*pi)
    obj = stone_rider.build('stone-hero', lean)
    angle = -360*sweep - 8*sin(3*pi*t)*sin(pi*t)
    bank = (49*ramp(t,0,.24)*(1-ramp(t,.24,.46))
            - 28*ramp(t,.46,.61)*(1-ramp(t,.61,.77))
            + 9*ramp(t,.77,.84)*(1-ramp(t,.84,.95)))
    pitch = -16*arc(t, 0, .31) + 11*arc(t, .31, .46) - 8*arc(t, .46, .77)
    lift = .21*arc(t,.09,.46) + .087*arc(t,.46,.68) + .025*arc(t,.68,.80)
    rotation = turn(angle,'Z') @ turn(pitch,'X') @ turn(bank,'Y')
    return chassis(obj, (0,.6,.67), rotation, -.34*sin(2*pi*t)*sin(pi*t), lift)


def scooter(t):
    # The rear of the bike kicks up. The bar strikes the tarmac, skips and
    # slides around while DNI tucks into a forward somersault above it.
    flight = arc(t,.055,.89)
    release = ramp(t,.05,.24)*(1-ramp(t,.67,.88))
    slide = .55*release
    pitch = -29*arc(t,0,.29) + 8*arc(t,.29,.49)
    bank = 83*ramp(t,.07,.31) - 12*arc(t,.31,.48) - 83*ramp(t,.6,.9) - 8*arc(t,.9,1)
    spin = -360*ramp(t,.025,.885)
    rotation = turn(spin,'Z') @ turn(pitch,'X') @ turn(bank,'Y')
    bike = scooters._Mesh()
    scooters._scooter(bike, False)
    obj = bike.finish('Mint scooter',0)
    touch = chassis(obj, (0,.595,.52), rotation, slide, .064*arc(t,.31,.48))

    # Swing each arm about its own shoulder. Keep wrists, fingers, sleeves
    # and cuffs together and return the hands to the original bar grips.
    def pose_arm(m, start, shoulder, side):
        reach = release*(1-.81*arc(t,.28,.63))
        r = turn(-side*reach*49,'Z') @ turn(reach*51,'X')
        stone_rider._transform(m, start, shoulder, r)

    m = scooters._Mesh()
    scooters._legs(m, False, 0)
    scooters._torso(m, False, 0, pose_arm)
    scooters._satchel(m, 0)
    scooters._hero_head(m, 0)
    dni = m.finish('hero',0,(0,0,0))
    hair = scooters.locks(-.18+.87*sin(t*2*pi)*release)
    pivot = Vector((0,.416,.966))
    tumble = -360*ramp(t,.04,.89)
    r = turn(62*release,'Z') @ turn(tumble,'X') @ turn(-18*release,'Y')
    centre = pivot + Vector((-.73*flight, .28*release, 1.07*flight + .115*arc(t,0,.16)))
    dni.rotation_mode = 'QUATERNION'
    dni.rotation_quaternion = r.to_quaternion()
    dni.location = centre - r @ pivot
    hair.location = dni.location + r @ Vector(dni['crown'])
    hair.rotation_mode = 'QUATERNION'
    hair.rotation_quaternion = (r @ turn(31*release,'X')).to_quaternion()
    return touch
