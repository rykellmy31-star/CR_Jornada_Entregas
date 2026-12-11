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
source=json.load(open('/tmp/overture-roads.geojson'))
out=[]; labels=[]; counts=collections.Counter(); sources=collections.Counter(); seen=set()
classes={'motorway','trunk','primary','secondary','tertiary','unclassified','residential','living_street','service','road','track'}
for feat in source['features']:
 p=feat.get('properties',{}); cls=p.get('class')
 if p.get('subtype')!='road' or cls not in classes:continue
 counts['overture_road_segments']+=1
 if not feat.get('geometry'):continue
 g=transform(fwd,shape(feat['geometry'])).intersection(region)
 if g.geom_type not in ('LineString','MultiLineString') or g.is_empty or g.length<50:continue
 close=tree.query(g.buffer(25))
 coverage=unary_union([roads[int(i)].buffer(22) for i in close]) if len(close) else None
 missing=g.difference(coverage) if coverage is not None else g
 names=p.get('names') or {}; name=names.get('primary') if isinstance(names,dict) else None
 if name and g.length>=65:
  counts['named_overture_segments']+=1
  near=[int(i) for i in close if g.intersection(roads[int(i)].buffer(12)).length>=min(25,g.length*.25)]
  matched=unary_union([roads[i].buffer(12) for i in near]) if near else None
  existing={norm(road_names[i]) for i in near if road_names[i]}
  if matched is not None and g.intersection(matched).length/g.length>=.85:
   if norm(name) in existing:counts['matching_named_segments']+=1
   elif existing:counts['conflicting_named_segments']+=1
   else:
    counts['supplemental_named_segments']+=1
    labels.append({'type':'Feature','geometry':mapping(transform(inv,g.interpolate(.5,normalized=True))),'properties':{'name':name,'class':cls}})
 # A narrower second pass: substantial gaps only, not tiny centerline offsets.
 if missing.length<50 or missing.length/g.length<.75:
  strict=unary_union([roads[int(i)].buffer(12) for i in close]) if len(close) else None
  missing=g.difference(strict) if strict is not None else g
  if missing.length<70 or missing.length/g.length<.80:continue
 # Conservative: keep most-unmatched complete segments, flag as supplemental.
 key=feat.get('id') or p.get('id') or g.wkb_hex
 if key in seen:continue
 seen.add(key)
 names=p.get('names') or {}; name=names.get('primary') if isinstance(names,dict) else None
 ds=sorted({str(s.get('dataset')) for s in (p.get('sources') or []) if isinstance(s,dict) and s.get('dataset')})
 for d in ds:sources[d]+=1
 counts['additional_candidates']+=1
 if name:counts['named_candidates']+=1
 counts['additional_metres']+=round(g.length)
 out.append({'type':'Feature','id':str(key),'geometry':mapping(transform(inv,g.simplify(1,preserve_topology=True))),'properties':{'name':name,'class':cls,'sources':ds,'missing_ratio':round(missing.length/g.length,2)}})
assert counts['overture_road_segments']>100,'Overture sem cobertura'
release=Path('/tmp/overture-release.txt').read_text().strip()
report={'release':release,'baseline':'Protomaps 2026-12-10','bbox':bbox,'comparison':{'buffer_m':22,'minimum_length_m':50,'minimum_unmatched_fraction':.75,'secondary_buffer_m':12,'secondary_minimum_length_m':70,'secondary_unmatched_fraction':.80,'baseline_tile_features':len(roads)},'counts':dict(counts),'sources':dict(sources),'license':'ODbL-1.0','attribution':'© OpenStreetMap contributors, Overture Maps Foundation; data from TomTom where identified','warning':'Candidatos geometricamente distintos; não verificados em campo. Não utilizados para roteamento.'}
print(json.dumps(report,ensure_ascii=False),flush=True)
Path('public/maps/overture-roads.geojson').write_text(json.dumps({'type':'FeatureCollection','features':out},ensure_ascii=False,separators=(',',':')))
Path('public/maps/overture-labels.geojson').write_text(json.dumps({'type':'FeatureCollection','features':labels},ensure_ascii=False,separators=(',',':')))
Path('public/maps/overture-comparison.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
