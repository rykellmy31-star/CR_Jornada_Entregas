package com.crjornada.entregador;
import android.app.*;
import android.os.*;
import android.Manifest;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.provider.Settings;
import android.webkit.*;
import android.graphics.Color;
import org.json.*;
public class MainActivity extends Activity {
 static final String BASE="https://cr-jornada-entregas.netssh3-0.workers.dev";
 WebView web; Handler h=new Handler(Looper.getMainLooper()); boolean resumed=false,requested=false; String last=""; boolean lastOnline; long lastUpdateCheck=0;
 final Runnable sync=new Runnable(){public void run(){if(!resumed)return;syncSession();h.postDelayed(this,4000);}};
 boolean trusted(String url){try{Uri u=Uri.parse(url);return "https".equals(u.getScheme())&&Uri.parse(BASE).getHost().equals(u.getHost())&&(u.getPort()==-1||u.getPort()==443);}catch(Exception e){return false;}}
 @Override public void onCreate(Bundle b){super.onCreate(b);getWindow().setStatusBarColor(Color.rgb(12,25,45));getWindow().setNavigationBarColor(Color.rgb(12,25,45));
 web=new WebView(this);setContentView(web);WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);s.setAllowFileAccess(false);s.setAllowContentAccess(false);s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);s.setGeolocationEnabled(false);
 web.setWebViewClient(new WebViewClient(){@Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){if(!r.isForMainFrame())return !trusted(r.getUrl().toString());return navigate(r.getUrl().toString());}
 @Override public void onPageFinished(WebView v,String url){if(trusted(url))syncSession();}
 @Override public void onReceivedSslError(WebView v,SslErrorHandler handler,android.net.http.SslError e){handler.cancel();}});
 web.setWebChromeClient(new WebChromeClient());
 web.loadUrl(BASE+"/");showConsent();
 }
 boolean navigate(String url){if(trusted(url))return false;try{Uri u=Uri.parse(url);if("https".equals(u.getScheme())||"geo".equals(u.getScheme())||"tel".equals(u.getScheme()))startActivity(new Intent(Intent.ACTION_VIEW,u));}catch(Exception ignored){}return true;}
 void showConsent(){if(getPreferences(0).getBoolean("consent",false))return;
 new AlertDialog.Builder(this).setTitle("Entregas e localização").setMessage("Ao ficar online, o aplicativo verifica ofertas e usa sua localização para calcular o caminho até a coleta. Antes do aceite, a posição não é compartilhada com o cliente. Durante uma entrega aceita, sua posição recente é compartilhada com o cliente. Ao encerrar, o compartilhamento termina. Você pode desativar permissões nos ajustes do Android.").setNegativeButton("Agora não",(d,w)->{}).setPositiveButton("Autorizar",(d,w)->{getPreferences(0).edit().putBoolean("consent",true).apply();permissions();}).show();}
 void permissions(){java.util.ArrayList<String> p=new java.util.ArrayList<>();if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED){p.add(Manifest.permission.ACCESS_FINE_LOCATION);p.add(Manifest.permission.ACCESS_COARSE_LOCATION);}if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)p.add(Manifest.permission.POST_NOTIFICATIONS);if(!p.isEmpty()){requestPermissions(p.toArray(new String[0]),8);}else overlayPrompt();}
 @Override public void onRequestPermissionsResult(int r,String[] p,int[] g){super.onRequestPermissionsResult(r,p,g);if(r==8){overlayPrompt();syncSession();}}
 void wakePrompt(){if(getSharedPreferences("native_alerts",0).contains("wake_screen"))return;new AlertDialog.Builder(this).setTitle("Avisos com tela bloqueada").setMessage("Permitir que uma nova oferta acenda brevemente a tela, sem desbloquear o aparelho? Você pode desativar os avisos nos ajustes de notificações.").setNegativeButton("Não",(d,w)->getSharedPreferences("native_alerts",0).edit().putBoolean("wake_screen",false).apply()).setPositiveButton("Permitir",(d,w)->getSharedPreferences("native_alerts",0).edit().putBoolean("wake_screen",true).apply()).show();}
 void overlayPrompt(){if(Settings.canDrawOverlays(this)){wakePrompt();return;}if(requested)return;requested=true;new AlertDialog.Builder(this).setTitle("Ofertas sobre outros apps").setMessage("Permita a exibição sobre outros aplicativos para ver ofertas enquanto usa WhatsApp ou mapas. Sem essa permissão, você recebe notificações normais.").setNegativeButton("Depois",null).setPositiveButton("Abrir ajustes",(d,w)->{try{startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,Uri.parse("package:"+getPackageName())));}catch(Exception ignored){}}).show();}
 void syncSession(){if(!resumed||web==null||!trusted(web.getUrl())||!getPreferences(0).getBoolean("consent",false))return;
 JSONObject pos=DeliveryService.instance==null?new JSONObject():DeliveryService.instance.position();web.evaluateJavascript("window.__crjNativeApp=true;window.__crjNativePosition="+pos.toString()+";JSON.stringify({token:localStorage.getItem('crj_session_token')||'',courier:typeof window.__crjNativeOnline==='boolean',online:window.__crjNativeOnline===true,active:window.__crjNativeActive===true})",raw->{if(!resumed||!trusted(web.getUrl()))return;try{JSONObject o=new JSONObject((String)new JSONTokener(raw).nextValue());String token=o.optString("token");boolean needed=o.optBoolean("courier");if(token.isEmpty()||!needed){if(DeliveryService.running)stopService(new Intent(this,DeliveryService.class));last="";return;}if(needed&&DeliveryService.running&&o.optBoolean("online")!=lastOnline&&DeliveryService.instance!=null)DeliveryService.instance.requestRefresh();lastOnline=o.optBoolean("online");if(needed&&(!DeliveryService.running||!token.equals(last))){Intent i=new Intent(this,DeliveryService.class);i.putExtra("token",token);startForegroundService(i);last=token;}}catch(Exception ignored){}});}
 @Override public void onResume(){super.onResume();resumed=true;if(System.currentTimeMillis()-lastUpdateCheck>=3600000L){lastUpdateCheck=System.currentTimeMillis();new NativeUpdater(this).check();}DeliveryService.appVisible=true;DeliveryService.refreshVisibility();if(getPreferences(0).getBoolean("consent",false)&&Settings.canDrawOverlays(this))wakePrompt();h.removeCallbacks(sync);h.post(sync);}
 @Override protected void onActivityResult(int request,int result,Intent data){super.onActivityResult(request,result,data);if(request==91&&getPackageManager().canRequestPackageInstalls())new NativeUpdater(this).install();}
 @Override public void onPause(){resumed=false;DeliveryService.appVisible=false;DeliveryService.refreshVisibility();h.removeCallbacks(sync);super.onPause();}
 @Override protected void onNewIntent(Intent i){super.onNewIntent(i);if(web!=null)web.reload();}
 @Override public void onBackPressed(){if(web.canGoBack())web.goBack();else super.onBackPressed();}
}