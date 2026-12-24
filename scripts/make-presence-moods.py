# The little mood faces in the corner of her Discord picture: docs/presence/mood-<name>.png (256 px, drawn big and shrunk).
#   python scripts/make-presence-moods.py      needs Pillow
import math, os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(__file__), '..', 'docs', 'presence')
S = 1024
INK, PAPER, PINK, DEEP = '#3b2a46', '#fbf5ec', '#e8a0b8', '#9c4467'
GROUND = {'happy': '#f3c9a0', 'annoyed': '#d9788f', 'shy': '#efb3c6', 'sleepy': '#8d7fb8', 'busy': '#7fa9bf', 'dancing': '#c99be0', 'calm': '#a9c9b4'}

def arc(d, x, y, r, a, b, w=44, c=INK):
    d.arc([x - r, y - r, x + r, y + r], a, b, fill=c, width=w)
    for t in (a, b):  # round ends
        px, py = x + (r - w / 2) * math.cos(math.radians(t)), y + (r - w / 2) * math.sin(math.radians(t))
        d.ellipse([px - w / 2, py - w / 2, px + w / 2, py + w / 2], fill=c)
def line(d, pts, w=44, c=INK):
    d.line(pts, fill=c, width=w, joint='curve')
    for x, y in pts: d.ellipse([x - w / 2, y - w / 2, x + w / 2, y + w / 2], fill=c)
def dot(d, x, y, r=52, c=INK): d.ellipse([x - r, y - r * 1.25, x + r, y + r * 1.25], fill=c)
def blush(d, c=PINK):
    for x in (235, 789): d.ellipse([x - 80, 590, x + 80, 690], fill=c)

def note(d, x, y, k=1.0, c=PAPER):
    d.ellipse([x - 70 * k, y - 50 * k, x + 50 * k, y + 50 * k], fill=c)
    line(d, [(x + 34 * k, y), (x + 34 * k, y - 230 * k), (x + 130 * k, y - 180 * k)], int(36 * k), c)

def face(d, m):
    L, R, E = 345, 679, 470
    if m == 'happy':
        for x in (L, R): arc(d, x, E + 40, 95, 200, 340)
        blush(d, '#e58f86'); d.chord([372, 480, 652, 780], 0, 180, fill=DEEP); d.chord([440, 660, 584, 790], 180, 360, fill=PINK)
    elif m == 'annoyed':
        line(d, [(245, 385), (430, 465)]); line(d, [(779, 385), (594, 465)])
        for x in (L, R): dot(d, x + (10 if x < 512 else -10), 540, 44)
        arc(d, 512, 800, 110, 215, 325)
        for a in (0, 90, 180, 270):  # the vein of anger
            c, s = math.cos(math.radians(a)), math.sin(math.radians(a))
            line(d, [(780 + c * x - s * y, 235 + s * x + c * y) for x, y in ((22, 80), (30, 30), (80, 22))], 26, PAPER)
    elif m == 'shy':
        line(d, [(265, 410), (400, 480), (265, 550)]); line(d, [(759, 410), (624, 480), (759, 550)])
        blush(d, '#d9698c'); line(d, [(440, 715), (476, 690), (512, 720), (548, 690), (584, 715)], 36)
    elif m == 'sleepy':
        for x in (L, R): arc(d, x, E, 95, 20, 160)
        d.ellipse([462, 640, 562, 750], fill=INK)
        for x, y, k in ((700, 300, 1), (815, 175, .7)): line(d, [(x, y), (x + 110 * k, y), (x, y + 120 * k), (x + 110 * k, y + 120 * k)], int(34 * k), PAPER)
    elif m == 'busy':
        for x in (L, R): dot(d, x + 26, 440, 50)
        line(d, [(430, 700), (594, 668)])
        for i, x in enumerate((640, 750, 860)): d.ellipse([x - 38, 190 - i * 6, x + 38, 266 - i * 6], fill=PAPER)
    elif m == 'dancing':
        for x in (L, R): arc(d, x, E + 60, 95, 200, 340)
        blush(d, '#e07fb0'); d.ellipse([450, 640, 574, 790], fill=DEEP); note(d, 760, 330)
    else:
        for x in (L, R): dot(d, x, E + 10)
        blush(d, '#dfa99f'); arc(d, 512, 610, 110, 35, 145)

for m, c in GROUND.items():
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.ellipse([8, 8, S - 8, S - 8], fill=INK); d.ellipse([44, 44, S - 44, S - 44], fill=c)
    face(d, m)
    im.resize((256, 256), Image.LANCZOS).save(os.path.join(OUT, f'mood-{m}.png'), optimize=True)
print('done', ', '.join(GROUND))
