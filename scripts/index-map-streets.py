import gzip,json,collections,hashlib
from pathlib import Path
from pmtiles.reader import MmapSource,all_tiles
import mapbox_vector_tile
from shapely.geometry import shape,box,mapping
from shapely.ops import transform,unary_union,linemerge
from pyproj import Transformer
R=20037508.342789244
fwd=Transformer.from_crs(3857,4326,always_xy=True).transform
region=box(-40.65,-17.50,-40.05,-16.80)
groups=collections.defaultdict(list);attrs={};sample=[];keys=collections.Counter()
with open('public/maps/itanhem-regiao.pmtiles','rb') as f:
 for (z,x,y),raw in all_tiles(MmapSource(f)):
  if z!=15:continue
  layer=mapbox_vector_tile.decode(gzip.decompress(raw),default_options={'y_coord_down':True}).get('roads',{})
  extent=layer.get('extent',4096);scale=2*R/(2**z)
  for feat in layer.get('features',[]):
   p=feat['properties'];kind=p.get('pmap:kind',p.get('kind',''));detail=p.get('pmap:kind_detail',p.get('kind_detail',''))
   if kind not in ('major_road','minor_road','highway','path'):continue
   if detail in ('rail','railway','ferry','runway','taxiway','steps'):continue
   g=shape(feat['geometry'])
   if g.geom_type not in ('LineString','MultiLineString'):continue
   def conv(a,b,c=None):return fwd(-R+(x+a/extent)*scale,R-(y+b/extent)*scale)
   g=transform(conv,g).intersection(region)
   if g.is_empty or g.geom_type not in ('LineString','MultiLineString'):continue
   name=p.get('name:pt') or p.get('name') or p.get('pmap:name') or ''
   if len(sample)<5:sample.append({'id':feat.get('id'),'properties':p})
   for k in p:keys[k]+=1
   # Merge only a stable source feature id, when available; otherwise retain separate segments.
   osm=p.get('pmap:osm_id') or p.get('osm_id') or feat.get('id')
   key=str(osm)+':'+str(name)+':'+kind if osm else 'g:'+hashlib.sha1(g.wkb).hexdigest()[:20]
   groups[key].append(g);attrs[key]=(str(name),kind,detail)
features=[]
for k,geoms in groups.items():
 g=unary_union(geoms)
 if g.geom_type=='MultiLineString':g=linemerge(g)
 parts=[g] if g.geom_type=='LineString' else list(g.geoms) if g.geom_type=='MultiLineString' else []
 for i,part in enumerate(parts):
  if part.length<.000015:continue
  coords=[[round(a,6),round(b,6)] for a,b in part.simplify(.000002).coords]
  if len(set(map(tuple,coords)))<2:continue
  name,kind,detail=attrs[k]
  features.append({'type':'Feature','id':hashlib.sha1((k+':'+str(i)).encode()).hexdigest()[:20],'geometry':{'type':'LineString','coordinates':coords},'properties':{'name':name,'kind':kind,'detail':detail}})
assert len(features)>100
Path('public/maps/base-streets.geojson').write_text(json.dumps({'type':'FeatureCollection','features':features},ensure_ascii=False,separators=(',',':')))
print('INDEX',len(features),'named',sum(bool(f['properties']['name']) for f in features),'keys',keys,'sample',sample,flush=True)
print('Nova Olinda',[(f['id'],f['properties'],len(f['geometry']['coordinates'])) for f in features if 'Nova Olinda' in f['properties']['name']][:20])
