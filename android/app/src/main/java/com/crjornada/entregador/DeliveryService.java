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
 static volatile boolean running,appVisible; static volatile DeliveryService instance;
 static void refreshVisibility(){DeliveryService s=instance;if(s!=null)s.main.post(s::refreshBubble);}
 boolean online,known; FloatingBubble bubble;
 void refreshBubble(){if(bubble!=null)bubble.refresh(online,known,display!=null&&display.overlay!=null);}
 final Runnable visibilityLoop=new Runnable(){public void run(){if(stopped)return;if(appVisible&&display!=null)display.hide();refreshBubble();main.postDelayed(this,1500);}};
 final Handler main=new Handler(Looper.getMainLooper());
 final ScheduledExecutorService worker=Executors.newSingleThreadScheduledExecutor();
 final ExecutorService events=Executors.newSingleThreadExecutor(); final java.util.concurrent.atomic.AtomicBoolean eventQueued=new java.util.concurrent.atomic.AtomicBoolean();
 void requestRefresh(){if(stopped||!running||!eventQueued.compareAndSet(false,true))return;try{worker.execute(()->{try{refresh();}finally{eventQueued.set(false);}});}catch(Exception e){eventQueued.set(false);}}
 void listen(){String cursor="";while(!stopped){try{JSONObject signal=req("/api/courier/events?cursor="+java.net.URLEncoder.encode(cursor,"UTF-8"),"GET",null);String version=signal.optString("version");if(!version.isEmpty()&&!version.equals(cursor)){cursor=version;requestRefresh();}else if(version.isEmpty())Thread.sleep(5000);}catch(SecurityException e){main.post(this::stopSelf);return;}catch(Exception e){try{Thread.sleep(5000);}catch(InterruptedException end){return;}}}}
 volatile String token=""; volatile Location latest; volatile boolean stopped; boolean tracking;
 Location sent; long sentAt; LocationManager lm; NotificationManager nm; OfferDisplay display;
 LocationListener listener=new LocationListener(){public void onLocationChanged(Location l){if(l.hasAccuracy()&&l.getAccuracy()<=200)latest=l;}public void onProviderEnabled(String s){}public void onProviderDisabled(String s){}public void onStatusChanged(String s,int i,Bundle b){}};
 public IBinder onBind(Intent i){return null;}
 public void onCreate(){super.onCreate();lm=(LocationManager)getSystemService(LOCATION_SERVICE);nm=getSystemService(NotificationManager.class);nm.createNotificationChannel(new NotificationChannel("online","Entregador online",2));NotificationChannel n=new NotificationChannel("offers_v3","Ofertas de entrega — som e vibração",NotificationManager.IMPORTANCE_HIGH);n.setDescription("Alertas recorrentes de entregas disponíveis");n.enableVibration(false);n.setSound(null,null);n.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);nm.createNotificationChannel(n);display=new OfferDisplay(this);bubble=new FloatingBubble(this);instance=this;main.post(visibilityLoop);}
 boolean permitted(){return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==0||checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)==0;}
 PendingIntent launch(){return PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);}
 Notification ongoing(String s){return new Notification.Builder(this,"online").setSmallIcon(R.drawable.ic_launcher).setContentTitle("CR Jornada Entregador").setContentText(s).setContentIntent(launch()).setOngoing(true).build();}
 public int onStartCommand(Intent i,int f,int id){if(i==null||i.getStringExtra("token")==null){stopSelf();return START_NOT_STICKY;}String next=i.getStringExtra("token");if(running&&!token.equals(next)){stopSelf();return START_NOT_STICKY;}token=next;try{if(Build.VERSION.SDK_INT>=34)startForeground(1,ongoing("Verificando entregas"),ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE|(permitted()?ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION:0));else startForeground(1,ongoing("Verificando entregas"));}catch(Exception e){stopSelf();return START_NOT_STICKY;}if(!running){running=true;worker.execute(this::cycle);events.execute(this::listen);}return START_NOT_STICKY;}
 JSONObject req(String p,String m,JSONObject b)throws Exception{return Api.request(token,p,m,b);}
 void cycle(){if(stopped)return;int delay=refresh();if(!stopped)try{worker.schedule(this::cycle,delay,TimeUnit.SECONDS);}catch(Exception ignored){}}
 int refresh(){if(stopped)return 45;int delay=20;try{JSONObject state=req("/api/courier/native-state","GET",null);boolean online=state.optBoolean("available"),active=state.optInt("active_count")>0;
 if(!online&&!active)delay=45;
 main.post(()->{this.online=online;known=true;gps(active);nm.notify(1,ongoing(active?"Localização durante a entrega":online?"Online — aguardando entregas":"Offline — sem receber ofertas"));refreshBubble();});
 if(active){delay=10;Location l=latest;long now=SystemClock.elapsedRealtime();if(l!=null&&now-l.getElapsedRealtimeNanos()/1000000L<60000&&(sent==null||now-sentAt>=30000||(now-sentAt>=10000&&sent.distanceTo(l)>=15))){req("/api/courier/location","POST",new JSONObject().put("lat",l.getLatitude()).put("lng",l.getLongitude()).put("accuracy",l.getAccuracy()));sent=l;sentAt=now;}}
 else if(sent!=null){req("/api/courier/location","DELETE",null);sent=null;}
 JSONArray offers=online&&state.optBoolean("alerts",true)?req("/api/courier/native-offers","GET",null).optJSONArray("offers"):null;main.post(()->{display.show(offers);refreshBubble();});
 }catch(SecurityException e){main.post(this::stopSelf);return 45;}catch(Exception e){main.post(()->{display.clear();gps(false);known=false;refreshBubble();});}return delay;}
 void gps(boolean on){on=on&&permitted()&&!stopped;if(on==tracking)return;tracking=on;if(!on){try{lm.removeUpdates(listener);}catch(Exception ignored){}latest=null;return;}try{if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==0&&lm.isProviderEnabled("gps"))lm.requestLocationUpdates("gps",10000,10,listener,Looper.getMainLooper());if(lm.isProviderEnabled("network"))lm.requestLocationUpdates("network",15000,20,listener,Looper.getMainLooper());}catch(Exception ignored){}}
 void accept(JSONObject d){try{worker.execute(()->{try{req("/api/courier/deliveries/"+d.optLong("id")+"/accept","POST",new JSONObject().put("expected_pay",d.optDouble("courier_pay",0)));main.post(()->{display.clear();Toast.makeText(this,"Entrega aceita",1).show();});}catch(Exception e){main.post(()->{display.clear();Toast.makeText(this,"Oferta indisponível ou alterada",1).show();});}});}catch(Exception ignored){}}
 public void onDestroy(){stopped=true;running=false;gps(false);display.clear();main.removeCallbacks(visibilityLoop);if(bubble!=null)bubble.hide();if(instance==this)instance=null;worker.shutdownNow();events.shutdownNow();super.onDestroy();}
}