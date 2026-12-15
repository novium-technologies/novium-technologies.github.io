"""Bakes the tileable ground, concrete and asphalt textures used by the 3D build scene.
Everything is generated from noise, so the textures are our own (no third-party images).
Run: python3 src/build-scene/bake_textures.py   (needs numpy and Pillow)"""
import numpy as np
from PIL import Image
import os

OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'assets', 'build')
rng = np.random.default_rng(42)

def noise(n, power, seed=None):
    """Tileable fractal noise: white noise filtered in frequency space (1/f^power)."""
    r = np.random.default_rng(seed) if seed is not None else rng
    w = r.standard_normal((n, n))
    f = np.fft.fftfreq(n)
    fx, fy = np.meshgrid(f, f)
    k = np.sqrt(fx * fx + fy * fy)
    k[0, 0] = 1
    spec = np.fft.fft2(w) / (k ** power)
    spec[0, 0] = 0
    out = np.real(np.fft.ifft2(spec))
    out -= out.min(); out /= out.max()
    return out

def band(n, lo, hi, seed=None):
    r = np.random.default_rng(seed) if seed is not None else rng
    w = r.standard_normal((n, n))
    f = np.fft.fftfreq(n)
    fx, fy = np.meshgrid(f, f)
    k = np.sqrt(fx * fx + fy * fy) * n
    spec = np.fft.fft2(w) * ((k >= lo) & (k <= hi))
    out = np.real(np.fft.ifft2(spec))
    out -= out.min(); out /= out.max()
    return out

def pebbles(n, count, rmin, rmax, seed):
    r = np.random.default_rng(seed)
    h = np.zeros((n, n)); col = np.zeros((n, n))
    yy, xx = np.mgrid[0:n, 0:n]
    for _ in range(count):
        cx, cy = r.uniform(0, n, 2); rad = r.uniform(rmin, rmax)
        ex = r.uniform(0.6, 1.0)
        dx = (xx - cx + n / 2) % n - n / 2; dy = (yy - cy + n / 2) % n - n / 2
        d = np.sqrt((dx / ex) ** 2 + dy ** 2) / rad
        m = d < 1
        hh = np.sqrt(np.clip(1 - d * d, 0, 1))
        h = np.where(m, np.maximum(h, hh), h)
        col = np.where(m, r.uniform(-1, 1), col)
    return h, col

def normal_map(h, strength):
    if h.shape[0] > 512:
        h = h.reshape(h.shape[0] // 2, 2, h.shape[1] // 2, 2).mean((1, 3)) if h.shape[0] % 2 == 0 and h.shape[1] % 2 == 0 else h
        strength *= 0.6
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * strength
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * strength
    nz = np.ones_like(h)
    l = np.sqrt(gx * gx + gy * gy + nz * nz)
    n = np.stack([-gx / l, gy / l, nz / l], -1)
    return Image.fromarray(((n * 0.5 + 0.5) * 255).astype(np.uint8))

def save_rgb(a, name, q=86):
    Image.fromarray(np.clip(a * 255, 0, 255).astype(np.uint8)).save(os.path.join(OUT, name), quality=q, optimize=True)

def colorize(t, c0, c1):
    c0 = np.array(c0) / 255; c1 = np.array(c1) / 255
    return c0 + (c1 - c0) * t[..., None]

N = 1024
# ---- Desert sand with wind ripples, grit and a few stones ----
big = noise(N, 1.6, 1)
yy, xx = np.mgrid[0:N, 0:N] / N
warp = noise(N, 2.0, 2) * 3.0
rip = 0.5 + 0.5 * np.sin(2 * np.pi * (xx * 14 + yy * 5 + warp))
rip = rip ** 2
grit = band(N, 120, 512, 3)
ph, pc = pebbles(N, 260, 1.5, 4.5, 4)
h = big * 0.5 + rip * 0.12 + grit * 0.12 + ph * 0.5
c = colorize(big * 0.7 + grit * 0.3, (196, 170, 128), (226, 204, 166))
c *= (0.975 + 0.04 * rip[..., None])
c = np.where(ph[..., None] > 0, c * (0.78 + 0.12 * pc[..., None]) + np.array([0.02, 0.01, 0]), c)
save_rgb(c, 'sand.jpg')
normal_map(h, 5.0).save(os.path.join(OUT, 'sand-n.jpg'), quality=80)

# ---- Compacted site gravel (pad around the building) ----
base = noise(N, 1.4, 11)
ph, pc = pebbles(N, 2600, 1.2, 3.8, 12)
grit = band(N, 150, 512, 13)
h = base * 0.3 + ph * 0.8 + grit * 0.15
c = colorize(base * 0.6 + grit * 0.4, (150, 140, 124), (190, 180, 162))
c = np.where(ph[..., None] > 0, colorize((pc + 1) / 2, (120, 114, 106), (206, 198, 184)) * (0.8 + 0.25 * ph[..., None]), c)
# tyre-track darkening bands
save_rgb(c, 'gravel.jpg')
normal_map(h, 7.0).save(os.path.join(OUT, 'gravel-n.jpg'), quality=80)

# ---- Power-floated concrete: one 6 m x 5 m panel with saw-cut joints on the edges ----
W, H = 1024, 856
blot = noise(1024, 1.7, 21)[:H, :W]
fine = band(1024, 90, 512, 22)[:H, :W]
trowel = noise(1024, 2.4, 23)[:H, :W]
c = colorize(blot * 0.7 + fine * 0.3, (168, 164, 156), (212, 208, 199))
c *= (0.97 + 0.05 * trowel[..., None])
hgt = fine * 0.3 + trowel * 0.4
j = np.zeros((H, W))
j[:3, :] = 1; j[-3:, :] = 1; j[:, :3] = 1; j[:, -3:] = 1
c = np.where(j[..., None] > 0, c * 0.6, c)
hgt = hgt - j * 1.0
save_rgb(c, 'concrete.jpg')
rough = 0.72 + 0.2 * blot - 0.1 * trowel
Image.fromarray((np.clip(rough, 0, 1) * 255).astype(np.uint8)).save(os.path.join(OUT, 'concrete-r.jpg'), quality=85)
normal_map(hgt, 3.0).save(os.path.join(OUT, 'concrete-n.jpg'), quality=80)

# ---- Asphalt ----
N2 = 512
base = noise(N2, 1.5, 31)
ph, pc = pebbles(N2, 3000, 0.6, 1.6, 32)
c = colorize(base, (62, 62, 60), (88, 87, 83))
c = np.where(ph[..., None] > 0, c * (0.85 + 0.35 * (pc[..., None] + 1) / 2), c)
save_rgb(c, 'asphalt.jpg')
normal_map(base * 0.3 + ph * 0.6, 4.0).save(os.path.join(OUT, 'asphalt-n.jpg'), quality=85)

# ---- Paint/metal grime: soft greyscale variation used as a roughness map ----
g = noise(512, 1.3, 41) * 0.6 + band(512, 60, 256, 42) * 0.4
Image.fromarray((np.clip(0.35 + 0.45 * g, 0, 1) * 255).astype(np.uint8)).save(os.path.join(OUT, 'grime.jpg'), quality=85)

# ---- Distant terrain colour (rocky hills), large soft variation ----
t = noise(512, 1.8, 51)
s = band(512, 30, 200, 52)
c = colorize(t * 0.7 + s * 0.3, (122, 102, 82), (176, 150, 118))
save_rgb(c, 'rock.jpg', 82)
print('baked to', os.path.abspath(OUT))
