package com.crjornada.entregador;
import android.app.KeyguardManager;
import android.content.*;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.*;
import android.widget.TextView;

final class FloatingBubble {
 final DeliveryService svc; final WindowManager wm; final android.content.SharedPreferences prefs;
 TextView view; WindowManager.LayoutParams pos; boolean online,known; float downX,downY; int startX,startY; boolean dragged;
 FloatingBubble(DeliveryService s){svc=s;wm=(WindowManager)s.getSystemService(Context.WINDOW_SERVICE);prefs=s.getSharedPreferences("bubble_position",0);}
 int dp(float v){return Math.round(v*svc.getResources().getDisplayMetrics().density);}
 int width(){return svc.getResources().getDisplayMetrics().widthPixels;}
 int height(){return svc.getResources().getDisplayMetrics().heightPixels;}
 boolean permitted(){PowerManager p=svc.getSystemService(PowerManager.class);KeyguardManager k=svc.getSystemService(KeyguardManager.class);return !svc.stopped&&!DeliveryService.appVisible&&Settings.canDrawOverlays(svc)&&p!=null&&p.isInteractive()&&k!=null&&!k.isKeyguardLocked();}
 void color(){if(view==null)return;GradientDrawable bg=new GradientDrawable();bg.setShape(GradientDrawable.OVAL);int color=known&&online?svc.config.onlineColor:svc.config.offlineColor;bg.setColor(color);view.setText(svc.config.top+"\n"+svc.config.bottom);view.setTextColor((.299*Color.red(color)+.587*Color.green(color)+.114*Color.blue(color))>160?Color.BLACK:Color.WHITE);bg.setStroke(dp(2),known&&online?Color.rgb(0,225,166):Color.rgb(170,175,184));view.setBackground(bg);view.setAlpha(.94f);view.setContentDescription("CR Entregas — "+(!known?"sem conexão":online?"online":"offline")+". Toque para abrir.");}
 void refresh(boolean isOnline,boolean verified,boolean expanded){online=isOnline;known=verified;if(expanded||!permitted()){hide();return;}if(view!=null){color();return;}
 final int size=dp(64);view=new TextView(svc);view.setText("CR\nENTREGAS");view.setTextSize(12);view.setTextColor(Color.WHITE);view.setTypeface(Typeface.DEFAULT,Typeface.BOLD);view.setGravity(Gravity.CENTER);view.setElevation(dp(5));view.setClickable(true);color();
 pos=new WindowManager.LayoutParams(size,size,WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE|WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,PixelFormat.TRANSLUCENT);pos.gravity=Gravity.TOP|Gravity.LEFT;
 pos.x=prefs.getBoolean("left",false)?dp(5):Math.max(dp(5),width()-size-dp(5));pos.y=Math.max(dp(25),Math.min(height()-size-dp(65),prefs.getInt("y",height()/3)));
 view.setOnClickListener(v->{hide();try{svc.launch().send();}catch(Exception ignored){}});
 view.setOnTouchListener((v,e)->{switch(e.getActionMasked()){
 case MotionEvent.ACTION_DOWN:downX=e.getRawX();downY=e.getRawY();startX=pos.x;startY=pos.y;dragged=false;return true;
 case MotionEvent.ACTION_MOVE:float dx=e.getRawX()-downX,dy=e.getRawY()-downY;if(Math.abs(dx)>dp(6)||Math.abs(dy)>dp(6))dragged=true;if(dragged){pos.x=Math.max(0,Math.min(width()-size,startX+Math.round(dx)));pos.y=Math.max(dp(25),Math.min(height()-size-dp(65),startY+Math.round(dy)));try{wm.updateViewLayout(view,pos);}catch(Exception ignored){}}return true;
 case MotionEvent.ACTION_UP:if(!dragged){v.performClick();return true;}boolean left=pos.x+size/2<width()/2;pos.x=left?dp(5):Math.max(dp(5),width()-size-dp(5));try{wm.updateViewLayout(view,pos);}catch(Exception ignored){}prefs.edit().putBoolean("left",left).putInt("y",pos.y).apply();return true;
 case MotionEvent.ACTION_CANCEL:return true;default:return false;}});
 try{wm.addView(view,pos);}catch(Exception e){view=null;pos=null;}
 }
 void hide(){if(view!=null){try{wm.removeView(view);}catch(Exception ignored){}view=null;pos=null;}}
}