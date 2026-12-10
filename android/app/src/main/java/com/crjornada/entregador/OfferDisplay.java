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
 final DeliveryService svc; final WindowManager wm; final NotificationManager nm;
 View overlay; String shown="",dismissed="",notified=""; long noticeAt;
 OfferDisplay(DeliveryService s){svc=s;wm=(WindowManager)s.getSystemService(Context.WINDOW_SERVICE);nm=s.getSystemService(NotificationManager.class);}
 String money(double v){return String.format(new java.util.Locale("pt","BR"),"R$ %.2f",v);}
 void hide(){if(overlay!=null){try{wm.removeView(overlay);}catch(Exception ignored){}overlay=null;}shown="";}
 void clear(){hide();nm.cancel(2);}
 void show(JSONArray list){if(svc.stopped)return;JSONObject x=null;String key="";
 if(list!=null)for(int i=0;i<list.length();i++){JSONObject o=list.optJSONObject(i);if(o==null)continue;String k=o.optLong("id")+":"+o.optDouble("courier_pay");if(!k.equals(dismissed)){x=o;key=k;break;}}
 if(x==null){clear();if(list==null||list.length()==0){dismissed="";notified="";}return;}
 final JSONObject d=x;final String k=key;String title="Nova entrega • "+money(d.optDouble("courier_pay",0)),route="Coleta: "+d.optString("pickup_preview")+"\nEntrega: "+d.optString("dropoff_preview");
 if(!k.equals(notified)||SystemClock.elapsedRealtime()-noticeAt>=120000){notified=k;noticeAt=SystemClock.elapsedRealtime();nm.notify(2,new Notification.Builder(svc,"offers").setSmallIcon(R.drawable.ic_launcher).setContentTitle(title).setContentText(route).setStyle(new Notification.BigTextStyle().bigText(route)).setContentIntent(svc.launch()).setTimeoutAfter(120000).setAutoCancel(true).build());}
 if(DeliveryService.appVisible||!Settings.canDrawOverlays(svc)){hide();return;}if(k.equals(shown)&&overlay!=null)return;hide();
 LinearLayout box=new LinearLayout(svc);box.setOrientation(1);box.setPadding(24,20,24,20);android.graphics.drawable.GradientDrawable bg=new android.graphics.drawable.GradientDrawable();bg.setColor(Color.rgb(12,25,45));bg.setCornerRadius(24);box.setBackground(bg);
 TextView t=new TextView(svc);t.setText(title+"\n"+route+"\n"+d.optDouble("billed_distance_km",0)+" km");t.setTextColor(Color.WHITE);t.setTextSize(18);box.addView(t);
 Button accept=new Button(svc),open=new Button(svc),close=new Button(svc);accept.setText("Aceitar entrega");accept.setBackgroundTintList(android.content.res.ColorStateList.valueOf(Color.rgb(0,149,104)));accept.setTextColor(Color.WHITE);open.setText("Abrir / negociar");close.setText("× Fechar");box.addView(accept);box.addView(open);box.addView(close);
 close.setOnClickListener(v->{dismissed=k;clear();});open.setOnClickListener(v->{hide();try{svc.launch().send();}catch(Exception ignored){}});
 accept.setOnClickListener(v->{accept.setEnabled(false);svc.accept(d);});
 try{WindowManager.LayoutParams p=new WindowManager.LayoutParams(Math.min(svc.getResources().getDisplayMetrics().widthPixels-32,1000),-2,WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,PixelFormat.TRANSLUCENT);p.gravity=Gravity.TOP|Gravity.CENTER_HORIZONTAL;p.y=60;wm.addView(box,p);overlay=box;shown=k;}catch(Exception ignored){}
 }
}