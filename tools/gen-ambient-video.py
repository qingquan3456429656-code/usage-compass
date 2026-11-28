"""预渲染氛围循环视频（H.264，6s 无缝循环，30fps）。

三种皮肤各有独立构图：
  scifi   —— 深空星云 + 星点 + 流光 + 地平线辉光
  xianxia —— 宣纸天光 + 水墨远山 + 雾带 + 金色浮尘 + 飞鸟
  fantasy —— 紫夜星空 + 月轮 + 城堡剪影 + 灯火 + 上升余烬

所有动画都用 sin(2πt) 或整数周期取模，保证首尾帧衔接。
"""
import math, os, random, subprocess, sys
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'assets')
TMP = os.path.join(os.environ.get('TEMP', '.'), 'ambient-frames')
FFMPEG = os.environ.get('FFMPEG') or shutil.which('ffmpeg') or 'ffmpeg'
W, H, FPS, SECS = 520, 400, 30, 6
N = FPS * SECS
TAU = math.tau


def gradient(top, bottom):
    strip = Image.new('RGB', (1, H))
    px = strip.load()
    for y in range(H):
        k = y / (H - 1)
        px[0, y] = tuple(int(top[i] + (bottom[i] - top[i]) * k) for i in range(3))
    return strip.resize((W, H))


def cloud(seed, scale, blur, box=None):
    rnd = random.Random(seed)
    w = max(2, W // scale)
    h = max(2, H // scale)
    small = Image.new('L', (w, h))
    px = small.load()
    for y in range(h):
        for x in range(w):
            px[x, y] = rnd.randint(24, 220)
    img = small.resize((W, H), Image.BICUBIC).filter(ImageFilter.GaussianBlur(blur))
    return img


def tinted(mask, color, gain):
    m = mask.point(lambda v: int(v * gain))
    img = Image.new('RGBA', (W, H), color)
    img.putalpha(m)
    return img


def ridge(seed, base_y, amp, color, width=W + 80):
    """平滑山脊剪影，横向超出画布 40px，留视差余量。"""
    rnd = random.Random(seed)
    f = [(rnd.uniform(0.7, 2.6), rnd.uniform(0, TAU), rnd.uniform(0.25, 1)) for _ in range(5)]
    pts = []
    for x in range(width):
        u = x / width
        h = sum(a * math.sin(u * TAU * fr + ph) for fr, ph, a in f) / 2.0
        pts.append((x, base_y + h * amp))
    img = Image.new('RGBA', (width, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.polygon(pts + [(width, H), (0, H)], fill=color)
    return img


# ---------------- scifi ----------------

def build_scifi():
    bg = gradient((7, 10, 20), (13, 18, 34)).convert('RGBA')
    neb = [cloud(11 + i, s, b) for i, s, b in ((0, 9, 8), (1, 15, 10), (2, 24, 14))]
    cols = [(79, 216, 255), (143, 123, 255), (210, 240, 255)]
    gains = [.26, .20, .12]
    rnd = random.Random(5)
    stars = [(rnd.random() * W, rnd.random() * H, rnd.uniform(.4, 1.6), rnd.uniform(0, TAU), rnd.choice((1, 2))) for _ in range(120)]
    horizon = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    dh = ImageDraw.Draw(horizon)
    for i in range(46):
        y = H - 1 - i
        a = int(26 * (1 - i / 46) ** 1.6)
        dh.line([(0, y), (W, y)], fill=(79, 216, 255, a))
    horizon = horizon.filter(ImageFilter.GaussianBlur(4))
    for f in range(N):
        t = f / N
        img = bg.copy()
        for idx in range(3):
            dx = math.sin((t + idx * .18) * TAU) * (10 + idx * 7)
            dy = math.cos((t + idx * .13) * TAU) * (4 + idx * 3)
            img = Image.alpha_composite(img, tinted(neb[idx], cols[idx], gains[idx]).transform(
                (W, H), Image.AFFINE, (1, 0, -dx, 0, 1, -dy), resample=Image.BICUBIC))
        img = Image.alpha_composite(img, horizon)
        d = ImageDraw.Draw(img)
        for (sx, sy, r, ph, cyc) in stars:
            y = (sy - t * (H + 8) * cyc) % (H + 8) - 4
            tw = .30 + .70 * abs(math.sin(ph + t * TAU * 2))
            d.ellipse([sx - r, y - r, sx + r, y + r], fill=(226, 246, 255, int(200 * tw)))
        if .06 <= t <= .40:
            p = (t - .06) / .34
            x, y = W * .92 - p * W * .86, H * .10 + p * H * .40
            for i in range(30):
                k = i / 30
                al = int(190 * (1 - k) ** 2 * math.sin(math.pi * p))
                if al > 0:
                    d.ellipse([x + k * 46 - 1.1, y - k * 21 - 1.1, x + k * 46 + 1.1, y - k * 21 + 1.1],
                              fill=(236, 252, 255, al))
        img.convert('RGB').save(os.path.join(TMP, 'scifi', f'f{f:03d}.png'))


# ---------------- xianxia ----------------

def build_xianxia():
    bg = gradient((250, 247, 238), (235, 227, 210)).convert('RGBA')
    veil = cloud(31, 14, 26).point(lambda v: int(v * .28))
    bg = Image.alpha_composite(bg, tinted(veil, (255, 252, 244), .30))
    rnd = random.Random(9)
    sun = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    ds = ImageDraw.Draw(sun)
    cx, cy, r = W * .70, H * .24, 33
    glow = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    dg = ImageDraw.Draw(glow)
    dg.ellipse([cx - r * 3.4, cy - r * 3.4, cx + r * 3.4, cy + r * 3.4], fill=(255, 236, 190, 60))
    glow = glow.filter(ImageFilter.GaussianBlur(26))
    sun = Image.alpha_composite(sun, glow)
    ds = ImageDraw.Draw(sun)
    ds.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(252, 240, 208, 210))
    ridges = [
        ridge(101, H * .60, 16, (150, 168, 152, 105)),
        ridge(202, H * .69, 22, (112, 136, 116, 150)),
        ridge(303, H * .79, 26, (74, 100, 82, 195)),
        ridge(404, H * .90, 20, (42, 62, 50, 235)),
    ]
    mist = Image.new('RGBA', (W * 2, H), (0, 0, 0, 0))
    dm = ImageDraw.Draw(mist)
    for i, (yy, hh, al) in enumerate(((H * .60, 26, 90), (H * .70, 20, 80), (H * .82, 30, 70))):
        dm.ellipse([W * .1, yy, W * 1.5, yy + hh], fill=(255, 255, 255, al))
    mist = mist.filter(ImageFilter.GaussianBlur(14))
    dust = [(rnd.random() * W, rnd.random() * H, rnd.uniform(.6, 1.8), rnd.uniform(0, TAU), rnd.choice((1, 2))) for _ in range(46)]
    birds = [(0.28, 0.62, 0.12, 18), (0.30, 0.70, 0.10, 12), (0.26, 0.78, 0.08, 8)]
    for f in range(N):
        t = f / N
        img = bg.copy()
        img = Image.alpha_composite(img, sun)
        for i, rg in enumerate(ridges):
            dx = int(math.sin((t + i * .12) * TAU) * (2 + i * 1.6))
            img.alpha_composite(rg, (dx - 40, 0)) if False else img.paste(rg, (dx - 40, 0), rg)
        # 雾带：整数周期横向漂移（W）
        for i in range(2):
            off = int((t * W + i * W * .5) % (W * 1.0))
            band = mist.crop((off, 0, off + W, H))
            img.paste(band, (0, 0), band)
        d = ImageDraw.Draw(img)
        for (sx, sy, rr, ph, cyc) in dust:
            y = (sy - t * (H + 10) * cyc * .5) % (H + 10) - 5
            tw = .35 + .65 * abs(math.sin(ph + t * TAU * 1.5))
            d.ellipse([sx - rr, y - rr, sx + rr, y + rr], fill=(176, 138, 62, int(160 * tw)))
        for (a, b, dur, size) in birds:
            if a <= t <= a + dur:
                p = (t - a) / dur
                bx = W * .16 + p * W * .5
                by = H * .30 + math.sin(p * math.pi) * -14
                al = int(150 * math.sin(math.pi * p))
                for k in range(3):
                    dd = k * 16
                    yy = by + (k - 1) * 7
                    d.arc([bx + dd - size * .5, yy - size * .3, bx + dd + size * .5, yy + size * .3],
                          200, 340, fill=(52, 60, 52, al), width=1)
        img.convert('RGB').save(os.path.join(TMP, 'xianxia', f'f{f:03d}.png'))


# ---------------- fantasy ----------------

def build_fantasy():
    bg = gradient((18, 13, 28), (38, 27, 48)).convert('RGBA')
    neb = cloud(57, 12, 14)
    bg = Image.alpha_composite(bg, tinted(neb, (120, 90, 160), .18))
    rnd = random.Random(23)
    stars = [(rnd.random() * W, rnd.random() * H * .8, rnd.uniform(.35, 1.4), rnd.uniform(0, TAU)) for _ in range(130)]
    moon = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    mx, my, mr = W * .76, H * .22, 30
    halo = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    dh = ImageDraw.Draw(halo)
    dh.ellipse([mx - mr * 3.2, my - mr * 3.2, mx + mr * 3.2, my + mr * 3.2], fill=(255, 226, 170, 42))
    halo = halo.filter(ImageFilter.GaussianBlur(22))
    moon = Image.alpha_composite(moon, halo)
    dm = ImageDraw.Draw(moon)
    dm.ellipse([mx - mr, my - mr, mx + mr, my + mr], fill=(250, 238, 206, 225))
    dm.ellipse([mx - mr * .35, my - mr * .2, mx + mr * .1, my + mr * .28], fill=(236, 222, 190, 235))
    # 城堡剪影
    castle = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    dc = ImageDraw.Draw(castle)
    base_y = H * .80
    ink = (12, 9, 18, 245)
    dc.rectangle([W * .18, base_y, W * .74, H], fill=ink)
    towers = [(.22, .55, 20), (.32, .42, 16), (.47, .34, 24), (.60, .45, 18), (.70, .58, 14)]
    for (tx, ty, tw) in towers:
        x = W * tx
        dc.rectangle([x - tw, H * ty, x + tw, base_y], fill=ink)
        dc.polygon([(x - tw - 3, H * ty), (x + tw + 3, H * ty), (x, H * ty - tw * 1.5)], fill=ink)
        # 窗
        for wy in (H * ty + 14, H * ty + 34):
            if wy < base_y - 10:
                dc.rectangle([x - 2, wy, x + 2, wy + 5], fill=(255, 196, 110, 230))
    # 旗
    dc.line([(W * .47, H * .34), (W * .47, H * .30)], fill=ink, width=2)
    dc.polygon([(W * .47, H * .30), (W * .51, H * .312), (W * .47, H * .324)], fill=(170, 60, 60, 235))
    fog = Image.new('RGBA', (W * 2, H), (0, 0, 0, 0))
    df = ImageDraw.Draw(fog)
    for i, (yy, hh) in enumerate(((H * .74, 26), (H * .86, 34))):
        df.ellipse([W * .05, yy, W * 1.6, yy + hh], fill=(120, 100, 140, 46))
    fog = fog.filter(ImageFilter.GaussianBlur(16))
    embers = [(rnd.random() * W, rnd.random() * H, rnd.uniform(.5, 1.7), rnd.uniform(0, TAU), rnd.choice((1, 2))) for _ in range(52)]
    for f in range(N):
        t = f / N
        img = bg.copy()
        d = ImageDraw.Draw(img)
        for (sx, sy, rr, ph) in stars:
            tw = .30 + .70 * abs(math.sin(ph + t * TAU * 1.2))
            d.ellipse([sx - rr, sy - rr, sx + rr, sy + rr], fill=(235, 226, 250, int(160 * tw)))
        img = Image.alpha_composite(img, moon)
        dx = int(math.sin(t * TAU) * 2)
        img.paste(castle, (dx, 0), castle)
        for i in range(2):
            off = int((t * W + i * W * .5) % (W * 1.0))
            band = fog.crop((off, 0, off + W, H))
            img.paste(band, (0, 0), band)
        d = ImageDraw.Draw(img)
        for (sx, sy, rr, ph, cyc) in embers:
            y = (sy - t * (H + 10) * cyc) % (H + 10) - 5
            tw = .40 + .60 * abs(math.sin(ph + t * TAU * 2.2))
            col = (255, 170, 96, int(190 * tw))
            d.ellipse([sx - rr, y - rr, sx + rr, y + rr], fill=col)
        img.convert('RGB').save(os.path.join(TMP, 'fantasy', f'f{f:03d}.png'))


BUILDERS = {'scifi': build_scifi, 'xianxia': build_xianxia, 'fantasy': build_fantasy}


def encode(skin):
    out = os.path.join(OUT, f'ambient-{skin}.mp4')
    subprocess.run([FFMPEG, '-y', '-hide_banner', '-loglevel', 'error', '-framerate', str(FPS),
                    '-i', os.path.join(TMP, skin, 'f%03d.png'),
                    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26',
                    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', out], check=True)
    print(skin, os.path.getsize(out) // 1024, 'KB')


for skin in (sys.argv[1:] or ['scifi']):
    os.makedirs(os.path.join(TMP, skin), exist_ok=True)
    BUILDERS[skin]()
    encode(skin)
