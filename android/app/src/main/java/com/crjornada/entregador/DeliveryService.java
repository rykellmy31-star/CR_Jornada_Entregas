package com.crjornada.entregador;
import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.location.*;
import android.os.*;
import android.widget.Toast;
import org.json.*;
import java.util.concurrent.*;
public class DeliveryService extends Service {
 static volatile boolean running,appVisible,permissionInProgress; static volatile DeliveryService instance;
 static void refreshVisibility(){DeliveryService s=instance;if(s!=null)s.main.post(s::refreshBubble);}
 boolean online,known; FloatingBubble bubble; volatile RemoteConfig config=new RemoteConfig(null); int gpsCapture=15; boolean locationType; long gpsRetryAt,currentRequestAt; CancellationSignal currentRequest; JSONObject routePosition; long routeAttemptAt; String attemptKey="";
 void refreshBubble(){if((appVisible||permissionInProgress||(bubble!=null&&bubble.isDismissed()))&&display!=null&&display.overlay!=null)display.hide();if(bubble!=null)bubble.refresh(online,known,display!=null&&display.overlay!=null);}
 final Runnable visibilityLoop=new Runnable(){public void run(){if(stopped)return;if((appVisible||permissionInProgress||(bubble!=null&&bubble.isDismissed()))&&display!=null)display.hide();boolean local=appVisible&&!permissionInProgress;boolean needs=local||(known&&online)||SystemClock.elapsedRealtime()<activeUntil;if(needs!=tracking)gps(needs);else if(tracking)maintainGps();if(tracking&&display!=null)display.refreshRoute();refreshBubble();main.postDelayed(this,1500);}};
 final Handler main=new Handler(Looper.getMainLooper());
 final ScheduledExecutorService worker=Executors.newSingleThreadScheduledExecutor();
 final ExecutorService actions=Executors.newSingleThreadExecutor(); final java.util.concurrent.atomic.AtomicBoolean actionBusy=new java.util.concurrent.atomic.AtomicBoolean(); final ExecutorService routes=Executors.newSingleThreadExecutor(); final ExecutorService events=Executors.newSingleThreadExecutor(); final java.util.concurrent.atomic.AtomicBoolean eventQueued=new java.util.concurrent.atomic.AtomicBoolean();
 void requestRefresh(){if(stopped||!running||!eventQueued.compareAndSet(false,true))return;try{worker.execute(()->{try{refresh();}finally{eventQueued.set(false);}});}catch(Exception e){eventQueued.set(false);}}
 void listen(){String cursor="";while(!stopped){try{JSONObject signal=req("/api/courier/events?cursor="+java.net.URLEncoder.encode(cursor,"UTF-8"),"GET",null);String version=signal.optString("version");if(!version.isEmpty()&&!version.equals(cursor)){cursor=version;MainActivity.refreshVisible();requestRefresh();}else if(version.isEmpty())Thread.sleep(5000);}catch(SecurityException e){main.post(this::stopSelf);return;}catch(Exception e){try{Thread.sleep(5000);}catch(InterruptedException end){return;}}}}
 volatile String token=""; volatile boolean routePending; String routeKey=""; long routeAt; JSONObject routeInfo;  volatile Location latest; volatile boolean stopped; boolean tracking;
 Location sent; long sentAt; volatile long activeUntil; PowerManager.WakeLock deliveryWake; LocationManager lm; NotificationManager nm; OfferDisplay display;
 LocationListener listener=new LocationListener(){public void onLocationChanged(Location l){receiveFix(l);}public void onProviderEnabled(String s){gpsRetryAt=0;}public void onProviderDisabled(String s){gpsRetryAt=0;}public void onStatusChanged(String s,int i,Bundle b){}};
 public IBinder onBind(Intent i){return null;}
 final android.net.ConnectivityManager.NetworkCallback network=new android.net.ConnectivityManager.NetworkCallback(){
  @Override public void onAvailable(android.net.Network n){
   if(!running||stopped)return;
   requestRefresh();
   main.postDelayed(()->{if(!stopped){requestRefresh();MainActivity.refreshVisible();}},1500);
  }
 };
 public void onCreate(){super.onCreate();
  try{getSystemService(android.net.ConnectivityManager.class).registerDefaultNetworkCallback(network);}catch(RuntimeException ignored){}
  PowerManager power=(PowerManager)getSystemService(POWER_SERVICE);deliveryWake=power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"CRJornada:activeDelivery");deliveryWake.setReferenceCounted(false);lm=(LocationManager)getSystemService(LOCATION_SERVICE);nm=getSystemService(NotificationManager.class);nm.createNotificationChannel(new NotificationChannel("online","Entregador online",2));NotificationChannel n=new NotificationChannel("offers_v3","Ofertas de entrega — som e vibração",NotificationManager.IMPORTANCE_HIGH);n.setDescription("Alertas recorrentes de entregas disponíveis");n.enableVibration(false);n.setSound(null,null);n.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);nm.createNotificationChannel(n);display=new OfferDisplay(this);bubble=new FloatingBubble(this);instance=this;main.post(visibilityLoop);}
 boolean fresh(Location l,long limit){if(l==null||!l.hasAccuracy()||l.getAccuracy()<0||l.getAccuracy()>200||!Double.isFinite(l.getLatitude())||!Double.isFinite(l.getLongitude())||Math.abs(l.getLatitude())>90||Math.abs(l.getLongitude())>180)return false;long age=SystemClock.elapsedRealtime()-l.getElapsedRealtimeNanos()/1000000L;return age>=0&&age<=limit;}
 void receiveFix(Location l){if(!tracking||stopped||!fresh(l,45000))return;Location old=latest;if(fresh(old,15000)&&l.getElapsedRealtimeNanos()<old.getElapsedRealtimeNanos())return;if(fresh(old,10000)&&l.getAccuracy()>old.getAccuracy()*2&&l.getAccuracy()-old.getAccuracy()>30)return;latest=l;if(display!=null)display.refreshRoute();}
 boolean permitted(){return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==0||checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)==0;}
 PendingIntent launch(){return PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);}
 Notification ongoing(String s){return new Notification.Builder(this,"online").setSmallIcon(R.drawable.ic_launcher).setContentTitle("CR Jornada Motorista").setContentText(s).setContentIntent(launch()).setOngoing(true).build();}
 public int onStartCommand(Intent i,int f,int id){if(i==null||i.getStringExtra("token")==null){stopSelf();return START_NOT_STICKY;}String next=i.getStringExtra("token");if(running&&!token.equals(next)){stopSelf();return START_NOT_STICKY;}token=next;try{if(Build.VERSION.SDK_INT>=34){locationType=permitted();startForeground(1,ongoing("Verificando entregas"),ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE|(locationType?ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION:0));}else if(Build.VERSION.SDK_INT>=29){locationType=permitted();startForeground(1,ongoing("Verificando entregas"),locationType?ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION:0);}else startForeground(1,ongoing("Verificando entregas"));}catch(Exception e){stopSelf();return START_NOT_STICKY;}if(!running){running=true;worker.execute(this::cycle);events.execute(this::listen);}return START_NOT_STICKY;}
 void ensureLocationType(){if(stopped||!appVisible||!permitted()||locationType||Build.VERSION.SDK_INT<29)return;try{int type=ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;if(Build.VERSION.SDK_INT>=34)type|=ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE;startForeground(1,ongoing("Verificando entregas"),type);locationType=true;gpsRetryAt=0;}catch(Exception ignored){}}
 JSONObject req(String p,String m,JSONObject b)throws Exception{return Api.request(token,p,m,b);}
 void updateWake(boolean active){if(deliveryWake==null)return;try{if(active)deliveryWake.acquire(120000L);else if(deliveryWake.isHeld())deliveryWake.release();}catch(RuntimeException ignored){}}
 void cycle(){if(stopped)return;int delay=refresh();if(!stopped)try{worker.schedule(this::cycle,delay,TimeUnit.SECONDS);}catch(Exception ignored){}}
 int refresh(){if(stopped)return 45;int delay=8;try{JSONObject state=req("/api/courier/native-state","GET",null);boolean online=state.optBoolean("available"),active=state.optInt("active_count")>0; JSONObject prefs=state.optJSONObject("native_config");if(prefs!=null)config=new RemoteConfig(prefs);
 activeUntil=active?SystemClock.elapsedRealtime()+120000L:0;updateWake(active);
 if(!online&&!active)delay=45;
 main.post(()->{this.online=online;known=true;gps(online||active||appVisible);nm.notify(1,ongoing(active?"Localização durante a entrega":online?"Online — aguardando entregas":"Offline — sem receber ofertas"));refreshBubble();});
 if(active){delay=Math.max(5,Math.min(10,config.moving));Location l=latest;long now=SystemClock.elapsedRealtime();if(fresh(l,30000)&&(sent==null||l.getElapsedRealtimeNanos()>sent.getElapsedRealtimeNanos())&&(sent==null||now-sentAt>=config.stopped*1000L||(now-sentAt>=config.moving*1000L&&sent.distanceTo(l)>=15))){try{JSONObject ack=req("/api/courier/location","POST",new JSONObject().put("lat",l.getLatitude()).put("lng",l.getLongitude()).put("accuracy",l.getAccuracy()));if(ack.optBoolean("stored",true)){sent=l;sentAt=now;}}
  catch(SecurityException denied){throw denied;}
  catch(Exception transientFailure){delay=5;} // Keep only the newest fix. Offer alerts still run.
 }}
 else if(sent!=null){req("/api/courier/location","DELETE",null);sent=null;}
 JSONArray offers=online&&state.optBoolean("alerts",true)?req("/api/courier/native-offers","GET",null).optJSONArray("offers"):null;main.post(()->{if(!actionBusy.get())display.show(offers,Math.max(0,state.optInt("active_count")));refreshBubble();});
 }catch(SecurityException e){main.post(this::stopSelf);return 45;}catch(Exception e){final boolean keep=SystemClock.elapsedRealtime()<activeUntil;if(!keep)updateWake(false);else delay=5;main.post(()->{display.clear();if(!keep&&!appVisible)gps(false);known=false;refreshBubble();});}return delay;}
 void gps(boolean on){
  on=on&&!stopped;
  if(!on){tracking=false;latest=null;gpsRetryAt=0;if(currentRequest!=null){currentRequest.cancel();currentRequest=null;}try{lm.removeUpdates(listener);}catch(Exception ignored){}return;}
  if(!tracking){tracking=true;gpsRetryAt=0;}
  maintainGps();
 }
 void maintainGps(){
  if(!tracking||stopped||!permitted())return;
  if(Build.VERSION.SDK_INT>=29&&!locationType){ensureLocationType();if(!locationType)return;}
  long now=SystemClock.elapsedRealtime();
  boolean delivering=now<activeUntil;
  int target=delivering?Math.min(config.capture,config.moving):appVisible?config.capture:30;
  if(target!=gpsCapture){gpsCapture=target;gpsRetryAt=0;}
  if(gpsRetryAt==0||now-gpsRetryAt>=30000){
   gpsRetryAt=now;try{lm.removeUpdates(listener);}catch(Exception ignored){}
   for(String provider:new String[]{LocationManager.GPS_PROVIDER,LocationManager.NETWORK_PROVIDER,"fused"}){
    try{if(!lm.isProviderEnabled(provider))continue;if(provider.equals(LocationManager.GPS_PROVIDER)&&checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=0)continue;
     Location cached=lm.getLastKnownLocation(provider);if(fresh(cached,30000))receiveFix(cached);
     // A zero distance threshold refreshes timestamps even when the rider is stationary.
     lm.requestLocationUpdates(provider,gpsCapture*1000L,0f,listener,Looper.getMainLooper());
    }catch(Exception ignored){}
   }
  }
  if(Build.VERSION.SDK_INT>=30&&!fresh(latest,Math.max(20000,gpsCapture*1500))&&now-currentRequestAt>=12000){
   currentRequestAt=now;if(currentRequest!=null)currentRequest.cancel();currentRequest=new CancellationSignal();final CancellationSignal signal=currentRequest;
   for(String provider:new String[]{"fused",LocationManager.GPS_PROVIDER,LocationManager.NETWORK_PROVIDER}){
    try{if(!lm.isProviderEnabled(provider))continue;if(provider.equals(LocationManager.GPS_PROVIDER)&&checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=0)continue;
     lm.getCurrentLocation(provider,signal,getMainExecutor(),l->{if(currentRequest==signal&&l!=null)receiveFix(l);});
    }catch(Exception ignored){}
   }
  }
 }
 String gpsStatus(){if(!permitted())return "Permita a localização precisa do aplicativo nos ajustes do Android.";try{if(Build.VERSION.SDK_INT>=28&&!lm.isLocationEnabled())return "Ative a localização do celular.";}catch(Exception ignored){}return "Obtendo localização atual…";}
 JSONObject position(){try{Location l=latest;if(!permitted()||!fresh(l,45000))return new JSONObject();long age=SystemClock.elapsedRealtime()-l.getElapsedRealtimeNanos()/1000000L;return new JSONObject().put("lat",l.getLatitude()).put("lng",l.getLongitude()).put("accuracy",l.getAccuracy()).put("at",System.currentTimeMillis()-age);}catch(Exception e){return new JSONObject();}}
 boolean samePosition(JSONObject a,JSONObject b){if(a==null||b==null||a.has("lat")!=b.has("lat"))return false;if(!a.has("lat"))return true;float[] distance=new float[1];Location.distanceBetween(a.optDouble("lat"),a.optDouble("lng"),b.optDouble("lat"),b.optDouble("lng"),distance);return distance[0]<25;}
 void preview(JSONObject offer,String key){
  if(stopped||routePending)return;JSONObject pos=position();long now=SystemClock.elapsedRealtime();boolean matching=key.equals(routeKey)&&samePosition(pos,routePosition);
  if(matching&&routeInfo!=null&&now-routeAt<(routeInfo.optJSONObject("total")==null?10000:30000)){display.routeDetails(key,routeInfo);return;}
  if(key.equals(attemptKey)&&now-routeAttemptAt<5000)return;routeAttemptAt=now;attemptKey=key;routePending=true;
  try{routes.execute(()->{JSONObject result=null;try{result=req("/api/courier/deliveries/"+offer.optLong("id")+"/route-preview","POST",pos);}catch(Exception ignored){}final JSONObject r=result;main.post(()->{routePending=false;if(stopped)return;routeKey=key;routeAt=SystemClock.elapsedRealtime();routeInfo=r;routePosition=pos;display.routeDetails(key,r);if(!samePosition(pos,position())&&display!=null)display.refreshRoute();});});}catch(Exception e){routePending=false;}
 }
 void decline(JSONObject offer){performAction(offer,false);}
 void accept(JSONObject offer){performAction(offer,true);}
 void performAction(JSONObject offer,boolean accept){
  if(stopped||!actionBusy.compareAndSet(false,true))return;
  final String key=offer.optLong("id")+":"+offer.optDouble("courier_pay");display.dismissed=key;display.clear();
  Toast.makeText(this,accept?"Confirmando aceite…":"Recusando oferta…",Toast.LENGTH_SHORT).show();
  try{actions.execute(()->{boolean ok=false;try{JSONObject body=accept?new JSONObject().put("expected_pay",offer.optDouble("courier_pay",0)):new JSONObject();req("/api/courier/deliveries/"+offer.optLong("id")+(accept?"/accept":"/decline"),"POST",body);ok=true;}catch(Exception ignored){}
   final boolean success=ok;main.post(()->{actionBusy.set(false);if(stopped)return;if(!success)display.dismissed="";display.clear();Toast.makeText(this,success?(accept?"Entrega aceita":"Oferta recusada"):"Não foi possível confirmar. Atualizando ofertas…",Toast.LENGTH_SHORT).show();MainActivity.refreshVisible();if(success&&accept)try{launch().send();}catch(Exception ignored){}requestRefresh();});
  });}catch(Exception e){actionBusy.set(false);display.dismissed="";requestRefresh();}
 }
 public void onDestroy(){stopped=true;try{getSystemService(android.net.ConnectivityManager.class).unregisterNetworkCallback(network);}catch(RuntimeException ignored){}running=false;updateWake(false);gps(false);display.clear();main.removeCallbacks(visibilityLoop);if(bubble!=null)bubble.hide();if(instance==this)instance=null;worker.shutdownNow();events.shutdownNow();routes.shutdownNow();actions.shutdownNow();super.onDestroy();}
}