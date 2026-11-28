import os
import math, os, random
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'assets')
W, H = 360, 320
FRAMES = 36
DUR = 12000  # ms per loop

def noise_cloud(w, h, seed, scale):
    rnd = random.Random(seed)
    small = Image.new("L", (max(2, w // scale), max(2, h // scale)))
    px = small.load()
    for y in range(small.height):
        for x in range(small.width):
            px[x, y] = rnd.randint(40, 220)
    return small.resize((w, h), Image.BICUBIC).filter(ImageFilter.GaussianBlur(6))

def tint(alpha_img, color):
    img = Image.new("RGBA", alpha_img.size, color)
    img.putalpha(alpha_img)
    return img

def gen(name, color_a, color_b, star_colors, meteor=True, seed=1):
    frames = []
    base_a = noise_cloud(W, H, seed, 12)
    base_b = noise_cloud(W, H, seed + 7, 18)
    # stars: fixed positions + twinkle phase
    rnd = random.Random(seed + 99)
    stars = [(rnd.random() * W, rnd.random() * H, rnd.uniform(0.5, 1.6), rnd.uniform(0, math.tau)) for _ in range(70)]
    for f in range(FRAMES):
        t = f / FRAMES
        img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        # drifting clouds
        off = int(math.sin(t * math.tau) * 9)
        a = base_a.point(lambda v: int(v * 0.16))
        b = base_b.point(lambda v: int(v * 0.10))
        img = Image.alpha_composite(img, tint(a, color_a).transform((W, H), Image.AFFINE, (1, 0, -off, 0, 1, -3)))
        img = Image.alpha_composite(img, tint(b, color_b).transform((W, H), Image.AFFINE, (1, 0, off // 2, 0, 1, 5)))
        d = ImageDraw.Draw(img)
        for (sx, sy, r, ph) in stars:
            tw = 0.45 + 0.55 * abs(math.sin(ph + t * math.tau * 1.5))
            alpha = int(150 * tw)
            col = star_colors[int(sx + sy) % len(star_colors)]
            d.ellipse([sx - r, sy - r, sx + r, sy + r], fill=(*col, alpha))
        if meteor:
            # one diagonal streak crossing during first 35% of loop
            p = min(1.0, max(0.0, (t - 0.08) / 0.30)) if t < 0.45 else -1
            if p >= 0:
                x = W * 0.86 - p * W * 0.75
                y = H * 0.10 + p * H * 0.42
                for i in range(26):
                    k = i / 26
                    xx, yy = x + k * 34, y - k * 15
                    al = int(190 * (1 - k) * (1 - abs(p - 0.4) * 1.2))
                    if al > 0:
                        d.ellipse([xx - 1, yy - 1, xx + 1, yy + 1], fill=(230, 250, 255, max(0, al)))
        # vignette to keep edges soft
        frames.append(img)
    path = os.path.join(OUT, name)
    frames[0].save(path, save_all=True, append_images=frames[1:], duration=DUR // FRAMES, loop=0, quality=82, method=4)
    print(name, os.path.getsize(path) // 1024, "KB")

gen("ambient-scifi.webp", (79, 216, 255), (143, 123, 255), [(220, 250, 255), (140, 230, 255), (190, 170, 255)], True, 3)
gen("ambient-xianxia.webp", (196, 210, 190), (168, 130, 58), [(255, 252, 240), (240, 230, 200)], False, 11)
gen("ambient-fantasy.webp", (201, 162, 74), (120, 90, 60), [(255, 236, 190), (240, 210, 150)], False, 23)
