"""Headless Blender source. Run blender -b -t 4 --python-exit-code 1 -P libraries/engine/scenery/sculpt.py.
Meshes have Y up in the game. Write 12 bytes per vertex plus triangle indices.
"""
from pathlib import Path
import struct
from math import sin, cos, pi, copysign
from random import Random
import bpy
import bmesh
from mathutils import Vector, noise

bpy.ops.wm.read_factory_settings(use_empty=True)
rng = Random(1291)
u = rng.uniform
out = Path(__file__).resolve().parents[3] / "apps/games/public/scenery.bin"
data = bytearray()
verts, faces, tones, fringes = [], [], [], []


def point(p, tone=1, fringe=0):
    verts.append((p[0], -p[2], p[1]))
    tones.append(tone)
    fringes.append(fringe)
    return len(verts) - 1


def save(name):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    mesh.calc_loop_triangles()
    data.extend(struct.pack('<12sII', name.encode(), len(verts), len(mesh.loop_triangles)*3))
    for v, tone, fringe in zip(mesh.vertices, tones, fringes):
        x, z, y = v.co
        a, c, b = v.normal
        data.extend(struct.pack('<4h4b', *[round(m*16384) for m in (x,y,-z,tone)],
                                *[round(m*127) for m in (a,b,-c)], fringe))
    for tri in mesh.loop_triangles:
        data.extend(struct.pack('<3H', *tri.vertices))
    data.extend(bytes(-len(data) % 4))
    verts.clear()
    faces.clear()
    tones.clear()
    fringes.clear()


def block(name, level, ledge=False):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=level, radius=1)
    bm.verts.index_update()
    shift = Vector((u(0,100), 1, 7))
    for v in bm.verts:
        x,y,z = (copysign(abs(k)**(.47 if ledge else .73), k) for k in v.co)
        p = Vector((x,y,z))
        grain = noise.fractal(shift+p*1.9, 1, 2.1, 4)
        fault = .12*sin(3*x+z*2) + .055*sin(7*z+y*2)
        seam = y + .13*x - .08*z
        undercut = (.12*max(0,cos(15*seam+grain))**3 + .06*sin(6*seam)) if ledge else 0
        r = 1 + grain*.15 + fault*.51 - undercut
        point((x*r + .09*y, y + .09*grain + .085*x, z*r), .85+.18*grain-undercut*2)
    faces.extend(tuple(v.index for v in f.verts) for f in bm.faces)
    bm.free()
    save(name)


def stem(a,b,r,taper,steps=6):
    axis = (b-a).normalized()
    d = axis.orthogonal().normalized()
    e = axis.cross(d)
    for i in range(steps):
        k = 2*pi*i/steps
        side = d*cos(k)+e*sin(k)
        j = point(a+side*r,-u(.5,1))
        point(b+side*r*taper,-u(.54,1.1))
        prev = j-2 if i else j+2*steps-2
        faces.append((prev,j,j+1,prev+1))
    faces.append(tuple(range(j+1,j-steps*2+1,-2)))


def branch(a, y, radius, sag, width, count, palm=False):
    # Folded, serrated sprays of needles. Offset each side of the rachis.
    d = Vector((cos(a),0,sin(a)))
    side = Vector((-sin(a),0,cos(a)))
    root = Vector((.14*y*y if palm else 0,y,0))
    tint = u(.55,1.03)
    for i in range(count+1):
        t = i/count
        middle = root + d*t*radius + Vector((0, sag*t + radius*t*(1-t)*(.94 if palm else -.32),0))
        w = width * (sin(t*pi)**.65 + .07) * (1 if i%2 else .56)
        k = point(middle, (.32+.82*t)*tint)
        for sign in (-1,1):
            tip = middle + side*sign*w*u(.54,1.22) + d*w*.52
            tip.y -= w*u(.38,1.06)
            point(tip, (.62+.6*t)*tint, 127*sign)
        if i:
            faces.extend([(k-3,k-2,k+1,k),(k-3,k,k+2,k-1)])


for i in range(3):
    block('stone'+str(i), 3)
block('shingle',2)
block('bluff',4,True)
for i in range(3):
    stem(Vector((0,-.12,0)),Vector((0,1,0)),.013,.08)
    for j in range(76 if i<2 else 38):
        t = j/(76 if i<2 else 38)
        y = .14 + .84*t
        a = j*2.399 + u(-.3,.3)
        r = (.17-.025*i)*(1-t)**.65*u(.64,1.15)
        sag = r*(t*.84-.46+u(-.21,.21))
        branch(a,y,r,sag,r*.39,5 if i<2 else 3)
        if i<2 and j%2:
            branch(a+.18,y+.012,r*.74,sag+.026,r*.29,4)
    save('fir'+str(i))
for i in range(7):
    t=i/7
    f=(i+1)/7
    stem(Vector((.14*t*t,t,0)),Vector((.14*f*f,f,0)),.022-t*.008,.96,9)
for i in range(20):
    branch(i*2.4,1,u(.32,.52),.22-i*.024,.09,16,True)
save('palm')
stem(Vector((-1,0,0)),Vector((1,.04,0)),.095,.68,14)
for i in range(8):
    x=u(-.84,.78)
    stem(Vector((x,.02,0)),Vector((x+.13,u(.03,.24),u(-.22,.22))),.026,.53)
save('snag')
# Ridgelines seen across the bay. Cut two irregular drainage networks into
# a tapered volcanic massif, then bake the scree and gullies into vertex tone.
for index in range(2):
    n = 40
    for j in range(n+1):
        for i in range(n+1):
            x, z = i*2/n-1, j*2/n-1
            q = Vector((x*2.6, z*2.6, 23.41+index*2))
            ridge = 1-abs(noise.fractal(q, .85, 2.15, 5))
            erosion = noise.fractal(q*2.15, .76, 2.2, 4)
            shoulder = max(0, 1-(x*x+z*z)**.46)
            h = shoulder*(.57+.59*ridge+.28*erosion)
            a = point((x, h-.06, z), .74+.31*ridge+.22*erosion)
            if i and j:
                faces.append((a-n-2,a-1,a,a-n-1))
    save("range"+str(index))
out.write_bytes(data)
print(out,len(data))
