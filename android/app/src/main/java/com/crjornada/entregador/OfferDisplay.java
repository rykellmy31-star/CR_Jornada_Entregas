package com.crjornada.entregador;
import android.app.*;
import android.content.*;
import android.graphics.*;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.widget.*;
import org.json.*;
final class OfferDisplay {
 final DeliveryService svc; final WindowManager wm; final NotificationManager nm; final OfferAlarm alarm;
 View overlay; TextView routeText; JSONObject shownOffer; String shown="",dismissed="",notified=""; long noticeAt; static final long REMINDER_MS=30000;
 OfferDisplay(DeliveryService s){svc=s;wm=(WindowManager)s.getSystemService(Context.WINDOW_SERVICE);nm=s.getSystemService(NotificationManager.class);alarm=new OfferAlarm(s);}
 String money(double v){return String.format(new java.util.Locale("pt","BR"),"R$ %.2f",v);}
 void hide(){if(overlay!=null){try{wm.removeView(overlay);}catch(Exception ignored){}overlay=null;}routeText=null;shownOffer=null;shown="";}
 void clear(){alarm.stop();hide();nm.cancel(2);svc.refreshBubble();}
 // Acorda brevemente a tela, sem desbloquear ou abrir atividade por cima da proteção.
 @SuppressWarnings("deprecation") void wakeScreen(){try{if(!svc.getSharedPreferences("native_alerts",0).getBoolean("wake_screen",false))return;PowerManager pm=svc.getSystemService(PowerManager.class);if(pm==null||pm.isInteractive())return;PowerManager.WakeLock wake=pm.newWakeLock(PowerManager.SCREEN_DIM_WAKE_LOCK|PowerManager.ACQUIRE_CAUSES_WAKEUP,"CRJ:offer");wake.setReferenceCounted(false);wake.acquire(3000L);}catch(Exception ignored){}}
 void refreshRoute(){if(overlay!=null&&shownOffer!=null&&!shown.isEmpty())svc.preview(shownOffer,shown);}
 String km(JSONObject r){return r==null?"—":String.format(new java.util.Locale("pt","BR"),"%.2f km",r.optDouble("distance_meters")/1000.0);}
 void routeDetails(String key,JSONObject r){if(!key.equals(shown)||routeText==null)return;if(r==null){routeText.setText("Trajeto indisponível — tentando novamente");return;}JSONObject total=r.optJSONObject("total");routeText.setText("Até a coleta: "+km(r.optJSONObject("approach"))+"\nEntrega: "+km(r.optJSONObject("delivery"))+"\nTotal: "+km(total)+(total!=null&&!total.isNull("duration_seconds")?" · ~"+(int)Math.ceil(total.optDouble("duration_seconds")/60.0)+" min":"")+(r.isNull("note")?"":"\n"+(svc.position().has("lat")?r.optString("note",""):svc.gpsStatus())));}
 void show(JSONArray list){if(svc.stopped)return;JSONObject x=null;String key="";
 if(list!=null)for(int i=0;i<list.length();i++){JSONObject o=list.optJSONObject(i);if(o==null)continue;String k=o.optLong("id")+":"+o.optDouble("courier_pay");if(!k.equals(dismissed)){x=o;key=k;break;}}
 if(x==null){clear();if(list==null||list.length()==0){dismissed="";notified="";}return;}
 final JSONObject d=x;final String k=key;JSONObject purchase=d.optJSONObject("purchase");String kind=purchase!=null?"Modo Compra":d.optBoolean("is_private")?"Entrega particular":d.optString("pharmacy_name","Estabelecimento");String title=kind+" • Você recebe "+money(d.optDouble("courier_pay",0)),route="Coleta: "+d.optString("pickup_preview")+"\nEntrega: "+d.optString("dropoff_preview")+(purchase==null?"":"\nProdutos: "+money(purchase.optDouble("subtotal_cents")/100)+" · Serviço: "+money(purchase.optDouble("service_cents")/100)+"\nFrete: "+money(purchase.optDouble("delivery_cents")/100)+" · Total cliente: "+money(purchase.optDouble("total_cents")/100));
 alarm.start(k);
 boolean fresh=!k.equals(notified);
 if(fresh||SystemClock.elapsedRealtime()-noticeAt>=REMINDER_MS){
  notified=k;noticeAt=SystemClock.elapsedRealtime();
  Notification publicNotice=new Notification.Builder(svc,"offers_v3").setSmallIcon(R.drawable.ic_launcher).setContentTitle("Nova entrega disponível").setContentText("Desbloqueie para conferir a oferta.").build();
  Notification notice=new Notification.Builder(svc,"offers_v3").setSmallIcon(R.drawable.ic_launcher).setContentTitle(title).setContentText(route).setStyle(new Notification.BigTextStyle().bigText(route)).setContentIntent(svc.launch()).setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(publicNotice).setCategory(Notification.CATEGORY_EVENT).setPriority(Notification.PRIORITY_HIGH).setOnlyAlertOnce(false).setTimeoutAfter(60000).setAutoCancel(true).build();
  nm.notify(2,notice);
  NotificationChannel channel=nm.getNotificationChannel("offers_v3");
  if(fresh&&nm.areNotificationsEnabled()&&channel!=null&&channel.getImportance()>=NotificationManager.IMPORTANCE_HIGH&&nm.getCurrentInterruptionFilter()==NotificationManager.INTERRUPTION_FILTER_ALL)wakeScreen();
 }
 KeyguardManager lock=svc.getSystemService(KeyguardManager.class);
 PowerManager power=svc.getSystemService(PowerManager.class);
 if(DeliveryService.appVisible||DeliveryService.permissionInProgress||(svc.bubble!=null&&svc.bubble.isDismissed())||!Settings.canDrawOverlays(svc)||(lock!=null&&lock.isKeyguardLocked())||(power!=null&&!power.isInteractive())){hide();return;}if(k.equals(shown)&&overlay!=null){svc.preview(d,k);return;}hide();
 LinearLayout box=new LinearLayout(svc);box.setOrientation(1);box.setPadding(24,20,24,20);android.graphics.drawable.GradientDrawable bg=new android.graphics.drawable.GradientDrawable();bg.setColor(Color.rgb(12,25,45));bg.setCornerRadius(24);box.setBackground(bg);
 TextView t=new TextView(svc);t.setText(title+"\n"+route);t.setTextColor(Color.WHITE);t.setTextSize(18);box.addView(t);routeText=new TextView(svc);routeText.setTextColor(Color.WHITE);routeText.setTextSize(16);routeText.setText("Calculando percurso real…");box.addView(routeText);
 Button accept=new Button(svc),open=new Button(svc),close=new Button(svc);accept.setText(purchase!=null?"Aceitar compra":"Aceitar entrega");accept.setBackgroundTintList(android.content.res.ColorStateList.valueOf(Color.rgb(0,149,104)));accept.setTextColor(Color.WHITE);open.setText(purchase!=null?"Abrir compra":"Abrir / negociar");close.setText("Recusar entrega");box.addView(accept);box.addView(open);box.addView(close);
 close.setOnClickListener(v->{close.setEnabled(false);svc.decline(d);});open.setOnClickListener(v->{hide();try{svc.launch().send();}catch(Exception ignored){}});
 accept.setOnClickListener(v->{accept.setEnabled(false);svc.accept(d);});
 try{WindowManager.LayoutParams p=new WindowManager.LayoutParams(Math.min(svc.getResources().getDisplayMetrics().widthPixels-32,1000),-2,WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,PixelFormat.TRANSLUCENT);p.gravity=Gravity.TOP|Gravity.CENTER_HORIZONTAL;p.y=60;if(svc.bubble!=null)svc.bubble.hide();wm.addView(box,p);overlay=box;shown=k;shownOffer=d;svc.preview(d,k);}catch(Exception ignored){}
 }
}