package com.crjornada.entregador;
import org.json.JSONObject;
import android.graphics.Color;
final class RemoteConfig {
 final String tone,vibration,top,bottom,title;
 final int onlineColor,offlineColor,capture,moving,stopped;
 RemoteConfig(JSONObject j){
  if(j==null)j=new JSONObject();
  tone=profile(j,"tone");vibration=profile(j,"vibration");
  top=label(j,"bubble_top","CR",10);bottom=label(j,"bubble_bottom","ENTREGAS",10);title=label(j,"offer_title","Nova entrega",40);
  onlineColor=color(j,"online_color","#009568");offlineColor=color(j,"offline_color","#70757E");
  capture=seconds(j,"gps_capture_seconds",15,5,30);moving=seconds(j,"gps_moving_seconds",10,10,30);stopped=seconds(j,"gps_stopped_seconds",30,30,60);
 }
 static String profile(JSONObject j,String k){String s=j.optString(k,"standard");return "gentle".equals(s)||"strong".equals(s)?s:"standard";}
 static String label(JSONObject j,String k,String d,int max){String s=j.optString(k,d).trim();if(s.isEmpty()||s.length()>max)return d;for(int i=0;i<s.length();i++)if(Character.isISOControl(s.charAt(i)))return d;return s;}
 static int color(JSONObject j,String k,String d){String s=j.optString(k,d);return Color.parseColor(s.matches("#[0-9a-fA-F]{6}")?s:d);}
 static int seconds(JSONObject j,String k,int d,int lo,int hi){int n=j.optInt(k,d);return n<lo||n>hi?d:n;}
 float rate(){return "gentle".equals(tone)?.85f:"strong".equals(tone)?1.2f:1f;}
 float volume(){return "gentle".equals(tone)?.65f:1f;}
 long[] pattern(){return "gentle".equals(vibration)?new long[]{0,180,180,180}:"strong".equals(vibration)?new long[]{0,400,100,400,100,650}:new long[]{0,250,130,250,130,500};}
}
