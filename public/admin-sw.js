/* Service worker du back-office RSA : application installable et notifications système (Windows, macOS…).
 * Aucune mise en cache : le back-office reste toujours à jour et ne fonctionne qu'en ligne. */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// Requis par certains navigateurs pour proposer l'installation ; laisse passer toutes les requêtes.
self.addEventListener('fetch', () => {});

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
