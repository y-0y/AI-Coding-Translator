"""Generates the app icon from resources/icon-art.png: the character on a rounded-square lavender tile.

The artwork has the character over a lavender circle. The circle is keyed out and replaced by a square
tile in the same lavender (with a faint paper grain like the artwork); the tile's bottom edge crops the
character at the shoulders.

Usage: python scripts/make-icon.py   -> resources/icon.png (1024) and resources/icon.ico (16..256)
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage

SIZE = 1024
SS = 4  # supersampling for the tile's rounded corners
RADIUS = 0.225  # corner radius relative to the tile (macOS-style app icon)
# Square crop of the artwork (source pixels): just above the hair bun down to the shoulders.
CROP_LEFT, CROP_TOP, CROP_SIDE = 66, 18, 324

root = Path(__file__).resolve().parent.parent
art = np.asarray(Image.open(root / 'resources' / 'icon-art.png').convert('RGBA')).astype(float)
r, g, b, alpha = art[..., 0], art[..., 1], art[..., 2], art[..., 3]

# Lavender = clearly bluer than red and green, and not dark (dark pixels are the ink outline).
lum = 0.3 * r + 0.59 * g + 0.11 * b
lavender = (b - r > 14) & (b - g > 12) & (lum > 105) & (alpha > 0)
color = tuple(int(c) for c in np.median(art[lavender][:, :3], axis=0))

# The character: what is left, minus specks of paper texture (small islands) left in the circle.
keep = (alpha > 0) & ~lavender
labels, count = ndimage.label(keep)
sizes = ndimage.sum(keep, labels, range(1, count + 1))
keep &= np.isin(labels, 1 + np.flatnonzero(sizes >= 150))
char = art.copy()
char[..., 3] = np.where(keep, alpha, 0)
character = Image.fromarray(char.astype(np.uint8))
character = character.crop((CROP_LEFT, CROP_TOP, CROP_LEFT + CROP_SIDE, CROP_TOP + CROP_SIDE)).resize((SIZE, SIZE), Image.LANCZOS)

# Tile: flat lavender with a light grain (blurred noise, so it stays smooth at small sizes).
rng = np.random.default_rng(7)
grain = ndimage.gaussian_filter(rng.normal(0, 1, (SIZE, SIZE)), 1.2) * 9
tile = np.clip(np.array(color, float)[None, None, :] + grain[..., None], 0, 255).astype(np.uint8)
icon = Image.fromarray(tile).convert('RGBA')
icon.alpha_composite(character)

mask = Image.new('L', (SIZE * SS, SIZE * SS), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, SIZE * SS - 1, SIZE * SS - 1], radius=int(SIZE * SS * RADIUS), fill=255)
icon.putalpha(mask.resize((SIZE, SIZE), Image.LANCZOS))

out = root / 'resources'
icon.save(out / 'icon.png')
# Small sizes: sharpen a little after downscaling so the ink lines stay readable.
sizes_ico = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
icon.save(out / 'icon.ico', sizes=sizes_ico)
print('lavender', color, '->', out / 'icon.png', out / 'icon.ico')
