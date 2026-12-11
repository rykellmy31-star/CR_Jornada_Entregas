import csv,zipfile,io,json,collections,unicodedata,re
from pathlib import Path
def norm(s):return re.sub(r'[^a-z0-9]+',' ',unicodedata.normalize('NFKD',s.lower()).encode('ascii','ignore').decode()).strip()
with zipfile.ZipFile('/tmp/cnefe.zip') as z:
 name=next(n for n in z.namelist() if n.lower().endswith('.csv'))
 raw=z.read(name)
 try:s=raw.decode('utf-8-sig')
 except UnicodeDecodeError:s=raw.decode('latin1')
 reader=csv.DictReader(io.StringIO(s),delimiter=';')
 print('Fields:',reader.fieldnames)
 groups=collections.defaultdict(set); levels=collections.Counter(); mods=collections.Counter()
 for row in reader:
  p={k.strip().upper():str(v or '').strip() for k,v in row.items()}
  def val(*keys):return next((p[k] for k in keys if p.get(k)), '')
  street=' '.join(filter(None,[val('NOM_TIPO_SEGLOGR','NM_TIP_LOG','TIPO_LOGRADOURO'),val('NOM_TITULO_SEGLOGR','NM_TIT_LOG','TITULO_LOGRADOURO'),val('NOM_SEGLOGR','NM_LOG','NOME_LOGRADOURO')])).strip()
  number=val('NUM_ENDERECO','NR_ENDERECO','NUMERO','NU_ENDERECO')
  if not street or not re.fullmatch(r'[1-9][0-9]{0,5}',number):continue
  levels[val('NV_GEO_COORD')]+=1
  mod=val('DSC_MODIFICADOR','MODIFICADOR','NM_MODIFICADOR')
  mods[mod]+=1
  if mod and mod not in ('0','-','N/A','NULL','NA'):continue
  try:lat=float(val('LATITUDE','NU_LATITUDE').replace(',','.'));lng=float(val('LONGITUDE','NU_LONGITUDE').replace(',','.'))
  except ValueError:continue
  if not (-17.50<=lat<=-16.80 and -40.65<=lng<=-40.05):continue
  level=val('NV_GEO_COORD','NIVEL_GEOCODIFICACAO','CD_NIVEL_GEOCODIFICACAO')
  # Retain only actual address-level coordinates if the level is coded.
  if level and level not in ('1','2','01','02'):continue
  loc=val('DSC_LOCALIDADE','LOCALIDADE')
  groups[(street,loc)].add((int(number),round(lat,6),round(lng,6)))
 data=[{'street':k[0],'locality':k[1],'points':sorted(v)} for k,v in sorted(groups.items())]
 count=sum(len(g['points']) for g in data)
 print('levels:',levels,'modifiers:',mods.most_common(10))
 assert count>500,('Insufficient address points',count)
 print('levels:',levels,'modifiers:',mods.most_common(10))
 print('Streets:',len(data),'points:',count)
 for g in data:
  if 'bela vista' in norm(g['street']):
   print('Bela Vista:',g['street'],g['locality'],'count',len(g['points']),'935 exact',sum(p[0]==935 for p in g['points']),'nearest numeric differences',sorted({abs(p[0]-935) for p in g['points']})[:5])
 Path('public/maps/cnefe-itanhem.json').write_text(json.dumps({'source':'IBGE CNEFE 2022','municipality':'Itanhém BA 2916005','groups':data},ensure_ascii=False,separators=(',',':')))
