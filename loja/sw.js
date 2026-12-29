// sw.js — cache do app para abrir offline (a impressão em si não precisa de internet).
const VERSAO = "sonhogelado-loja-v14";
const ARQUIVOS = [
  "./", "manifest.json",
  "../style.css", "../cardapio.json",
  "../js/app.js", "../js/visual.js", "../js/ble.js", "../js/escpos.js", "../js/modelos.js", "../js/pedido.js",
  "../js/pix.js", "../js/store.js", "../js/pedidoweb.js", "../js/publicar.js", "../js/acesso.js", "../js/usb.js", "../js/som.js", "../js/nuvem.js", "../js/firebase-config.js",
  "../icons/icon-192.png", "../icons/icon-512.png", "../icons/logo-print.png", "../fonts/figtree.woff2",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(ARQUIVOS.map((a) => new Request(a, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== VERSAO).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// rede primeiro, cache como reserva: atualizações aparecem logo, e offline continua funcionando.
// "no-cache" confere com o site antes de usar o cache do navegador: o GitHub Pages manda guardar
// por 10 minutos, e sem isso o app abria a versão antiga logo depois de uma atualização.
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  // só arquivos do próprio site: nunca cachear a API do GitHub nem outros domínios
  if (new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })
      .then((r) => {
        const copia = r.clone();
        caches.open(VERSAO).then((c) => c.put(e.request, copia));
        return r;
      })
      .catch(() => caches.match(e.request)),
  );
});
