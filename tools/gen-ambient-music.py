"""合成三套无缝背景音乐（48s 循环，44.1kHz 立体声），输出 assets/bgm-<skin>.m4a。

纯 numpy 合成：drone 铺底 + 拨弦/琶音 + 钟声泛音，末尾交叉淡化保证循环无接缝。
"""
import math, os, subprocess, wave
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'assets')
TMP = os.path.join(os.environ.get('TEMP', '.'))

SR = 44100
SECS = 48
FADE = 4.0
N = int(SR * (SECS + FADE))
FFMPEG = os.environ.get('FFMPEG') or shutil.which('ffmpeg') or 'ffmpeg'
RNG = np.random.default_rng(7)


def note(freq, dur, kind='pluck', amp=0.2, attack=0.008, decay=None, bend=0.0):
    n = int(SR * dur)
    t = np.arange(n) / SR
    f = freq * (1.0 + bend * np.exp(-t * 22))
    ph = 2 * np.pi * np.cumsum(np.full(n, f) / SR)
    if kind == 'pluck':
        env = np.exp(-t / (decay or dur * 0.28))
        w = (np.sin(ph) + 0.42 * np.sin(2 * ph) * np.exp(-t * 6) +
             0.22 * np.sin(3 * ph) * np.exp(-t * 9) + 0.10 * np.sin(4 * ph) * np.exp(-t * 14))
    elif kind == 'pad':
        env = np.minimum(1, t / 0.8) * np.minimum(1, (dur - t) / 1.2)
        w = (np.sin(ph) + 0.30 * np.sin(ph * 1.005) + 0.20 * np.sin(ph * 2) +
             0.10 * np.sin(ph * 3.002))
    elif kind == 'bell':
        env = np.exp(-t / (decay or dur * 0.45))
        w = (np.sin(ph) + 0.5 * np.sin(2.76 * ph) * np.exp(-t * 3) +
             0.3 * np.sin(5.4 * ph) * np.exp(-t * 6) + 0.15 * np.sin(8.93 * ph) * np.exp(-t * 9))
    else:  # drone
        env = np.minimum(1, t / 3.0) * np.minimum(1, (dur - t) / 3.0)
        w = (np.sin(ph) + 0.35 * np.sin(ph * 1.5) + 0.18 * np.sin(ph * 2.0) +
             0.10 * np.sin(ph * 2.5) + 0.3 * np.sin(ph * 0.5))
    w = w * env * amp
    atk = max(1, int(SR * attack))
    w[:atk] *= np.linspace(0, 1, atk)
    return w


def place(buf, sig, at, pan=0.0, gain=1.0):
    i = int(at * SR)
    j = min(len(buf[0]), i + len(sig))
    if i >= len(buf[0]) or j <= i:
        return
    seg = sig[:j - i] * gain
    l = math.sqrt(0.5 * (1 - pan))
    r = math.sqrt(0.5 * (1 + pan))
    buf[0, i:j] += seg * l
    buf[1, i:j] += seg * r


def reverb(buf, taps=((0.031, 0.30), (0.057, 0.22), (0.089, 0.16), (0.131, 0.11), (0.187, 0.07))):
    out = buf.copy()
    for d, g in taps:
        k = int(d * SR)
        if k < len(buf[0]):
            out[:, k:] += buf[:, :-k] * g
    return out


def drone_track(buf, freqs, amp=0.16, gain_lfo=0.10):
    for i, f in enumerate(freqs):
        sig = note(f, SECS + FADE, 'drone', amp=amp / len(freqs), attack=4.0)
        place(buf, sig, 0, pan=(-0.5 if i % 2 == 0 else 0.5) * 0.7)
    # 极慢的呼吸（0.05Hz），整段整数周期
    t = np.arange(buf.shape[1]) / SR
    lfo = 1.0 + gain_lfo * np.sin(2 * np.pi * t / SECS * 3 - math.pi / 2)
    buf *= lfo


def xianxia(buf):
    drone_track(buf, [73.42, 110.0, 146.83], amp=0.15)  # D2 A2 D3
    scale = [293.66, 349.23, 392.0, 440.0, 523.25, 587.33, 698.46]  # D F G A C D F
    rng = np.random.default_rng(21)
    t = 2.0
    while t < SECS + FADE - 1:
        f = scale[int(rng.integers(1, len(scale)))]
        place(buf, note(f, 3.4, 'pluck', amp=0.20, bend=0.012), t, pan=float(rng.uniform(-.55, .55)))
        if rng.random() < 0.45:
            place(buf, note(scale[0] / 1, 4.5, 'bell', amp=0.10), t + 0.42, pan=float(rng.uniform(-.7, .7)))
        t += float(rng.uniform(1.5, 3.0))
    # 每 16 秒一段泛音扫弦
    for base in (0, 16, 32):
        for k, f in enumerate(scale[:5]):
            place(buf, note(f * 2, 2.2, 'pluck', amp=0.07), base + 0.09 * k, pan=-.5 + .25 * k)


def scifi(buf):
    drone_track(buf, [55.0, 82.41, 110.0], amp=0.17, gain_lfo=0.14)  # A1 E2 A2
    rng = np.random.default_rng(31)
    chords = [[220.0, 261.63, 329.63, 440.0], [196.0, 246.94, 293.66, 392.0],
              [174.61, 220.0, 261.63, 349.23], [220.0, 261.63, 329.63, 440.0]]
    for i in range(6):
        ch = chords[i % len(chords)]
        for k, f in enumerate(ch):
            place(buf, note(f, 9.0, 'pad', amp=0.05, attack=2.2, decay=4), i * 8 + 0.0, pan=(-.6 + .4 * k))
    for t in np.arange(2, SECS + FADE, 2.0):
        place(buf, note(55.0, 1.9, 'pluck', amp=0.10, decay=.45), float(t), pan=0.0)
    for t in np.arange(0.5, SECS + FADE, 1.5):
        f = float(rng.choice([880.0, 987.77, 1174.66, 1318.51]))
        place(buf, note(f, 2.6, 'bell', amp=0.045), float(t), pan=float(rng.uniform(-.8, .8)))


def fantasy(buf):
    drone_track(buf, [110.0, 164.81, 220.0], amp=0.16)  # A2 E3 A3
    rng = np.random.default_rng(41)
    am = [220.0, 246.94, 261.63, 329.63, 392.0, 440.0, 523.25]
    pattern = [0, 2, 4, 5, 4, 2, 1, 3, 5, 6, 5, 3]
    t = 0.0
    while t < SECS + FADE - 1:
        for k in range(len(pattern)):
            f = am[pattern[k]]
            place(buf, note(f, 2.6, 'pluck', amp=0.085, decay=.9), t + k * 0.42, pan=-.45 + .09 * k)
        t += 5.04
    for tt in np.arange(2.5, SECS + FADE, 7.5):
        place(buf, note(110.0, 6.5, 'bell', amp=0.09, decay=3.2), float(tt), pan=0.35)
    for tt in np.arange(4.0, SECS + FADE, 9.0):
        place(buf, note(329.63, 5.0, 'pad', amp=0.035, attack=1.5), float(tt), pan=-.3)


def render(fn, name):
    buf = np.zeros((2, N), dtype=np.float64)
    fn(buf)
    buf = reverb(buf, taps=((0.043, 0.28), (0.071, 0.20), (0.113, 0.13), (0.173, 0.08)))
    # 循环交叉淡化：把尾部 FADE 段叠回开头
    f = int(FADE * SR)
    fade = np.linspace(1, 0, f) ** 1.6
    body = buf[:, :N - f]
    body[:, :f] = body[:, :f] * (1 - fade) + buf[:, N - f:] * fade
    wav = os.path.join(TMP, 'bgm-%s.wav' % name)
    peak = float(np.max(np.abs(body))) or 1.0
    body = body / peak * 0.82
    pcm = (body.T * 32767).astype('<i2')
    with wave.open(wav, 'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
    out = os.path.join(OUT, 'bgm-%s.m4a' % name)
    subprocess.run([FFMPEG, '-y', '-hide_banner', '-loglevel', 'error', '-i', wav,
                    '-af', 'aecho=0.8:0.86:120|240|390:0.30|0.20|0.11,lowpass=f=9200,loudnorm=I=-21:TP=-2:LRA=9',
                    '-c:a', 'aac', '-b:a', '112k', '-movflags', '+faststart', out], check=True)
    print(name, os.path.getsize(out) // 1024, 'KB')


if __name__ == '__main__':
    render(xianxia, 'xianxia')
    render(scifi, 'scifi')
    render(fantasy, 'fantasy')
