# PBS Monitor marks for the built-in themes, all with the same
# drive-with-refresh glyph:
#   bogerpass: BogerPass stamp ring (geometry taken unchanged from the brand
#              assets) around the glyph
#   neutral:   rounded tile in the accent colour with the glyph on top
# Usage: python3 scripts/make-icons.py web/public/themes
#   Rewrites logo-light.svg, logo-dark.svg and favicon.svg of both themes.
# Raster files (favicon-32.png, favicon.ico with 16/32/48 px, apple-touch-icon.png
#   180 px on #FBF8F7) were rendered from these SVGs with headless Chrome and
#   packed into the ICO as PNG entries; see README "Icons".
import math, re, sys, os
pub = sys.argv[1]
# Stamp ring from the BogerPass brand assets (icon: r 25, stroke 5;
# favicon: r 27, stroke 6.5). Kept verbatim, only the inner glyph is ours.
RING_ICON = ['M 52.148 46.800 A 25.0 25.0 0 0 1 20.806 54.354', 'M 19.727 53.780 A 25.0 25.0 0 0 1 9.056 22.071', 'M 10.050 20.033 A 25.0 25.0 0 0 1 43.116 9.607', 'M 44.349 10.263 A 25.0 25.0 0 0 1 53.270 45.137']
RING_FAV = ['M 53.981 47.679 A 27.0 27.0 0 0 1 19.700 56.036', 'M 18.951 55.638 A 27.0 27.0 0 0 1 7.392 20.889', 'M 8.094 19.449 A 27.0 27.0 0 0 1 44.258 7.943', 'M 45.090 8.385 A 27.0 27.0 0 0 1 54.772 46.507']

def glyph(scale, sw, color, led=True):
    """Drive with refresh arrow, designed on the 64 grid around (32, 31)."""
    c = 32
    def P(x, y):
        return (c + (x - c) * scale, c + (y - c) * scale)
    def f(v): return f"{v:.2f}"
    def pt(x, y):
        a, b = P(x, y); return f"{f(a)} {f(b)}"
    out = []
    top, mid, bot = 18.6, 34.4, 43.4
    out.append(f'<path d="M {pt(20.8,mid)} L {pt(23.4,21.0)} Q {pt(23.9,top)} {pt(26.2,top)} L {pt(37.8,top)} Q {pt(40.1,top)} {pt(40.6,21.0)} L {pt(43.2,mid)}" fill="none" stroke="{color}" stroke-width="{f(sw)}" stroke-linecap="round" stroke-linejoin="round"/>')
    x, y = P(19.6, mid); w, h, r = 24.8 * scale, (bot - mid) * scale, 3.4 * scale
    out.append(f'<rect x="{f(x)}" y="{f(y)}" width="{f(w)}" height="{f(h)}" rx="{f(r)}" fill="none" stroke="{color}" stroke-width="{f(sw)}"/>')
    if led:
        cx, cy = P(38.4, (mid + bot) / 2)
        out.append(f'<circle cx="{f(cx)}" cy="{f(cy)}" r="{f(1.7*scale)}" fill="{color}"/>')
    # refresh arrow: ~280° arc, open at the top right, arrowhead on that end
    cx, cy, rr = 32.0, 26.9, 4.3
    a0, a1 = math.radians(-50), math.radians(-50 - 280)   # counter-clockwise on screen
    sx, sy = cx + rr * math.cos(a0), cy + rr * math.sin(a0)
    ex, ey = cx + rr * math.cos(a1), cy + rr * math.sin(a1)
    out.append(f'<path d="M {pt(sx,sy)} A {f(rr*scale)} {f(rr*scale)} 0 1 0 {pt(ex,ey)}" fill="none" stroke="{color}" stroke-width="{f(sw)}" stroke-linecap="round"/>')
    # arrowhead at the start point, pointing along the clockwise tangent (up/right)
    tx, ty = -math.sin(a0), math.cos(a0)
    nx, ny = -ty, tx
    L, W = 3.0, 2.5
    tip = (sx + tx * L, sy + ty * L)
    b1 = (sx + nx * W, sy + ny * W)
    b2 = (sx - nx * W, sy - ny * W)
    out.append(f'<path d="M {pt(*tip)} L {pt(*b1)} L {pt(*b2)} Z" fill="{color}" stroke="{color}" stroke-width="{f(sw*0.4)}" stroke-linejoin="round"/>')
    return out

def svg(ring, ring_color, ring_w, g, label="PBS Monitor"):
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="{label}">']
    parts += [f'  <path d="{d}" fill="none" stroke="{ring_color}" stroke-width="{ring_w}" stroke-linecap="round"/>' for d in ring]
    parts += ['  ' + p for p in g]
    parts.append('</svg>')
    return '\n'.join(parts) + '\n'

bp = os.path.join(pub, 'bogerpass')
open(os.path.join(bp, 'logo-light.svg'), 'w').write(svg(RING_ICON, '#A05A6C', '5.000', glyph(1.0, 2.6, '#3A3238')))
open(os.path.join(bp, 'logo-dark.svg'), 'w').write(svg(RING_ICON, '#D9A6B0', '5.000', glyph(1.0, 2.6, '#F2ECEE')))
# favicon: single colour, larger glyph and heavier strokes for 16 px
open(os.path.join(bp, 'favicon.svg'), 'w').write(svg(RING_FAV, '#A05A6C', '6.500', glyph(1.1, 3.6, '#A05A6C', led=True)))

def tile(fill, g, label="PBS Monitor"):
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="{label}">',
             f'  <rect x="4" y="4" width="56" height="56" rx="14" fill="{fill}"/>']
    parts += ['  ' + p for p in g]
    parts.append('</svg>')
    return '\n'.join(parts) + '\n'

nt = os.path.join(pub, 'neutral')
open(os.path.join(nt, 'logo-light.svg'), 'w').write(tile('#1F5FBF', glyph(1.25, 3.0, '#FFFFFF')))
open(os.path.join(nt, 'logo-dark.svg'), 'w').write(tile('#7FB0F5', glyph(1.25, 3.0, '#0F1216')))
open(os.path.join(nt, 'favicon.svg'), 'w').write(tile('#1F5FBF', glyph(1.35, 3.8, '#FFFFFF')))
print('ok')
