# Ajoute aux stands du Pavillon Orange (numérotés sur le plan) ceux des autres zones :
# leurs cases portent seulement une surface (« 12 M2 »), on les numérote nous-mêmes,
# ligne par ligne, avec un préfixe par zone.
import pymupdf, re, json, sys, math
p = pymupdf.open('plan/plan.pdf')[0]
w = p.get_text('words')
S = 2.35314; OY = 336.82
zfile, sfile = sys.argv[1], sys.argv[2]
zones = json.load(open(zfile))['zones']
stands = [s for s in json.load(open(sfile)) if s['zone'] == 'pavillon-orange']
PREFIXES = {
    'aires-sud': 'A', 'pavillon-senegal': 'S', 'pavillon-tertiaire': 'T',
    'chapiteau-italien': 'C', 'galerie-est': 'G', 'pavillon-brun': 'B',
}
def pip(x, y, poly):
    c = False; n = len(poly)
    for i in range(n):
        x1,y1 = poly[i]; x2,y2 = poly[(i+1)%n]
        if (y1 > y) != (y2 > y) and x < (x2-x1)*(y-y1)/(y2-y1)+x1: c = not c
    return c
pts = []
for i,t in enumerate(w):
    s = t[4]; nxt = w[i+1][4] if i+1 < len(w) else ''
    m = None
    if nxt.upper() == 'M2' and re.fullmatch(r'\d{1,3}', s): m = int(s)
    elif re.fullmatch(r'(\d{1,3})M2', s, re.I): m = int(re.match(r'\d+', s).group())
    if m is None or m > 100: continue
    x = (t[0]+t[2])/2*S; y = (t[1]+t[3])/2*S-OY
    if any(math.hypot(x-a, y-b) < 1.5 for _,a,b in pts): continue
    pts.append((m, x, y))
par = {}
for m,x,y in pts:
    z = next((z['id'] for z in zones if z.get('forme') and pip(x,y,z['forme'])), None)
    if z in PREFIXES:
        par.setdefault(z, []).append((m, x, y))
for zid, lst in par.items():
    lst.sort(key=lambda t: (round(t[2] / 7), t[1]))  # lignes de ~7 px, puis de gauche à droite
    for i, (m, x, y) in enumerate(lst, 1):
        num = f"{PREFIXES[zid]}{i}"
        stands.append({'id': f"{zid}-{i}", 'numero': num, 'zone': zid, 'x': round(x,1), 'y': round(y,1), 'surface_m2': m})
    print(zid, len(lst), file=sys.stderr)
print(json.dumps(stands, ensure_ascii=False, indent=0).replace('{\n', '{').replace(',\n"', ', "').replace('\n}', '}'))
