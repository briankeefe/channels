const section = document.querySelector('#notifications');
const toggle = document.querySelector('#notification-toggle');
const status = document.querySelector('#notification-status');
const messages = document.querySelector('#notification-messages');
const messageOption = document.querySelector('#notification-message-option');
let registration, publicKey, enabled = false, replies = false, busy = false;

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
  messageOption.hidden = !enabled;
  messages.checked = replies;
  messages.disabled = busy || !enabled || Notification.permission !== 'granted';
  status.textContent = message || (Notification.permission === 'denied' ?
    'Notifications are blocked in your browser settings.' : enabled ? 'Enabled on this device.' : '');
}

function applyPreference(result) {
  enabled = result.enabled;
  replies = result.messages;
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
    applyPreference(sub ? await request('status', sub.toJSON()) : {enabled: false, messages: false});
    busy = false;
    paint();
  } catch {
    registration = undefined;
    section.hidden = false;
    messageOption.hidden = true;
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
      if (sub) await request('disable', {endpoint: sub.endpoint});
      applyPreference({enabled: false, messages: false});
      if (sub) await sub.unsubscribe();
    } else {
      const sub = await registration.pushManager.subscribe({applicationServerKey: publicKey, userVisibleOnly: true});
      applyPreference(await request('enable', sub.toJSON()));
    }
    busy = false;
    paint();
  } catch {
    busy = false;
    paint(Notification.permission === 'denied' ? '' : 'Could not update notifications. Try again.');
  }
};

messages.onchange = async () => {
  if (busy || !enabled || Notification.permission !== 'granted') return;
  const checked = messages.checked;
  busy = true;
  toggle.setAttribute('aria-disabled', 'true');
  messages.disabled = true;
  let error = '';
  try {
    const sub = await registration.pushManager.getSubscription();
    if (!sub) throw new Error('Missing subscription');
    applyPreference(await request('messages', {...sub.toJSON(), messages: checked}));
  } catch {
    error = 'Could not update reply alerts. Try again.';
  } finally {
    busy = false;
    paint(error);
  }
};
