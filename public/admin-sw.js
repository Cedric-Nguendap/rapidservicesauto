/* Service worker du back-office RSA : application installable, notifications système et mode hors ligne.
 *
 * Les pages du back-office ne sont JAMAIS mises en cache : elles viennent toujours du serveur. Seule l'application
 * hors ligne (/admin-hors-ligne), qui ne contient aucune donnée, est conservée, et uniquement sur les appareils où une
 * personne a activé ce mode. Elle prend le relais quand le serveur est injoignable. */

const CACHE = 'rsa-hors-ligne';
const SHELL = '/admin-hors-ligne';
const BRAND = ['/brand/logo-rsa-compact.png', '/brand/app-96.png', '/brand/app-192.png', '/admin.webmanifest'];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

async function download(url) {
  const response = await fetch(url, { cache: url === SHELL ? 'no-store' : 'default' });
  if (!response.ok || response.redirected) throw new Error(`Téléchargement impossible : ${url}`);
  return response;
}

/** Enregistre l'application hors ligne et tous ses fichiers. L'ancienne version reste en place tant que tout n'est pas là. */
async function storeShell() {
  const cache = await caches.open(CACHE);
  const page = await download(SHELL);
  const html = await page.clone().text();
  const assets = new Set(BRAND);
  for (const [, path] of html.matchAll(/(?:\/_next\/)?(static\/(?:chunks|css|media)\/[^"'\\\s<>)?]+)/g)) assets.add(`/_next/${path}`);

  const files = new Map();
  const add = async (url) => {
    const response = (await cache.match(url)) || (await download(url));
    files.set(url, response);
    if (!url.endsWith('.css')) return;
    const css = await response.clone().text();
    const fonts = [...css.matchAll(/url\(["']?([^"')]+)["']?\)/g)]
      .map(([, ref]) => new URL(ref, new URL(url, self.location.origin)))
      .filter((font) => font.origin === self.location.origin && font.pathname.startsWith('/_next/') && !files.has(font.pathname));
    await Promise.all(fonts.map((font) => add(font.pathname)));
  };
  await Promise.all([...assets].map(add));

  await Promise.all([...files].map(([url, response]) => cache.put(url, response)));
  await cache.put(SHELL, page);
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url);
    if (pathname !== SHELL && !files.has(pathname)) await cache.delete(request);
  }
}

const stored = (path) => caches.open(CACHE).then((cache) => cache.match(path));

/** Serveur injoignable : l'application hors ligne si elle est installée, sinon la page d'erreur habituelle. */
async function openBackOffice(request) {
  let response;
  // Second essai : une micro-coupure ne doit pas faire basculer un poste hors ligne.
  for (const delay of [0, 700]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      response = await fetch(request);
      if (response.status < 502 || response.status > 504) return response;
    } catch {
      response = Response.error();
    }
  }
  return (await stored(SHELL)) ? Response.redirect(SHELL, 302) : response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    if (url.pathname === SHELL) {
      event.respondWith(stored(SHELL).then((hit) => hit || fetch(request)));
    } else if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) {
      event.respondWith(openBackOffice(request));
    }
  } else if (url.pathname.startsWith('/_next/static/') || BRAND.includes(url.pathname)) {
    event.respondWith(stored(url.pathname).then((hit) => hit || fetch(request)));
  }
});

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'rsa:hors-ligne') return;
  const port = event.ports[0];
  event.waitUntil(storeShell().then(() => port?.postMessage({ ok: true }), () => port?.postMessage({ ok: false })));
});

// Clic sur une notification système : ramène la fenêtre du back-office au premier plan sur la bonne page.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/admin', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find((client) => new URL(client.url).pathname.startsWith('/admin'));
    if (open) {
      await open.focus();
      if ('navigate' in open) await open.navigate(target).catch(() => open.postMessage({ type: 'rsa:navigate', url: target }));
      return;
    }
    await self.clients.openWindow(target);
  })());
});
