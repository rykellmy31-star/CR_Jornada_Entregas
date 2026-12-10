package com.crjornada.entregador;
import org.json.*;
import java.net.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
final class Api {
 static JSONObject request(String token,String path,String method,JSONObject body)throws Exception{
 HttpURLConnection c=(HttpURLConnection)new URL(MainActivity.BASE+path).openConnection();
 c.setInstanceFollowRedirects(false);c.setConnectTimeout(6000);c.setReadTimeout(path.startsWith("/api/courier/events")?27000:path.endsWith("/route-preview")?18000:6000);c.setRequestMethod(method);
 c.setRequestProperty("Authorization","Bearer "+token);
 try{
 if(body!=null){c.setDoOutput(true);c.setRequestProperty("Content-Type","application/json");try(OutputStream o=c.getOutputStream()){o.write(body.toString().getBytes(StandardCharsets.UTF_8));}}
 int code=c.getResponseCode();if(code==401||code==403)throw new SecurityException();if(code<200||code>=300)throw new IOException("HTTP "+code);
 try(InputStream in=c.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] b=new byte[4096];int n;while((n=in.read(b))!=-1){if(out.size()+n>1048576)throw new IOException();out.write(b,0,n);}return new JSONObject(out.toString("UTF-8"));}
 }finally{c.disconnect();}
 }
}