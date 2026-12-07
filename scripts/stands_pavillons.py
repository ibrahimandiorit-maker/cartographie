# Stands des pavillons d'après les plans détaillés du 4 décembre 2026 (un PDF par pavillon).
#
# Chaque PDF est recalé sur le plan général (pixels de zones.json) par une similitude
# (échelle, rotation, translation) trouvée en appariant ses étiquettes de surface (« 12 M2 »)
# avec celles du plan général : voir recalage_pavillons.json.
# Les cases de 100 m² ou moins sont des stands ; on les numérote ligne par ligne, avec un préfixe.
# Le Pavillon Orange garde la numérotation du plan général (le nouveau plan n'a plus de numéros) :
# seules les surfaces sont mises à jour.
#
# Usage : python stands_pavillons.py <dossier des PDF> <stands.json>   (nécessite PyMuPDF)
import json, math, re, sys, os
import pymupdf

ICI = os.path.dirname(os.path.abspath(__file__))
dossier, fichier_stands = sys.argv[1], sys.argv[2]
RECALAGE = json.load(open(os.path.join(ICI, 'recalage_pavillons.json')))

# clé du recalage → (zone, préfixe)
ZONES = {
    'vert': ('pavillon-vert', 'V'), 'nef': ('pavillon-nef', 'N'), 'esplanade_nef': ('esplanade-nef', 'E'),
    'senegal': ('pavillon-senegal', 'S'), 'tertiaire': ('pavillon-tertiaire', 'T'), 'brun': ('pavillon-brun', 'B'),
}

def etiquettes(chemin):
    """(surface, x, y) de chaque étiquette « N M2 » de la page, sans doublons."""
    w = pymupdf.open(chemin)[0].get_text('words')
    pts = []
    for i, t in enumerate(w):
        s = t[4]; nxt = w[i + 1][4] if i + 1 < len(w) else ''
        m = None
        if nxt.upper() == 'M2' and re.fullmatch(r'\d{1,4}', s): m = int(s)
        elif re.fullmatch(r'(\d{1,4})M2', s, re.I): m = int(re.match(r'\d+', s).group())
        if m is None: continue
        x = (t[0] + (w[i + 1][2] if nxt.upper() == 'M2' else t[2])) / 2; y = (t[1] + t[3]) / 2
        if any(math.hypot(x - a, y - b) < 1.0 and m == mm for mm, a, b in pts): continue
        pts.append((m, x, y))
    return pts

def vers_plan(r, x, y):
    k = complex(*r['k']); t = complex(*r['t']); w = complex(x, y)
    if r['miroir']: w = w.conjugate()
    z = k * w + t
    return z.real, z.imag

anciens = json.load(open(fichier_stands))
stands = []

# Pavillon Orange : numéros conservés, surfaces du nouveau plan (stand le plus proche, à moins de 8 px).
r = RECALAGE['orange']
neufs = [(m, *vers_plan(r, x, y)) for m, x, y in etiquettes(os.path.join(dossier, r['pdf'])) if 0 < m <= 100]
orange = [s for s in anciens if s['zone'] == 'pavillon-orange']
paires = sorted((math.hypot(s['x'] - a[1], s['y'] - a[2]), i, j) for i, s in enumerate(orange) for j, a in enumerate(neufs))
pris_o, pris_n = set(), set()
for d, i, j in paires:
    if d > 8: break
    if i in pris_o or j in pris_n: continue
    pris_o.add(i); pris_n.add(j)
    orange[i]['surface_m2'] = neufs[j][0]
stands += orange
print('pavillon-orange', len(orange), f'({len(pris_o)} surfaces mises à jour)', file=sys.stderr)

# Stands conservés tels quels (zones sans nouveau plan).
stands += [s for s in anciens if s['zone'] == 'chapiteau-italien']

for cle, (zone, prefixe) in ZONES.items():
    r = RECALAGE[cle]
    pts = [(m, *vers_plan(r, x, y)) for m, x, y in etiquettes(os.path.join(dossier, r['pdf'])) if 0 < m <= 100]
    pts.sort(key=lambda t: (round(t[2] / 7), t[1]))  # lignes de ~7 px, puis de gauche à droite
    for i, (m, x, y) in enumerate(pts, 1):
        stands.append({'id': f'{zone}-{i}', 'numero': f'{prefixe}{i}', 'zone': zone,
                       'x': round(x, 1), 'y': round(y, 1), 'surface_m2': m})
    print(zone, len(pts), file=sys.stderr)

print(len(stands), 'stands', file=sys.stderr)
with open(fichier_stands, 'w') as f:
    f.write(json.dumps(stands, ensure_ascii=False, indent=0).replace('{\n', '{').replace(',\n"', ', "').replace('\n}', '}') + '\n')
