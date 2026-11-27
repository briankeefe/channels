const section = document.querySelector('#notifications');
const toggle = document.querySelector('#notification-toggle');
const status = document.querySelector('#notification-status');
let registration, publicKey, enabled = false, busy = false;

async function request(action, subscription) {
  const response = await fetch('/api/notifications', {method: 'POST', cache: 'no-store',
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify({...subscription, action}),
    signal: AbortSignal.timeout(10000)});
  if (response.status === 404 && action === 'key') return null;
  if (!response.ok) throw new Error('Notification settings unavailable');
  return response.json();
}

function paint(message = '') {
  toggle.setAttribute('aria-checked', String(enabled));
  toggle.setAttribute('aria-disabled', String(busy));
  toggle.disabled = !registration || (!enabled && Notification.permission === 'denied');
  status.textContent = message || (Notification.permission === 'denied'
    ? 'Notifications are blocked in your browser settings.' : '');
}

export async function loadPushSettings() {
  if (busy) return;
  busy = true;
  toggle.disabled = true;
  try {
    const configuration = await request('key');
    if (!configuration) return;
    section.hidden = false;
    if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) {
      status.textContent = 'Not available in this browser. On iPhone or iPad, open Channels from your Home Screen.';
      return;
    }
    publicKey = Uint8Array.from(atob(configuration.publicKey.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    await navigator.serviceWorker.register('/push-worker.js');
    registration = await Promise.race([navigator.serviceWorker.ready,
      new Promise((_, reject) => setTimeout(reject, 8000))]);
    const sub = await registration.pushManager.getSubscription();
    enabled = sub ? (await request('status', sub.toJSON())).enabled : false;
    busy = false;
    paint();
  } catch {
    registration = undefined;
    section.hidden = false;
    status.textContent = 'Could not check notifications. Reopen Settings to try again.';
  } finally {
    busy = false;
  }
}

toggle.onclick = async () => {
  if (busy || !registration) return;
  busy = true;
  paint();
  try {
    if (enabled) {
      const sub = await registration.pushManager.getSubscription();
      if (sub) {
        await request('disable', {endpoint: sub.endpoint});
        enabled = false;
        await sub.unsubscribe();
      }
      enabled = false;
    } else {
      const sub = await registration.pushManager.subscribe({applicationServerKey: publicKey, userVisibleOnly: true});
      await request('enable', sub.toJSON());
      enabled = true;
    }
    busy = false;
    paint();
  } catch {
    busy = false;
    paint(Notification.permission === 'denied' ? '' : 'Could not update notifications. Try again.');
  }
};
