import pymupdf, re, json, sys, math
p = pymupdf.open(sys.argv[1])[0]
w = p.get_text('words')
S = 2.35314; OY = 336.82
def pos(t): return ((t[0]+t[2])/2*S, (t[1]+t[3])/2*S-OY)
def inside(x,y): return 980<x<1320 and 380<y<710
found = {}
for i,t in enumerate(w):
    x,y = pos(t); h = round(t[3]-t[1],2)
    if not inside(x,y): continue
    s = t[4]; nxt = w[i+1][4] if i+1 < len(w) else ''
    if h not in (1.47, 2.21, 0.74): continue
    n = None
    if re.fullmatch(r'\d{1,3}', s) and nxt not in ('M2','m2'):
        n = int(s)
    elif re.fullmatch(r'(\d{1,3})12', s) and nxt == 'M2':
        n = int(s[:-2])
    if n and 1 <= n <= 187:
        found.setdefault(n, []).append((round(x,1), round(y,1), h))
# surfaces: tokens like 12/9/25/48/50/100 followed by M2
surf = []
for i,t in enumerate(w):
    x,y = pos(t)
    if not inside(x,y): continue
    nxt = w[i+1][4] if i+1 < len(w) else ''
    m = re.fullmatch(r'(?:\d{1,3})?(\d{1,3})', t[4])
    if nxt == 'M2' and re.fullmatch(r'\d{1,3}', t[4]):
        surf.append((int(t[4]), x, y))
    elif nxt == 'M2' and re.fullmatch(r'\d{1,3}12', t[4]):
        surf.append((12, x, y))
missing = [n for n in range(1,188) if n not in found]
dups = {n:v for n,v in found.items() if len(v)>1}
print('trouvés', len(found), 'manquants', missing, file=sys.stderr)
print('doublons', dups, file=sys.stderr)
stands = []
for n, v in sorted(found.items()):
    x, y, h = v[0]
    best = min(surf, key=lambda s: math.hypot(s[1]-x, s[2]-y)) if surf else None
    d = math.hypot(best[1]-x, best[2]-y) if best else 99
    stands.append({'numero': n, 'x': round(x,1), 'y': round(y,1), 'surface_m2': best[0] if best and d < 6 else None})
json.dump(stands, sys.stdout)
