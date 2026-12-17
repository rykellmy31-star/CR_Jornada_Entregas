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
 View overlay; TextView routeText,approachValue,deliveryValue,totalValue; JSONObject shownOffer; String shown="",dismissed="",notified=""; long noticeAt; static final long REMINDER_MS=30000;
 OfferDisplay(DeliveryService s){svc=s;wm=(WindowManager)s.getSystemService(Context.WINDOW_SERVICE);nm=s.getSystemService(NotificationManager.class);alarm=new OfferAlarm(s);}
 String money(double v){return String.format(new java.util.Locale("pt","BR"),"R$ %.2f",v);}
 void hide(){if(overlay!=null){try{wm.removeView(overlay);}catch(Exception ignored){}overlay=null;}routeText=null;approachValue=null;deliveryValue=null;totalValue=null;shownOffer=null;shown="";}
 void clear(){alarm.stop();hide();nm.cancel(2);svc.refreshBubble();}
 // Acorda brevemente a tela, sem desbloquear ou abrir atividade por cima da proteção.
 @SuppressWarnings("deprecation") void wakeScreen(){try{if(!svc.getSharedPreferences("native_alerts",0).getBoolean("wake_screen",false))return;PowerManager pm=svc.getSystemService(PowerManager.class);if(pm==null||pm.isInteractive())return;PowerManager.WakeLock wake=pm.newWakeLock(PowerManager.SCREEN_DIM_WAKE_LOCK|PowerManager.ACQUIRE_CAUSES_WAKEUP,"CRJ:offer");wake.setReferenceCounted(false);wake.acquire(3000L);}catch(Exception ignored){}}
 void refreshRoute(){if(overlay!=null&&shownOffer!=null&&!shown.isEmpty())svc.preview(shownOffer,shown);}
 String km(JSONObject r){return r==null?"—":String.format(new java.util.Locale("pt","BR"),"%.2f km",r.optDouble("distance_meters")/1000.0);}
 private final int WHITE=Color.rgb(248,250,252), MUTED=Color.rgb(174,189,204), GREEN=Color.rgb(35,224,137), RED=Color.rgb(255,122,137), PANEL=Color.rgb(30,43,56), BORDER=Color.rgb(65,80,95);
 int dp(float n){return Math.round(n*svc.getResources().getDisplayMetrics().density);}
 android.graphics.drawable.GradientDrawable rounded(int fill,int stroke,int radius){android.graphics.drawable.GradientDrawable g=new android.graphics.drawable.GradientDrawable();g.setColor(fill);g.setCornerRadius(dp(radius));if(stroke!=0)g.setStroke(dp(1),stroke);return g;}
 android.graphics.drawable.GradientDrawable gradient(int start,int end,int stroke,int radius){android.graphics.drawable.GradientDrawable g=new android.graphics.drawable.GradientDrawable(android.graphics.drawable.GradientDrawable.Orientation.TL_BR,new int[]{start,end});g.setCornerRadius(dp(radius));if(stroke!=0)g.setStroke(dp(1),stroke);return g;}
 LinearLayout vertical(){LinearLayout l=new LinearLayout(svc);l.setOrientation(LinearLayout.VERTICAL);return l;}
 LinearLayout horizontal(){LinearLayout l=new LinearLayout(svc);l.setOrientation(LinearLayout.HORIZONTAL);l.setGravity(Gravity.CENTER_VERTICAL);return l;}
 TextView text(String value,float size,int color,boolean bold){TextView t=new TextView(svc);t.setText(value);t.setTextSize(size);t.setTextColor(color);t.setIncludeFontPadding(false);if(bold)t.setTypeface(Typeface.DEFAULT,Typeface.BOLD);return t;}
 void add(LinearLayout parent,View v,int top){LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.topMargin=dp(top);parent.addView(v,lp);}
 void weight(LinearLayout row,View v,float w,int gap){LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(0,-2,w);lp.leftMargin=dp(gap);row.addView(v,lp);}
 void pad(View v,int a,int b){v.setPadding(dp(a),dp(b),dp(a),dp(b));}
 boolean privateOffer(JSONObject d){return d.optBoolean("is_private")||d.optInt("is_private",0)==1||"true".equalsIgnoreCase(d.optString("is_private"));}
 String clean(JSONObject d,String field){return d==null||d.isNull(field)?"":d.optString(field,"").trim();}
 String kind(JSONObject d){if(d.optJSONObject("purchase")!=null)return "Modo Compra";String explicit=clean(d,"delivery_type_label");if(explicit.isEmpty())explicit=clean(d,"mode_label");if(!explicit.isEmpty())return explicit;if(privateOffer(d))return "Entrega particular";return "Entrega de estabelecimento";}
 String store(JSONObject d){JSONObject purchase=d.optJSONObject("purchase");String name=purchase==null?"":clean(purchase.optJSONObject("store"),"name");if(name.isEmpty())name=clean(d,"establishment_name");if(name.isEmpty()&&(!privateOffer(d)||purchase!=null))name=clean(d,"pharmacy_name");return name;}
 String amount(JSONObject d,String field,double factor){if(d==null||d.isNull(field))return "—";double n=d.optDouble(field,Double.NaN);return Double.isFinite(n)?money(n/factor):"—";}
 // Vetor nativo: não depende de emoji, fonte de ícones ou rede.
 final class LineIcon extends View {
  final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);final String type;final int color;
  LineIcon(String type,int color){super(svc);this.type=type;this.color=color;}
  @Override protected void onDraw(Canvas c){super.onDraw(c);c.save();float scale=Math.min(getWidth(),getHeight())/24f;c.translate((getWidth()-24*scale)/2,(getHeight()-24*scale)/2);c.scale(scale,scale);paint.setColor(color);paint.setStyle(Paint.Style.STROKE);paint.setStrokeWidth(1.7f);paint.setStrokeJoin(Paint.Join.ROUND);paint.setStrokeCap(Paint.Cap.ROUND);Path p=new Path();
   switch(type){
   case "cart": p.moveTo(2,3);p.lineTo(5,3);p.lineTo(8,16);p.lineTo(19,16);p.lineTo(22,7);p.lineTo(6,7);c.drawPath(p,paint);c.drawCircle(9,20,1.3f,paint);c.drawCircle(19,20,1.3f,paint);break;
   case "store":c.drawRoundRect(4,10,20,22,1,1,paint);p.moveTo(3,10);p.lineTo(5,3);p.lineTo(19,3);p.lineTo(21,10);p.lineTo(3,10);c.drawPath(p,paint);c.drawRect(10,15,15,22,paint);c.drawLine(9,3,8,10,paint);c.drawLine(15,3,16,10,paint);break;
   case "wallet":c.drawRoundRect(3,6,21,20,3,3,paint);c.drawRoundRect(14,10,22,16,2,2,paint);c.drawCircle(17,13,0.8f,paint);c.drawLine(5,6,17,2,paint);break;
   case "person":c.drawCircle(12,6,4,paint);c.drawRoundRect(4,13,20,22,6,6,paint);break;
   case "bag":c.drawRoundRect(4,8,20,22,2,2,paint);c.drawArc(8,2,16,13,180,180,false,paint);break;
   case "pin":p.moveTo(12,22);p.cubicTo(4,13,3,10,5,6);p.cubicTo(8,0,16,0,19,6);p.cubicTo(21,10,20,13,12,22);c.drawPath(p,paint);c.drawCircle(12,9,2.5f,paint);break;
   default:c.drawCircle(5,19,3,paint);c.drawCircle(19,5,3,paint);c.drawLine(7,17,17,7,paint);
   }c.restore();}
 }
 final class MotoIcon extends View {
  final Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
  MotoIcon(){super(svc);setContentDescription("Moto");}
  @Override protected void onDraw(Canvas c){super.onDraw(c);c.save();c.scale(getWidth()/32f,getHeight()/24f);p.setColor(WHITE);p.setStrokeWidth(1.8f);p.setStyle(Paint.Style.STROKE);p.setStrokeCap(Paint.Cap.ROUND);p.setStrokeJoin(Paint.Join.ROUND);c.drawCircle(7,17,4.5f,p);c.drawCircle(25,17,4.5f,p);Path b=new Path();b.moveTo(7,17);b.lineTo(13,10);b.lineTo(19,17);b.lineTo(7,17);b.moveTo(19,17);b.lineTo(22,8);b.lineTo(25,17);b.moveTo(22,8);b.lineTo(20,4);b.lineTo(24,4);b.moveTo(12,10);b.lineTo(8,10);b.moveTo(14,9);b.lineTo(18,8);c.drawPath(b,p);p.setStyle(Paint.Style.FILL);Path tank=new Path();tank.moveTo(11,8);tank.lineTo(18,7);tank.lineTo(21,10);tank.lineTo(15,12);tank.close();c.drawPath(tank,p);c.drawRoundRect(13,12,18,16,1,1,p);c.drawRoundRect(4,7,12,9,1,1,p);c.restore();}
 }
 LinearLayout tile(String label,String value,boolean highlight){LinearLayout l=vertical();pad(l,9,12);l.setGravity(Gravity.CENTER_HORIZONTAL);l.setBackground(highlight?gradient(Color.rgb(8,128,79),Color.rgb(3,63,45),GREEN,12):rounded(PANEL,BORDER,12));LineIcon icon=new LineIcon(highlight?"wallet":label.equals("Produtos")?"bag":"person",WHITE);l.addView(icon,new LinearLayout.LayoutParams(dp(21),dp(21)));TextView a=text(label,11,highlight?WHITE:MUTED,false);a.setGravity(Gravity.CENTER);add(l,a,5);TextView b=text(value,highlight?21:17,WHITE,true);b.setGravity(Gravity.CENTER);b.setSingleLine(true);b.setAutoSizeTextTypeUniformWithConfiguration(11,highlight?21:17,1,android.util.TypedValue.COMPLEX_UNIT_SP);b.setMinHeight(dp(29));add(l,b,5);return l;}
 void address(LinearLayout parent,String label,String value,boolean pickup){LinearLayout row=horizontal();LineIcon pin=new LineIcon("pin",pickup?GREEN:WHITE);row.addView(pin,new LinearLayout.LayoutParams(dp(24),dp(27)));LinearLayout col=vertical();col.addView(text(label,12,MUTED,false));add(col,text(value.isEmpty()?"Endereço não informado":value,15,WHITE,true),3);weight(row,col,1,7);add(parent,row,9);}
 TextView routeCell(LinearLayout row,String label,boolean motorcycle,int gap){LinearLayout col=vertical();col.setGravity(Gravity.CENTER_HORIZONTAL);if(motorcycle){MotoIcon icon=new MotoIcon();col.addView(icon,new LinearLayout.LayoutParams(dp(26),dp(20)));}else{LineIcon icon=new LineIcon(label.equals("Até a coleta")?"pin":"route",MUTED);col.addView(icon,new LinearLayout.LayoutParams(dp(26),dp(20)));}TextView lab=text(label,11,MUTED,false);lab.setGravity(Gravity.CENTER);add(col,lab,3);TextView value=text("—",14,WHITE,true);value.setGravity(Gravity.CENTER);add(col,value,4);weight(row,col,1,gap);return value;}
 Button action(String label,int fill,int stroke,int color){Button b=new Button(svc);b.setAllCaps(false);b.setText(label);b.setTextSize(14);b.setTypeface(Typeface.DEFAULT,Typeface.BOLD);b.setTextColor(color);b.setMinHeight(dp(46));b.setMinimumHeight(dp(46));b.setPadding(dp(8),dp(7),dp(8),dp(7));b.setBackground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(0x33FFFFFF),rounded(fill,stroke,12),null));return b;}
 void routeDetails(String key,JSONObject r){if(!key.equals(shown)||routeText==null||totalValue==null)return;if(r==null){routeText.setText("Trajeto indisponível — tentando novamente");routeText.setVisibility(View.VISIBLE);return;}JSONObject total=r.optJSONObject("total");approachValue.setText(km(r.optJSONObject("approach")));deliveryValue.setText(km(r.optJSONObject("delivery")));totalValue.setText(km(total)+(total!=null&&!total.isNull("duration_seconds")?"\n~"+(int)Math.ceil(total.optDouble("duration_seconds")/60.0)+" min":""));String note=clean(r,"note");if(!svc.position().has("lat"))note=svc.gpsStatus();routeText.setText(note);routeText.setVisibility(note.isEmpty()?View.GONE:View.VISIBLE);}
 int shownActive=-1,noticeActive=-1;
 void show(JSONArray list,int activeCount){if(svc.stopped)return;JSONObject x=null;String key="";
 if(list!=null)for(int i=0;i<list.length();i++){JSONObject o=list.optJSONObject(i);if(o==null)continue;String k=o.optLong("id")+":"+o.optDouble("courier_pay");if(!k.equals(dismissed)){x=o;key=k;break;}}
 if(x==null){clear();if(list==null||list.length()==0){dismissed="";notified="";}return;}
 final boolean extra=activeCount>0;
 final String summary=activeCount+(activeCount==1?" entrega em andamento":" entregas em andamento")+" • Se aceitar, serão "+(activeCount+1)+".";
 final JSONObject d=x;final String k=key;JSONObject purchase=d.optJSONObject("purchase");String kind=kind(d),establishment=store(d);String title=(extra?"Entrega adicional":kind)+" • Você recebe "+money(d.optDouble("courier_pay",0)),route=(extra?summary+"\n"+kind+"\n":"")+(establishment.isEmpty()?"":establishment+"\n")+"Coleta: "+d.optString("pickup_preview")+"\nEntrega: "+d.optString("dropoff_preview")+(purchase==null?"":"\nProdutos: "+money(purchase.optDouble("subtotal_cents")/100)+" · Serviço: "+money(purchase.optDouble("service_cents")/100)+"\nFrete: "+money(purchase.optDouble("delivery_cents")/100)+" · Total cliente: "+money(purchase.optDouble("total_cents")/100));
 alarm.start(k);
 boolean fresh=!k.equals(notified)||noticeActive!=activeCount;
 if(fresh||SystemClock.elapsedRealtime()-noticeAt>=REMINDER_MS){
  noticeActive=activeCount;notified=k;noticeAt=SystemClock.elapsedRealtime();
  Notification publicNotice=new Notification.Builder(svc,"offers_v3").setSmallIcon(R.drawable.ic_launcher).setContentTitle(extra?"Entrega adicional disponível":"Nova entrega disponível").setContentText("Desbloqueie para conferir a oferta.").build();
  Notification notice=new Notification.Builder(svc,"offers_v3").setSmallIcon(R.drawable.ic_launcher).setContentTitle(title).setContentText(route).setStyle(new Notification.BigTextStyle().bigText(route)).setContentIntent(svc.launch()).setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(publicNotice).setCategory(Notification.CATEGORY_EVENT).setPriority(Notification.PRIORITY_HIGH).setOnlyAlertOnce(false).setTimeoutAfter(60000).setAutoCancel(true).build();
  nm.notify(2,notice);
  NotificationChannel channel=nm.getNotificationChannel("offers_v3");
  if(fresh&&nm.areNotificationsEnabled()&&channel!=null&&channel.getImportance()>=NotificationManager.IMPORTANCE_HIGH&&nm.getCurrentInterruptionFilter()==NotificationManager.INTERRUPTION_FILTER_ALL)wakeScreen();
 }
 KeyguardManager lock=svc.getSystemService(KeyguardManager.class);
 PowerManager power=svc.getSystemService(PowerManager.class);
 if(DeliveryService.appVisible||DeliveryService.permissionInProgress||(svc.bubble!=null&&svc.bubble.isDismissed())||!Settings.canDrawOverlays(svc)||(lock!=null&&lock.isKeyguardLocked())||(power!=null&&!power.isInteractive())){hide();return;}if(k.equals(shown)&&overlay!=null&&shownActive==activeCount){svc.preview(d,k);return;}hide();
 LinearLayout box=vertical();pad(box,13,14);box.setBackground(gradient(Color.rgb(17,38,48),Color.rgb(11,23,35),BORDER,20));
 if(extra){
  LinearLayout warning=vertical();
  pad(warning,12,9);
  warning.setBackground(rounded(Color.rgb(255,224,146),Color.rgb(255,197,73),12));
  int ink=Color.rgb(55,37,5);
  warning.addView(text("Entrega adicional",18,ink,true));
  add(warning,text(summary,14,ink,false),3);
  add(box,warning,0);
 }
 LinearLayout header=horizontal();LineIcon modeIcon=new LineIcon(purchase!=null?"cart":privateOffer(d)?"route":"store",WHITE);pad(modeIcon,10,10);modeIcon.setBackground(gradient(Color.rgb(10,183,105),Color.rgb(0,104,75),0,12));header.addView(modeIcon,new LinearLayout.LayoutParams(dp(43),dp(43)));
 LinearLayout heading=vertical();heading.addView(text(kind,20,WHITE,true));String subtitle=purchase!=null?"Compra e entrega de produtos":privateOffer(d)?"Coleta e entrega ao cliente":"Coleta e entrega de pedidos";add(heading,text(subtitle,12,MUTED,false),3);weight(header,heading,1,10);
 Button dismiss=action("×",PANEL,0,MUTED);dismiss.setContentDescription("Minimizar oferta");header.addView(dismiss,new LinearLayout.LayoutParams(dp(42),dp(42)));dismiss.setOnClickListener(v->{dismissed=k;clear();});add(box,header,extra?10:0);
 if(!establishment.isEmpty()){LinearLayout source=horizontal();pad(source,10,9);source.setBackground(rounded(PANEL,BORDER,10));source.addView(new LineIcon("store",WHITE),new LinearLayout.LayoutParams(dp(24),dp(24)));weight(source,text(establishment,15,WHITE,true),1,9);add(box,source,12);}
 address(box,"Coleta",clean(d,"pickup_preview"),true);address(box,"Entrega",clean(d,"dropoff_preview"),false);
 LinearLayout amounts=horizontal();
 if(purchase!=null){weight(amounts,tile("Produtos",amount(purchase,"subtotal_cents",100),false),1,0);weight(amounts,tile("Você recebe",amount(d,"courier_pay",1),true),1.23f,6);weight(amounts,tile("Cliente paga",amount(purchase,"total_cents",100),false),1,6);}else{weight(amounts,tile("Você recebe",amount(d,"courier_pay",1),true),1.25f,0);if(!d.isNull("customer_total"))weight(amounts,tile("Cliente paga",amount(d,"customer_total",1),false),1,7);}
 add(box,amounts,13);
 if(purchase!=null){TextView fees=text("Frete: "+amount(purchase,"delivery_cents",100)+"  •  Serviço: "+amount(purchase,"service_cents",100),11,MUTED,false);fees.setGravity(Gravity.CENTER);add(box,fees,8);}
 LinearLayout metrics=horizontal();pad(metrics,6,10);metrics.setBackground(rounded(PANEL,BORDER,12));approachValue=routeCell(metrics,"Até a coleta",false,0);deliveryValue=routeCell(metrics,"Entrega",false,3);totalValue=routeCell(metrics,"Total",true,3);add(box,metrics,12);routeText=text("Calculando percurso real…",11,MUTED,false);routeText.setGravity(Gravity.CENTER);add(box,routeText,6);
 Button accept=action(extra?"✓  Aceitar mais uma entrega":purchase!=null?"✓  Aceitar compra":"✓  Aceitar entrega",Color.rgb(0,158,87),GREEN,WHITE);add(box,accept,11);
 LinearLayout actions=horizontal();Button open=action("Ver detalhes",PANEL,BORDER,WHITE),close=action("×  Recusar",Color.rgb(21,32,44),RED,RED);weight(actions,open,1,0);weight(actions,close,1,8);add(box,actions,8);
 close.setOnClickListener(v->{close.setEnabled(false);accept.setEnabled(false);svc.decline(d);});open.setOnClickListener(v->{hide();try{svc.launch().send();}catch(Exception ignored){}});
 accept.setOnClickListener(v->{accept.setEnabled(false);close.setEnabled(false);svc.accept(d);});
 ScrollView scroll=new ScrollView(svc){@Override protected void onMeasure(int w,int h){int max=Math.max(dp(220),svc.getResources().getDisplayMetrics().heightPixels-dp(110));super.onMeasure(w,View.MeasureSpec.makeMeasureSpec(max,View.MeasureSpec.AT_MOST));}};scroll.setFillViewport(false);scroll.setVerticalScrollBarEnabled(false);scroll.addView(box,new ScrollView.LayoutParams(-1,-2));
 try{WindowManager.LayoutParams p=new WindowManager.LayoutParams(Math.min(svc.getResources().getDisplayMetrics().widthPixels-dp(20),dp(480)),-2,WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,PixelFormat.TRANSLUCENT);p.gravity=Gravity.TOP|Gravity.CENTER_HORIZONTAL;p.y=dp(38);if(svc.bubble!=null)svc.bubble.hide();wm.addView(scroll,p);overlay=scroll;shownActive=activeCount;shown=k;shownOffer=d;svc.preview(d,k);}catch(Exception ignored){}
 }
}