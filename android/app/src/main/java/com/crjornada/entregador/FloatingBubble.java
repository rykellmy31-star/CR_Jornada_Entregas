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
import android.widget.Toast;

final class FloatingBubble {
 final DeliveryService svc; final WindowManager wm; final android.content.SharedPreferences prefs;
 TextView view,target; WindowManager.LayoutParams pos; boolean online,known; float downX,downY; int startX,startY; boolean dragged,held;
 final Runnable longPress=()->{if(view!=null){held=true;showTarget();}};
 FloatingBubble(DeliveryService s){svc=s;wm=(WindowManager)s.getSystemService(Context.WINDOW_SERVICE);prefs=s.getSharedPreferences("bubble_position",0);}
 int dp(float v){return Math.round(v*svc.getResources().getDisplayMetrics().density);}
 int width(){return svc.getResources().getDisplayMetrics().widthPixels;}
 int height(){return svc.getResources().getDisplayMetrics().heightPixels;}
 boolean isDismissed(){return prefs.getBoolean("dismissed",false);}
 void restore(){prefs.edit().putBoolean("dismissed",false).apply();}
 void dismiss(){prefs.edit().putBoolean("dismissed",true).apply();hide();if(svc.display!=null)svc.display.hide();Toast.makeText(svc,"Bolha fechada. Abra o CR Jornada Motorista para reativar. GPS e notificações continuam.",Toast.LENGTH_SHORT).show();}
 boolean permitted(){PowerManager p=svc.getSystemService(PowerManager.class);KeyguardManager k=svc.getSystemService(KeyguardManager.class);return !isDismissed()&&!svc.stopped&&!DeliveryService.appVisible&&!DeliveryService.permissionInProgress&&Settings.canDrawOverlays(svc)&&p!=null&&p.isInteractive()&&k!=null&&!k.isKeyguardLocked();}
 GradientDrawable circle(int fill,int stroke){GradientDrawable bg=new GradientDrawable();bg.setShape(GradientDrawable.OVAL);bg.setColor(fill);bg.setStroke(dp(2),stroke);return bg;}
 void color(){if(view==null)return;int color=known&&online?svc.config.onlineColor:svc.config.offlineColor;view.setText(svc.config.top+"\n"+svc.config.bottom);view.setTextColor((.299*Color.red(color)+.587*Color.green(color)+.114*Color.blue(color))>160?Color.BLACK:Color.WHITE);view.setBackground(circle(color,known&&online?Color.rgb(0,225,166):Color.rgb(170,175,184)));view.setAlpha(.94f);view.setContentDescription("CR Jornada Motorista — "+(!known?"sem conexão":online?"online":"offline")+". Toque para abrir. Segure e arraste até o X para fechar.");}
 void showTarget(){if(target!=null||view==null)return;TextView t=new TextView(svc);t.setText("×");t.setTextSize(40);t.setTextColor(Color.WHITE);t.setGravity(Gravity.CENTER);t.setBackground(circle(Color.rgb(65,73,85),Color.WHITE));t.setContentDescription("Arraste a bolha até aqui para fechar");WindowManager.LayoutParams p=new WindowManager.LayoutParams(dp(76),dp(76),WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE|WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE|WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,PixelFormat.TRANSLUCENT);p.gravity=Gravity.BOTTOM|Gravity.CENTER_HORIZONTAL;p.y=dp(38);try{wm.addView(t,p);target=t;}catch(Exception ignored){}}
 void hideTarget(){if(target!=null){try{wm.removeViewImmediate(target);}catch(Exception ignored){}target=null;}}
 boolean overTarget(float x,float y){if(target==null||target.getWidth()==0)return false;int[] at=new int[2];target.getLocationOnScreen(at);float cx=at[0]+target.getWidth()/2f,cy=at[1]+target.getHeight()/2f;if(Math.hypot(x-cx,y-cy)<=dp(50))return true;if(view!=null){int[] b=new int[2];view.getLocationOnScreen(b);return Math.hypot(b[0]+view.getWidth()/2f-cx,b[1]+view.getHeight()/2f-cy)<=dp(50);}return false;}
 void highlight(float x,float y){if(target!=null){boolean hit=overTarget(x,y);target.setBackground(circle(hit?Color.rgb(198,40,40):Color.rgb(65,73,85),Color.WHITE));target.setScaleX(hit?1.12f:1f);target.setScaleY(hit?1.12f:1f);}}
 void refresh(boolean isOnline,boolean verified,boolean expanded){online=isOnline;known=verified;if(expanded||!permitted()){hide();return;}if(view!=null){color();return;}
 final int size=dp(64);view=new TextView(svc);view.setTextSize(12);view.setTypeface(Typeface.DEFAULT,Typeface.BOLD);view.setGravity(Gravity.CENTER);view.setElevation(dp(5));view.setClickable(true);color();
 pos=new WindowManager.LayoutParams(size,size,WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE|WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,PixelFormat.TRANSLUCENT);pos.gravity=Gravity.TOP|Gravity.LEFT;
 pos.x=prefs.getBoolean("left",false)?dp(5):Math.max(dp(5),width()-size-dp(5));pos.y=Math.max(dp(25),Math.min(height()-size-dp(12),prefs.getInt("y",height()/3)));
 view.setOnClickListener(v->{hide();try{svc.launch().send();}catch(Exception ignored){}});
 view.setOnTouchListener((v,e)->{if(view==null||pos==null)return false;switch(e.getActionMasked()){
 case MotionEvent.ACTION_DOWN:downX=e.getRawX();downY=e.getRawY();startX=pos.x;startY=pos.y;dragged=false;held=false;svc.main.removeCallbacks(longPress);svc.main.postDelayed(longPress,ViewConfiguration.getLongPressTimeout());return true;
 case MotionEvent.ACTION_MOVE:float dx=e.getRawX()-downX,dy=e.getRawY()-downY;if(Math.abs(dx)>dp(6)||Math.abs(dy)>dp(6)){dragged=true;svc.main.removeCallbacks(longPress);showTarget();}if(dragged){pos.x=Math.max(0,Math.min(width()-size,startX+Math.round(dx)));pos.y=Math.max(0,Math.min(height()-size,startY+Math.round(dy)));try{wm.updateViewLayout(view,pos);}catch(Exception ignored){}highlight(e.getRawX(),e.getRawY());}return true;
 case MotionEvent.ACTION_UP:svc.main.removeCallbacks(longPress);if(dragged&&overTarget(e.getRawX(),e.getRawY())){dismiss();return true;}hideTarget();if(!dragged){if(!held)v.performClick();return true;}boolean left=pos.x+size/2<width()/2;pos.x=left?dp(5):Math.max(dp(5),width()-size-dp(5));pos.y=Math.max(dp(25),Math.min(height()-size-dp(12),pos.y));try{wm.updateViewLayout(view,pos);}catch(Exception ignored){}prefs.edit().putBoolean("left",left).putInt("y",pos.y).apply();return true;
 case MotionEvent.ACTION_CANCEL:svc.main.removeCallbacks(longPress);hideTarget();return true;default:return false;}});
 try{wm.addView(view,pos);}catch(Exception e){view=null;pos=null;hideTarget();}
 }
 void hide(){svc.main.removeCallbacks(longPress);hideTarget();if(view!=null){try{wm.removeViewImmediate(view);}catch(Exception ignored){}view=null;pos=null;}}
}
