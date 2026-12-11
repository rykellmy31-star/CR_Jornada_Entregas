// Portal selection is based on the URL, not on the stored user's role.
export const PORTALS=Object.freeze({
 cliente:Object.freeze({id:'cliente',role:'private_client',path:'/cliente',title:'Área do cliente',subtitle:'Solicite e acompanhe suas entregas',identifier:'WhatsApp com DDD',manifest:'/manifest.webmanifest'}),
 entregador:Object.freeze({id:'entregador',role:'courier',path:'/entregador',title:'Área do entregador',subtitle:'Acesse suas corridas e ganhos',identifier:'Usuário ou e-mail',manifest:'/manifest-entregador.webmanifest'}),
 admin:Object.freeze({id:'admin',role:'admin',path:'/admin',title:'Área do proprietário',subtitle:'Gestão administrativa',identifier:'Usuário ou e-mail',manifest:'/manifest-admin.webmanifest'}),
 empresa:Object.freeze({id:'empresa',role:'pharmacy',path:'/empresa',title:'Área do estabelecimento',subtitle:'Gerencie as entregas do seu comércio',identifier:'Usuário ou e-mail',manifest:'/manifest-empresa.webmanifest'})
});
export function portalForPath(pathname='/'){
 const segment=String(pathname).replace(/^\/+|\/+$/g,'');
 return Object.hasOwn(PORTALS,segment)?PORTALS[segment]:PORTALS.cliente;
}
export function currentPortal(){
 const pathname=typeof location==='undefined'?'/':location.pathname;
 // Existing Android courier app still opens the root. This is only a UI hint;
 // the server independently requires a valid courier login.
 if(pathname==='/'&&typeof window!=='undefined'&&window.__crjNativeApp)return PORTALS.entregador;
 return portalForPath(pathname);
}
export const acceptsRole=(portal,role)=>portal.role===role;
