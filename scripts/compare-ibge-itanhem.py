import gzip,json,math,collections,sys,unicodedata,re
from pathlib import Path
from pmtiles.reader import MmapSource,all_tiles
import mapbox_vector_tile
from shapely.geometry import shape, mapping, box
from shapely.ops import transform, unary_union
from shapely.strtree import STRtree
from pyproj import Transformer
bbox=(-40.65,-17.50,-40.05,-16.80)
fwd=Transformer.from_crs(4326,31984,always_xy=True).transform
inv=Transformer.from_crs(31984,4326,always_xy=True).transform
region=transform(fwd,box(*bbox))
roads=[]
road_names=[]
def norm(s):
 return re.sub(r'[^a-z0-9]+',' ',unicodedata.normalize('NFKD',str(s or '')).encode('ascii','ignore').decode().lower()).strip()
kinds=collections.Counter()
R=20037508.342789244
m2u=Transformer.from_crs(3857,31984,always_xy=True).transform
with open('public/maps/itanhem-regiao.pmtiles','rb') as f:
 for (z,x,y),raw in all_tiles(MmapSource(f)):
  if z!=15: continue
  tile=mapbox_vector_tile.decode(gzip.decompress(raw),default_options={'y_coord_down':True})
  layer=tile.get('roads',{})
  extent=layer.get('extent',4096)
  scale=2*R/(2**z)
  for feat in layer.get('features',[]):
   p=feat['properties']; kind=p.get('pmap:kind',p.get('kind','')); kinds[kind]+=1
   if kind in ('rail','railway','ferry','aerialway','runway','taxiway'):continue
   geom=shape(feat['geometry'])
   if geom.geom_type not in ('LineString','MultiLineString'):continue
   def conv(a,b,c=None):
    return m2u(-R+(x+a/extent)*scale,R-(y+b/extent)*scale)
   g=transform(conv,geom)
   if not g.is_empty and g.length>0:
    roads.append(g);road_names.append(p.get('name:pt') or p.get('name') or p.get('pmap:name'))
print('PMTiles roads:',len(roads),'kinds:',kinds,flush=True)
assert len(roads)>100,'Base de comparação vazia'
tree=STRtree(roads)
import zipfile,ijson
from shapely.geometry import Point
def normalize(s):
 s=norm(s)
 s=re.sub(r'^(r|rua|av|avenida|trav|travessa|praca|pc|estrada|rodovia|alameda|largo)\s+','',s)
 return s
def text(v):
 return str(v or '').strip()
def full_name(p):
 parts=[text(p.get(k)) for k in ('NM_TIP_LOG','NM_TIT_LOG','NM_LOG')]
 return ' '.join(x for x in parts if x).strip()
counts=collections.Counter(); labels=[]; gaps=[]; conflicts=[]; matched_names=set(); seen=set(); sample=[]
with zipfile.ZipFile('/tmp/ibge-ba.zip') as z:
 print('ZIP:',z.namelist()[:20],flush=True)
 files=[n for n in z.namelist() if n.lower().endswith(('.json','.geojson'))]
 assert files,'No GeoJSON'
 for fname in files:
  with z.open(fname) as fp:
   for feat in ijson.items(fp,'features.item',use_float=True):
    p={str(k).upper():v for k,v in feat.get('properties',{}).items()}
    if not sample:
     sample.append(p); print('Fields:',p,flush=True)
    mun=text(p.get('CD_MUN') or p.get('CD_MUNICIP') or p.get('CD_MUNICIPIO') or p.get('CD_SETOR') or p.get('CD_GEOCODI'))
    if not mun.startswith('2916005'):continue
    counts['municipal_faces']+=1
    if not feat.get('geometry'):continue
    name=full_name(p)
    if not name:
     name=text(p.get('NM_LOGRADOURO') or p.get('NM_LOG'))
    g=transform(fwd,shape(feat['geometry'])).intersection(region)
    if g.is_empty or g.geom_type not in ('LineString','MultiLineString') or g.length<12:continue
    counts['regional_faces']+=1
    if not name or not normalize(name) or any(t in norm(name) for t in ['sem nome','sem denominacao','nao identificado','nao informado','sem identificacao']):continue
    counts['named_faces']+=1
    close=tree.query(g.buffer(32))
    near=[int(i) for i in close if g.intersection(roads[int(i)].buffer(25)).length>=min(12,g.length*.35)]
    matched=unary_union([roads[i].buffer(25) for i in near]) if near else None
    fraction=g.intersection(matched).length/g.length if matched is not None else 0
    same=[i for i in near if normalize(road_names[i])==normalize(name)]
    named=[i for i in near if road_names[i] and normalize(road_names[i])]
    if same:
     counts['already_named']+=1;matched_names.add(normalize(name));continue
    if fraction>=.8 and named:
     counts['conflicts']+=1
     conflicts.append({'ibge_name':name,'osm_names':sorted(set(str(road_names[i]) for i in named)),'position':mapping(transform(inv,g.interpolate(.5,normalized=True)))})
     continue
    if fraction>=.8 and not named:
     counts['label_candidates']+=1
     point=g.interpolate(.5,normalized=True)
     # Put a supplemental label on nearest existing road, not on block-face offset.
     best=min(near,key=lambda i:roads[i].distance(point))
     point=roads[best].interpolate(roads[best].project(point))
     labels.append({'type':'Feature','geometry':mapping(transform(inv,point)),'properties':{'name':name,'source':'IBGE Censo 2022'}})
    elif fraction<=.25 and g.length>=35:
     counts['unmatched_faces']+=1
     # Faces are NOT road centerlines; retain as distinct reference layer only.
     gaps.append({'type':'Feature','geometry':mapping(transform(inv,g.simplify(1,preserve_topology=True))),'properties':{'name':name,'source':'IBGE Censo 2022','kind':'face_reference'}})
assert counts['municipal_faces']>100,dict(counts)
# Deduplicate nearby labels of the same normalized street name.
filtered=[]
for f in labels:
 pt=transform(fwd,shape(f['geometry']))
 if any(normalize(x['properties']['name'])==normalize(f['properties']['name']) and transform(fwd,shape(x['geometry'])).distance(pt)<85 for x in filtered):continue
 filtered.append(f)
counts['published_label_points']=len(filtered)
counts['unique_label_names']=len({normalize(f['properties']['name']) for f in filtered})
counts['unique_reference_names']=len({normalize(f['properties']['name']) for f in gaps})
report={'source':'IBGE Base de Faces de Logradouros Censo 2022','publication':'2024-06-07','municipality':'Itanhém BA 2916005','baseline':'Protomaps 2026-12-10','counts':dict(counts),'names':sorted({f['properties']['name'] for f in filtered}),'reference_names':sorted({f['properties']['name'] for f in gaps}),'conflicts':conflicts,'warning':'Faces de quadra são referências de endereçamento, não eixos de vias. Dados de 2022; não substituem nomes existentes nem são usados para roteamento.'}
print(json.dumps({k:v for k,v in report.items() if k!='conflicts'},ensure_ascii=False),flush=True)
for name,items in [('ibge-itanhem-labels',filtered),('ibge-itanhem-faces',gaps)]:
 Path('public/maps/'+name+'.geojson').write_text(json.dumps({'type':'FeatureCollection','features':items},ensure_ascii=False,separators=(',',':')))
Path('public/maps/ibge-itanhem-comparison.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
