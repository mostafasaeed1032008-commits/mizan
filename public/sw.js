self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      const keyResponse = await fetch('/api/push/public-key', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!keyResponse.ok) return;

      const keyData = await keyResponse.json();
      if (!keyData.configured || typeof keyData.publicKey !== 'string') return;

      const normalized = keyData.publicKey.replace(/=+$/, '');
      if (!/^[A-Za-z0-9_-]+$/.test(normalized)) return;

      const binary = atob(normalized.replace(/-/g, '+').replace(/_/g, '/'));
      const applicationServerKey = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index++) {
        applicationServerKey[index] = binary.charCodeAt(index);
      }

      const registration = await self.registration;
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey,
        }));

      await fetch('/api/push/subscribe', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subscription.toJSON()),
      });
    } catch (error) {
      console.warn('Unable to renew Web Push subscription:', error);
    }
  })());
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'ميزان — تنبيه المتابعة',
    body: 'حان وقت العودة إلى المذاكرة وتسجيل التقدم.',
    tag: 'mizan-monitor',
    url: '/',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: typeof parsed.title === 'string' && parsed.title ? parsed.title : payload.title,
          body: typeof parsed.body === 'string' && parsed.body ? parsed.body : payload.body,
          tag: typeof parsed.tag === 'string' && parsed.tag ? parsed.tag : payload.tag,
          url: typeof parsed.url === 'string' && parsed.url ? parsed.url : payload.url,
        };
      }
    } catch {
      const text = event.data.text();
      if (text) {
        payload.body = text;
      }
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: payload.tag,
      dir: 'rtl',
      lang: 'ar',
      renotify: true,
      data: { url: payload.url },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    event.notification.data && typeof event.notification.data.url === 'string'
      ? event.notification.data.url
      : '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client && targetUrl) {
            return client.navigate(targetUrl);
          }
          return client;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
