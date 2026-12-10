package com.crjornada.entregador;
import android.app.*;
import android.content.*;
import android.media.*;
import android.os.*;

final class OfferAlarm {
 final DeliveryService svc; final Handler h;
 String key=""; String tone=""; long started; MediaPlayer player; final Vibrator vibrator;
 final AudioManager audio; final NotificationManager nm;
 OfferAlarm(DeliveryService s){svc=s;h=s.main;vibrator=(Vibrator)s.getSystemService(Context.VIBRATOR_SERVICE);audio=s.getSystemService(AudioManager.class);nm=s.getSystemService(NotificationManager.class);}
 boolean allowed(){NotificationChannel c=nm.getNotificationChannel("offers_v3");return nm.areNotificationsEnabled()&&c!=null&&c.getImportance()!=NotificationManager.IMPORTANCE_NONE&&nm.getCurrentInterruptionFilter()==NotificationManager.INTERRUPTION_FILTER_ALL;}
 void start(String k){if(k.equals(key))return;stop();key=k;started=SystemClock.elapsedRealtime();h.post(tick);}
 final Runnable tick=new Runnable(){public void run(){if(key.isEmpty()||svc.stopped){stop();return;}long cycle=(SystemClock.elapsedRealtime()-started)%90000;boolean active=cycle<60000&&allowed();boolean sound=active&&audio!=null&&audio.getRingerMode()==AudioManager.RINGER_MODE_NORMAL;
 if(sound){if(!svc.config.tone.equals(tone)){release();tone=svc.config.tone;}if(player==null)try{player=MediaPlayer.create(svc,R.raw.offer_tone,new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),0);if(player!=null){player.setLooping(true);player.setVolume(svc.config.volume(),svc.config.volume());player.setPlaybackParams(player.getPlaybackParams().setSpeed(svc.config.rate()).setPitch(svc.config.rate()));player.start();}}catch(Exception e){release();}}else release();
 if(active&&audio!=null&&audio.getRingerMode()!=AudioManager.RINGER_MODE_SILENT&&vibrator!=null&&vibrator.hasVibrator())try{vibrator.vibrate(VibrationEffect.createWaveform(svc.config.pattern(),-1),new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build());}catch(Exception ignored){}
 h.postDelayed(this,3000);
 }};
 void release(){if(player!=null){try{player.stop();}catch(Exception ignored){}try{player.release();}catch(Exception ignored){}player=null;}}
 void stop(){key="";h.removeCallbacks(tick);release();if(vibrator!=null)try{vibrator.cancel();}catch(Exception ignored){}}
}