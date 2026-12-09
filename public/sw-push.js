// Custom Service Worker for Push Notifications
// This file handles push events when the app is closed

self.addEventListener('install', function() {
  self.skipWaiting();
});

self.addEventListener('activate', function(event) {
  event.waitUntil((async function() {
    var shouldReloadClients = false;

    if ('caches' in self) {
      try {
        var keys = await caches.keys();
        var keep = { 'image-cache': true, 'font-cache': true };
        for (var i = 0; i < keys.length; i++) {
          var k = keys[i];
          if (!keep[k]) {
            if (
              k.indexOf('natanbarber') !== -1 ||
              k.indexOf('precache') !== -1 ||
              k.indexOf('html') !== -1
            ) {
              shouldReloadClients = true;
            }
            await caches.delete(k).catch(function() {});
          }
        }
      } catch (e) {}
    }

    await self.clients.claim();

    if (shouldReloadClients) {
      try {
        var clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (var j = 0; j < clientList.length; j++) {
          var client = clientList[j];
          try {
            client.postMessage({ type: 'SW_FORCE_RELOAD' });
          } catch (e) {}
          if ('navigate' in client && client.url) {
            try {
              await client.navigate(client.url);
            } catch (e) {}
          }
        }
      } catch (e) {}
    }
  })());
});

self.addEventListener('push', function(event) {
  console.log('[SW] Push received:', event);

  let notificationData = {
    title: 'Natan Barbershop',
    body: 'Você tem uma nova notificação',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    data: { url: '/admin' }
  };

  if (event.data) {
    try {
      const data = event.data.json();
      notificationData = {
        title: data.title || notificationData.title,
        body: data.body || notificationData.body,
        icon: data.icon || notificationData.icon,
        badge: data.badge || notificationData.badge,
        data: data.data || notificationData.data,
        tag: data.tag || 'default',
        requireInteraction: data.requireInteraction || true,
        vibrate: [200, 100, 200],
        actions: [
          { action: 'open', title: 'Abrir' },
          { action: 'dismiss', title: 'Dispensar' }
        ]
      };
    } catch (e) {
      console.error('[SW] Error parsing push data:', e);
      notificationData.body = event.data.text();
    }
  }

  const promiseChain = self.registration.showNotification(
    notificationData.title,
    notificationData
  );

  event.waitUntil(promiseChain);
});

// Handle notification click
self.addEventListener('notificationclick', function(event) {
  console.log('[SW] Notification clicked:', event);
  
  event.notification.close();

  if (event.action === 'dismiss') {
    return;
  }

  const urlToOpen = event.notification.data?.url || '/admin';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then(function(clientList) {
        // Check if there's already a window open
        for (const client of clientList) {
          if (client.url.includes(self.location.origin) && 'focus' in client) {
            client.navigate(urlToOpen);
            return client.focus();
          }
        }
        // If no window is open, open a new one
        if (clients.openWindow) {
          return clients.openWindow(urlToOpen);
        }
      })
  );
});

// Handle push subscription change
self.addEventListener('pushsubscriptionchange', function(event) {
  console.log('[SW] Push subscription changed:', event);
  
  event.waitUntil(
    self.registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U'
    })
    .then(function(subscription) {
      console.log('[SW] New subscription:', subscription);
      // Here you would send the new subscription to your server
    })
  );
});
