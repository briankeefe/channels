const topicId = /^(?:topic-[a-f0-9]{32}|local-[a-f0-9]{64})$/;
const eventId = /^[a-f0-9]{32}$/;
const replyId = /^reply:[1-9][0-9]{0,18}$/;

// Push delivery must not wait for every existing Channels tab to close after an update.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));

self.addEventListener('push', event => {
  let item;
  try { item = event.data?.json(); } catch { return; }
  if (typeof item?.topic !== 'string' || !topicId.test(item.topic)) return;
  const reply = typeof item.event === 'string' && replyId.test(item.event);
  if (!reply && item.test !== true && (typeof item.event !== 'string' || !eventId.test(item.event))) return;
  event.waitUntil(self.registration.showNotification('Channels', {
    body: reply ? 'New message' : item.test === true ? 'Test notification' : 'New scheduled result',
    icon: '/channels-icon-192.png',
    tag: reply ? `${item.topic}:${item.event}` : `scheduled:${item.topic}`,
    data: {topic: item.topic, event: item.event},
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const topic = event.notification.data?.topic;
  if (typeof topic !== 'string' || !topicId.test(topic)) return;
  const id = event.notification.data?.event;
  const suffix = typeof id === 'string' && eventId.test(id) ? `/${id}` : '';
  const route = typeof id === 'string' && replyId.test(id) ? '' : `/scheduled${suffix}`;
  const url = new URL(`/#/chat/${topic}${route}`, self.location.origin);
  event.waitUntil((async () => {
    const windows = await clients.matchAll({type: 'window', includeUncontrolled: true});
    const open = windows.find(window => {
      const current = new URL(window.url);
      return current.origin === url.origin && current.pathname === '/';
    });
    if (open) {
      try {
        const destination = open.url === url.href ? open : await open.navigate(url.href);
        if (destination) return await destination.focus();
      } catch {} // An existing window may close while handling the click.
    }
    return clients.openWindow(url.href);
  })());
});
