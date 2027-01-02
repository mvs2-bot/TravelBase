/* TravelBase – Service Worker (gilt für die Übersicht und alle Reise-Ordner)
   - Eigene Dateien: sofort aus dem Speicher, im Hintergrund frisch vom Netz (am Browser-Cache vorbei) nachgeladen;
     hat sich eine Seite/Skript/CSS geändert, bekommen die offenen Seiten die Nachricht 'tb-update' („Neu laden“).
     Nicht gespeicherte Dateien kommen direkt vom Netz (offline: Übersicht als Ersatz für Seiten)
   - Bibliotheken/Schriften: aus dem Speicher
   - Kartenkacheln: eigener Speicher „travelbase-tiles“ (max. 500), bleibt bei neuen Versionen erhalten; ist der Speicher voll, kommt die Kachel trotzdem vom Netz
   - Supabase-Anfragen werden NICHT gespeichert (die App merkt sich die Daten selbst, pro Benutzer) */
const P="travelbase-",V=P+"v202",T=P+"tiles";
const CORE=['./','index.html','reise/','manifest.json','shared/config.js','shared/travelbase.js','shared/outbox.js','/shared/overall-account.js','shared/profile.js','/shared/ios-nav.js','shared/icons.js','shared/flags.css','shared/trip.css','shared/trip.js','shared/trip-mobile.js','shared/flights.js','shared/ideas.js','shared/planner.js','shared/airports.js','shared/lines.js','shared/globe.js','shared/tour.js','shared/earth.js','shared/today.js','shared/search.js','shared/planner-content.js','shared/presence-export.js','shared/trip-export.js','shared/pack-export.js','shared/budget.js','shared/packlist.js','icons/icon-192.png','icons/icon-512.png','icons/icon-maskable-512.png','icons/apple-touch-icon.png','icons/favicon-32.png'];
const EXTRA=["https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js","https://unpkg.com/leaflet@1.9.4/dist/leaflet.css","https://unpkg.com/leaflet@1.9.4/dist/leaflet.js","https://unpkg.com/leaflet@1.9.4/dist/images/layers.png","https://unpkg.com/leaflet@1.9.4/dist/images/layers-2x.png","https://cdn.jsdelivr.net/npm/country-flag-emoji-polyfill@0.1.10/dist/TwemojiCountryFlags.woff2"];
const RULES=[["unpkg.com|fonts.googleapis.com|fonts.gstatic.com|cdn.jsdelivr.net","cf"],["openstreetmap|opentopomap|arcgisonline","tile"]];
const TILE=/openstreetmap|opentopomap|arcgisonline/;
const GLOBE=/npm\/(d3-array|d3-geo|topojson-client|world-atlas)@/;
const LIMIT=500;
self.addEventListener('install',e=>{e.waitUntil((async()=>{const c=await caches.open(V);await c.addAll(CORE.map(u=>new Request(u,{cache:'reload'})));await Promise.allSettled(EXTRA.map(u=>c.add(u)));await self.skipWaiting();})());});
self.addEventListener('activate',e=>{e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith(P)&&k!==V&&k!==T)await caches.delete(k);await self.clients.claim();})());});
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET')return;
  const u=new URL(r.url);if(u.protocol!=='https:'&&u.protocol!=='http:')return;
  let s=null;
  if(u.origin===location.origin){if(!u.pathname.startsWith(new URL(self.registration.scope).pathname)&&!u.pathname.startsWith('/shared/'))return;s='nf';}
  else if(u.host.startsWith('nominatim.'))return;/* Ortssuche nie cachen */
  else{const m=RULES.find(x=>new RegExp(x[0]).test(u.host));s=m?m[1]:null;}
  if(s)e.respondWith(handle(r,s,e));
});
async function trim(c){const k=(await c.keys()).filter(q=>TILE.test(new URL(q.url).host));for(let i=0;i<k.length-LIMIT;i++)await c.delete(k[i]);}
async function handle(r,s,ev){
  /* Globus/Equal Earth: feste Versionen, beim ersten Öffnen geladen – im Kachel-Speicher überleben sie neue App-Versionen */
  const c=await caches.open(s==='tile'||GLOBE.test(r.url)?T:V);
  const nav=r.mode==='navigate';
  const hit=await c.match(r,{ignoreSearch:nav});
    /* Speichern darf die Antwort nie verhindern (z. B. Speicher voll durch viele Kartenkacheln) */
  const net=()=>fetch(s==='nf'?new Request(r,{cache:'no-cache'}):r).then(async res=>{if(res.ok||res.type==='opaque'){try{await c.put(r,res.clone());}catch(_){}if(s==='tile')trim(c).catch(()=>{});}return res;});
  /* Bibliotheken: eine gespeicherte „opaque“-Antwort taugt nicht für Anfragen mit crossorigin/SRI (Leaflet, supabase-js) */
  if(s==='cf')return hit&&!(hit.type==='opaque'&&r.mode==='cors')?hit:net();
  if(s==='nf'){
    if(hit){
      /* sofort aus dem Speicher; Netz im Hintergrund, bei geänderter Seite/Skript/CSS die Seiten benachrichtigen */
      const old=hit.clone();
      const bg=net().then(async res=>{
        if(!res.ok||!(nav||/\.(js|css|html)$/.test(new URL(r.url).pathname)))return;
        if((await res.clone().text())!==(await old.text()))notify();
      }).catch(()=>{});
      ev.waitUntil(bg);
      return hit;
    }
    try{return await net();}
    catch(_){return (nav?await c.match('index.html'):null)||Response.error();}
  }
  if(hit){net().catch(()=>{});return hit;}
  return net();
}
/* Neue Version: einmal je 10 s an alle offenen Seiten melden (mehrere geänderte Dateien = ein Hinweis) */
let told=0;
/* Seite fragt nach dem Laden nach (die Nachricht kann vor ihrem Skript fertig sein) */
self.addEventListener('message',e=>{if(e.data&&e.data.type==='tb-check'&&told&&Date.now()-told<60000&&e.source)e.source.postMessage({type:'tb-update'});});
async function notify(){
  if(Date.now()-told<10000)return;told=Date.now();
  for(const cl of await self.clients.matchAll({type:'window'}))cl.postMessage({type:'tb-update'});
}
