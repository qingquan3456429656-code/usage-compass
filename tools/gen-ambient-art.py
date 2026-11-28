"""把公版名画/NASA 影像做成 8 秒无缝循环的氛围视频（720x480@30fps）。

素材（均为公有领域，见 assets/CREDITS.md）：
  xianxia — 王希孟《千里江山图》局部（北宋，公有领域）
  scifi   — NASA/ESA/CSA 詹姆斯·韦布空间望远镜「宇宙悬崖」Carina 星云（公有领域）
  fantasy — 卡斯帕·大卫·弗里德里希《橡树林中的修道院》（公有领域）

做法：缓慢推拉/横移（sin 周期，天然首尾相接）+ 程序化雾带/浮尘/余烬 + 暗角 + 胶片颗粒。
"""
import math, os, random, subprocess
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART = os.path.join(os.environ.get('TEMP', '.'), 'art')
OUT = os.path.join(ROOT, 'assets')
TMP = os.path.join(os.environ.get('TEMP', '.'), 'ambient-art-frames')
FFMPEG = os.environ.get('FFMPEG') or shutil.which('ffmpeg') or 'ffmpeg'
W, H, FPS, SECS = 640, 432, 24, 8
N = FPS * SECS
TAU = math.tau

SRC = {
    'xianxia': ('xianxia-3k.jpg', '千里江山图'),
    'scifi': ('scifi-src.jpg', 'Carina Nebula (JWST)'),
    'fantasy': ('fantasy-src.jpg', 'Abtei im Eichwald'),
}


def grade(skin, im):
    im = im.convert('RGB')
    if skin == 'xianxia':
        im = ImageEnhance.Color(im).enhance(1.16)
        im = ImageEnhance.Brightness(im).enhance(1.06)
        im = ImageEnhance.Contrast(im).enhance(1.05)
    elif skin == 'scifi':
        r, g, b = im.split()
        r = r.point(lambda v: int(v * 0.72))
        g = g.point(lambda v: int(min(255, v * 0.98)))
        b = b.point(lambda v: int(min(255, v * 1.22)))
        im = Image.merge('RGB', (r, g, b))
        im = ImageEnhance.Color(im).enhance(1.05)
        im = ImageEnhance.Brightness(im).enhance(0.94)
        im = ImageEnhance.Contrast(im).enhance(1.14)
    else:
        r, g, b = im.split()
        r = r.point(lambda v: int(min(255, v * 1.0)))
        g = g.point(lambda v: int(v * 0.86))
        b = b.point(lambda v: int(min(255, v * 1.24)))
        im = Image.merge('RGB', (r, g, b))
        im = ImageEnhance.Brightness(im).enhance(0.92)
        im = ImageEnhance.Contrast(im).enhance(1.06)
    return im


def noise_band(seed, w, h, blur, gain):
    rnd = random.Random(seed)
    small = Image.new('L', (max(2, w // 12), max(2, h // 2)))
    px = small.load()
    for y in range(small.height):
        for x in range(small.width):
            px[x, y] = rnd.randint(0, 255)
    m = small.resize((w, h), Image.BICUBIC).filter(ImageFilter.GaussianBlur(blur))
    m = m.point(lambda v: int(v * gain))
    return m


def fog_layer(seed, tint, w=W * 2, h=H, gain=.22):
    # 雾只压在下半部和画面上缘，中间留清爽，避免整幅发白
    m = noise_band(seed, w, h, 14, 255)
    px = m.load()
    for y in range(h):
        k = y / (h - 1)
        bias = 0.10 + 1.0 * (k ** 2.3) + 0.35 * max(0.0, 1 - k * 4)
        for x in range(w):
            px[x, y] = int(px[x, y] * bias * gain / 255)
    img = Image.new('RGBA', (w, h), tint)
    img.putalpha(m)
    return img


def vignette():
    v = Image.new('L', (W, H), 0)
    d = ImageDraw.Draw(v)
    d.ellipse([-W * .18, -H * .22, W * 1.18, H * 1.22], fill=255)
    v = v.filter(ImageFilter.GaussianBlur(70))
    out = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    out.putalpha(v.point(lambda x: int((255 - x) * .55)))
    return out


def grain():
    rnd = random.Random(4242)
    small = Image.new('L', (W // 3, H // 3))
    px = small.load()
    for y in range(small.height):
        for x in range(small.width):
            px[x, y] = rnd.randint(96, 160)
    g = small.resize((W, H), Image.NEAREST).filter(ImageFilter.GaussianBlur(.4))
    return g


def build(skin):
    fname, _ = SRC[skin]
    src = grade(skin, Image.open(os.path.join(ART, fname)))
    sw, sh = src.size
    rnd = random.Random(11 if skin == 'scifi' else 12 if skin == 'xianxia' else 13)
    tint = {'scifi': (150, 200, 255), 'xianxia': (255, 250, 238), 'fantasy': (170, 150, 210)}[skin]
    gains = {'scifi': (.26, .14), 'xianxia': (.20, .10), 'fantasy': (.24, .12)}[skin]
    fogs = [fog_layer(100 + i, tint, gain=gains[i]) for i in range(2)]
    vig = vignette()
    gr = grain()
    pcol = {'scifi': (210, 238, 255), 'xianxia': (206, 178, 110), 'fantasy': (255, 176, 110)}[skin]
    parts = [(rnd.random() * W, rnd.random() * H, rnd.uniform(.6, 1.8), rnd.uniform(0, TAU), rnd.choice((1, 2))) for _ in range(58)]
    dirpath = os.path.join(TMP, skin)
    os.makedirs(dirpath, exist_ok=True)
    # 取景窗：高度在 0.86–0.94 之间呼吸，横向缓慢巡游
    base_rh = sh * .90
    for f in range(N):
        t = f / N
        rh = sh * (.88 + .03 * math.sin(t * TAU))
        rw = rh * W / H
        if rw > sw:
            rw = sw
            rh = rw * H / W
        xmax = max(0.0, sw - rw)
        ymax = max(0.0, sh - rh)
        cx = rw / 2 + xmax * (0.5 - 0.5 * math.cos(t * TAU))
        cy = rh / 2 + ymax * (0.35 + 0.15 * math.sin(t * TAU + 1.2))
        box = (cx - rw / 2, cy - rh / 2, cx + rw / 2, cy + rh / 2)
        frame = src.resize((W, H), Image.LANCZOS, box=box).convert('RGBA')
        # 雾带：整数周期横向漂移，首尾同上
        for i in range(2):
            off = int((t * W * (1 + i) + i * W) % (W * 2 - W))
            band = fogs[i].crop((off, 0, off + W, H))
            frame.paste(band, (0, 0), band)
        d = ImageDraw.Draw(frame)
        for (sx, sy, rr, ph, cyc) in parts:
            if skin == 'fantasy':
                y = (sy - t * (H + 12) * cyc) % (H + 12) - 6
            else:
                y = (sy - t * (H + 12) * cyc * .45) % (H + 12) - 6
            tw = .35 + .65 * abs(math.sin(ph + t * TAU * 1.7))
            a = int(190 * tw)
            d.ellipse([sx - rr, y - rr, sx + rr, y + rr], fill=(*pcol, a))
        if skin == 'scifi' and .18 <= t <= .46:
            p = (t - .18) / .28
            x, y = W * .95 - p * W * .85, H * .12 + p * H * .3
            for i in range(26):
                k = i / 26
                a = int(150 * (1 - k) ** 2 * math.sin(math.pi * p))
                if a > 0:
                    d.ellipse([x + k * 40, y - k * 18, x + k * 40 + 1.8, y - k * 18 + 1.8], fill=(240, 252, 255, a))
        frame = Image.alpha_composite(frame, vig)
        frame = frame.convert('RGB')
        frame = Image.blend(frame, Image.merge('RGB', (gr, gr, gr)), .035)
        frame.save(os.path.join(dirpath, 'f%03d.png' % f))
    out = os.path.join(OUT, 'ambient-%s.mp4' % skin)
    subprocess.run([FFMPEG, '-y', '-hide_banner', '-loglevel', 'error', '-framerate', str(FPS),
                    '-i', os.path.join(dirpath, 'f%03d.png'), '-c:v', 'libx264', '-preset', 'veryfast',
                    '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', out], check=True)
    print(skin, os.path.getsize(out) // 1024, 'KB')


if __name__ == '__main__':
    import sys
    for skin in (sys.argv[1:] or list(SRC)):
        build(skin)
