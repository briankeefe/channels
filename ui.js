import {HermesClient, requestId, IMAGE_TYPES, IMAGE_LIMIT, IMAGE_BYTES} from './hermes-client.js';
import {clearView, openWorkspace, renderMessages, revealScheduled, setViewedTopic, setWorkspaceTopicName} from './channels-view.js';
import {loadPushSettings} from './push-settings.js';

const $ = selector => document.querySelector(selector);
const app = $('#app'), draft = $('#draft'), send = $('#send'), stop = $('#stop'), resume = $('#resume');
const picker = $('#image-picker'), addImage = $('#add-image'), draftImages = $('#draft-images');
const search = $('#search'), files = $('#files'), menu = $('#topic-actions'), overflow = $('#topic-overflow');
const switcher = $('#switcher'), topicsBack = $('#topics-back'), topicRows = $('#topic-rows');
const taskDialog = $('#topic-task'), nameField = $('#topic-name'), taskError = $('#topic-error');
const taskSubmit = $('#topic-submit'), newTopic = $('#new-topic'), settings = $('#options');
const editInstructions = $('#topic-instructions'), instructionField = $('#topic-instruction-text');
const editModel = $('#topic-model'), familyField = $('#topic-family'), effortField = $('#topic-effort');
const modelStatus = $('#topic-model-status');
const modelDialog = $('#topic-model-settings'), modelSave = $('#topic-model-save'), modelError = $('#topic-model-error');
const effortLabels = {none: 'Off', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max'};
const rename = $('#topic-rename'), pin = $('#topic-pin'), fresh = $('#topic-fresh'), review = $('#review-draft');
const compact = matchMedia('(max-width:740px), (orientation:landscape) and (max-height:600px)');
const topicsHash = '#/topics', chatHash = '#/chat/';
const drafts = new Map(), topicButtons = new Map(), operations = new Map();
const deliveryMarkers = new Map(), stopRequested = new Set(), notices = new Map();
const historyChecks = [250, 750, 1500];
let topics = new Map(), registryKnown = false, routeReady = false, current, connection, account, client;
let modelView;
let phase = 'disconnected', topicsNote = '', creation, menuOpener, suspended = false, backPending = false;
let retryTimer, retryDelay = 1000;
let actionView;
let pickerOwner;

function text(element, value) {
  if (element.textContent !== value) element.textContent = value;
}
function operationKey(id) { return JSON.stringify([account, id]); }
// Only the submission ID and whether Hermes acknowledged it survive reload.
// Neither is ever used to submit again.
function marker(id) {
  if (!deliveryMarkers.has(id)) {
    let delivery;
    try {
      const stored = sessionStorage.getItem(`channels.webapp.delivery:${id}`);
      const match = /^(accepted:)?([a-f0-9]{32})$/.exec(stored ?? '');
      if (match) delivery = {submissionId: match[2], admitted: Boolean(match[1]), checks: 0};
    } catch {}
    deliveryMarkers.set(id, delivery);
  }
  return deliveryMarkers.get(id);
}
function markDelivery(id, submissionId, admitted = false) {
  deliveryMarkers.set(id, submissionId ? {submissionId, admitted, checks: 0} : undefined);
  try {
    if (submissionId) sessionStorage.setItem(`channels.webapp.delivery:${id}`, admitted ? `accepted:${submissionId}` : submissionId);
    else sessionStorage.removeItem(`channels.webapp.delivery:${id}`);
  } catch {} // The in-document guard still applies if tab storage is unavailable.
}

function clearDraft(id) {
  for (const item of drafts.get(id)?.images ?? []) URL.revokeObjectURL(item.url);
  drafts.delete(id);
  if (current?.id === id) {
    draft.value = '';
    renderDraftImages();
  }
}

function renderDraftImages() {
  const owner = current;
  const composition = owner && drafts.get(owner.id);
  draftImages.replaceChildren();
  for (const item of composition?.images ?? []) {
    const chip = document.createElement('div');
    chip.className = 'draft-image';
    const thumb = document.createElement('img');
    thumb.alt = '';
    thumb.src = item.url;
    thumb.onerror = () => {
      item.invalid = true;
      if (current === owner && composition.images.includes(item)) {
        notices.set(operationKey(owner.id), 'This image can’t be previewed. Remove it to send the draft.');
        controls();
      }
    };
    const name = document.createElement('span');
    name.textContent = item.file.name;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Remove ${item.file.name}`);
    remove.onclick = () => {
      if (current !== owner || draft.readOnly) return;
      composition.images.splice(composition.images.indexOf(item), 1);
      delete composition.submissionId;
      URL.revokeObjectURL(item.url);
      if (!composition.value && !composition.images.length) drafts.delete(owner.id);
      notices.delete(operationKey(owner.id));
      renderDraftImages();
      controls();
      (draftImages.querySelector('button') ?? addImage).focus();
    };
    chip.append(thumb, name, remove);
    draftImages.append(chip);
  }
  draftImages.hidden = !draftImages.childElementCount;
}

function controls() {
  const ready = phase === 'ready';
  const topic = current;
  const key = topic && operationKey(topic.id);
  const op = key && operations.get(key);
  const confirmed = ready && topic?.fresh && Boolean(topic.snapshot?.fence) && !op;
  const busy = topic?.snapshot?.busy;
  const delivery = topic && marker(topic.id);
  const awaitingHistory = delivery?.admitted && delivery.checks < historyChecks.length;
  const deliveryPending = Boolean(delivery);
  const starting = phase === 'connecting';
  const pendingStop = stopRequested.has(key);
  const unresolved = deliveryPending && op !== 'send';
  const missingAccepted = unresolved && delivery.admitted && !awaitingHistory && !busy && topic.fresh;
  const composition = topic && drafts.get(topic.id);
  const staleDraft = composition && topic.snapshot && composition.fence !== topic.snapshot.fence;
  draft.disabled = !topic?.snapshot;
  draft.readOnly = op === 'send';
  addImage.disabled = !topic?.snapshot || draft.readOnly;
  for (const button of draftImages.querySelectorAll('button')) button.disabled = draft.readOnly;
  const images = composition?.images ?? [];
  send.disabled = !confirmed || busy || deliveryPending || !composition || staleDraft ||
    images.some(item => item.invalid) || (!draft.value.trim() && !images.length);
  review.hidden = !confirmed || !staleDraft;
  stop.hidden = !busy;
  search.disabled = files.disabled = !topic?.snapshot;
  newTopic.disabled = !ready || backPending || Boolean(creation);
  const kind = taskDialog.dataset.kind;
  const staleAction = taskDialog.open && actionView && (current !== actionView.view || connection !== actionView.owner ||
    topic?.snapshot?.fence !== actionView.fence || topic.topic.name !== actionView.name ||
    Boolean(topic.topic.pinned) !== actionView.pinned ||
    (kind === 'instructions' && topic.topic.instructions !== actionView.instructions));
  rename.disabled = pin.disabled = editInstructions.disabled = !confirmed || Boolean(staleAction);
  editModel.disabled = !confirmed;
  text(pin.querySelector('span'), topic?.topic.pinned ? 'Unpin topic' : 'Pin topic');
  stop.disabled = rename.disabled || !busy || pendingStop;
  fresh.disabled = rename.disabled || busy || deliveryPending;
  const actionNote = staleAction ? 'This view has changed. Close this dialog and try again.' :
    !ready || topic?.readFailed ? 'Reconnect before changing this topic.' :
    !confirmed ? 'Checking current history…' :
    awaitingHistory ? 'Wait for history before starting fresh.' :
    deliveryPending ? 'Check the previous message before starting fresh.' : busy ? 'Wait for the reply to finish before starting fresh.' : '';
  text($('#action-note'), actionNote);
  nameField.disabled = (kind !== 'create' && kind !== 'rename') || !ready || Boolean(creation);
  instructionField.disabled = kind !== 'instructions' || editInstructions.disabled;
  if (modelDialog.open) {
    const staleModel = topic !== modelView.view || connection !== modelView.owner ||
      topic.snapshot?.fence !== modelView.fence || topic.topic.name !== modelView.name ||
      topic.topic.family !== modelView.family || topic.topic.effort !== modelView.effort;
    familyField.disabled = !confirmed || staleModel || modelView.modelLoading;
    effortField.disabled = familyField.disabled || effortField.options.length === 1;
    modelSave.disabled = familyField.disabled || familyField.selectedOptions[0]?.disabled ||
      effortField.selectedOptions[0]?.disabled || (familyField.value === modelView.family && effortField.value === modelView.effort);
    text(modelError, staleModel ? 'This topic has changed. Go back and reopen settings.' :
      !confirmed ? 'Checking the current topic…' : '');
  }
  taskSubmit.disabled = kind === 'fresh' ? fresh.disabled : kind === 'instructions' ? instructionField.disabled :
    nameField.disabled || !nameField.value.trim() || (kind === 'rename' && rename.disabled);
  if (kind !== 'create' && taskDialog.open) text(taskError, taskSubmit.disabled ? actionNote : '');
  $('#topics-empty').hidden = !registryKnown || topics.size > 0;
  $('#topics-skeleton').hidden = registryKnown;
  $('#topics-rows-state').setAttribute('aria-busy', String(!ready));
  $('#topics-resume').hidden = !ready || !topicsNote;
  resume.hidden = !ready || !topic?.readFailed;
  const recovery = !navigator.onLine ? 'Offline. Reconnecting when back online…' : 'Reconnecting…';
  text($('#topics-status'), ready ? topicsNote : registryKnown || !starting ? recovery : 'Connecting to Hermes…');
  const label = !ready ? recovery : topic?.readFailed ? 'History unavailable' :
    op === 'send' ? 'Sending…' : op === 'stop' ? 'Stopping…' :
    op ? 'Updating topic…' :
    !topic?.fresh ? (topic?.snapshot ? 'Checking history…' : 'Loading thread…') :
    pendingStop ? 'Stopping…' : busy ? 'Receiving reply' : awaitingHistory ? 'Waiting for history…' : 'Ready';
  text($('#chat-status'), label);
  $('#chat-status').classList.toggle('sr', ready);
  $('#typing-indicator').hidden = !ready || topic?.readFailed || !busy || op === 'send' || op === 'stop' || pendingStop;
  $('#feed').setAttribute('aria-busy', String(Boolean(topic && ready && !topic.fresh && !topic.readFailed)));
  const deliveryNotice = missingAccepted
    ? 'Hermes accepted the message, but it isn’t in history. Check the thread before resuming. Nothing will be resent.'
    : unresolved && !delivery.admitted
      ? 'Delivery wasn’t confirmed. Check the message history before resuming. Nothing will be resent.' : '';
  text($('#notice'), [
    ready && (topic?.readFailed ? 'Could not load this conversation. Try again.' : key && notices.get(key)),
    deliveryNotice,
    ready && topicsNote,
    staleDraft ? 'This draft was written in an earlier context. Review the conversation before using it here.' : '',
  ].filter(Boolean).join(' '));
  $('#resume-sending').hidden = !confirmed || busy || !(missingAccepted || (unresolved && !delivery.admitted));
}

function updateCurrentRow() {
  for (const [id, button] of topicButtons) {
    if (current?.id === id) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
}
function renderTopics() {
  const template = $('#topic-row');
  for (const [id, button] of topicButtons) {
    if (!topics.has(id)) {
      button.parentElement.remove();
      topicButtons.delete(id);
    }
  }
  let cursor = topicRows.firstElementChild;
  const focus = document.activeElement;
  for (const [id, topic] of topics) {
    let button = topicButtons.get(id);
    if (!button) {
      const row = template.content.firstElementChild.cloneNode(true);
      button = row.querySelector('button');
      button.dataset.topicId = id;
      button.onclick = () => visit(id);
      topicButtons.set(id, button);
    }
    text(button.querySelector('.topic-name'), topic.name);
    const source = button.querySelector('.name-source');
    const label = topic.nameSource === 'fallback' ? 'Suggested name' : topic.nameSource === 'directory' ? 'Directory name' : '';
    text(source, label);
    source.hidden = !label;
    button.querySelector('.pin-mark').hidden = !topic.pinned;
    const badge = button.querySelector('.unread-mark');
    const count = topic.unreadCount;
    badge.hidden = !topic.unread;
    if (topic.unread) {
      text(badge.querySelector('.unread-count'), count > 0 && count <= 9 ? String(count) : '');
      text(badge.querySelector('.sr'), count ? `${count} unread` : 'Unread');
    }
    const row = button.parentElement;
    if (row === cursor) cursor = cursor.nextElementSibling;
    else topicRows.insertBefore(row, cursor);
  }
  if (focus !== document.activeElement && focus?.isConnected && topicRows.contains(focus)) focus.focus({preventScroll: true});
  updateCurrentRow();
  controls();
}
function setTitle(name) {
  text($('#title'), name);
  text(switcher.querySelector('.switch-name'), name);
  setWorkspaceTopicName(name);
  document.title = `${name || 'Topics'} · Hermes Channels`;
}

function showRoute(id, focus = false) {
  const topic = topics.get(id);
  if ((current?.id ?? null) === id) {
    if (current) {
      current.topic = topic;
      setTitle(topic.name);
    }
    return;
  }
  if (taskDialog.open) taskDialog.close();
  menu.hidePopover();
  const previous = current?.id;
  clearTimeout(current?.historyCheck);
  current = topic ? {id, topic, snapshot: null, fresh: false, dirty: false, readFailed: false} : null;
  setViewedTopic(current ? id : null);
  app.dataset.page = current ? 'chat' : 'topics';
  setTitle(topic?.name || '');
  draft.value = drafts.get(id)?.value ?? '';
  renderDraftImages();
  updateCurrentRow();
  if (current) refreshCurrent();
  controls();
  if (focus) {
    const destination = current ? $('#feed') : topicButtons.get(previous) ?? $('#topics-title');
    destination.focus({preventScroll: true});
  }
}
function applyLocation(focus = false) {
  if (!registryKnown) return;
  let id = null;
  let scheduled;
  if (location.hash.startsWith(chatHash)) {
    const route = location.hash.slice(chatHash.length);
    const landing = /^([^/]+)\/scheduled(?:\/([a-f0-9]{32}))?$/.exec(route);
    try { id = decodeURIComponent(landing?.[1] ?? route); } catch {}
    if (landing && topics.has(id)) scheduled = landing[2] ?? '';
  } else if (!routeReady && !location.hash && !compact.matches) {
    id = topics.keys().next().value ?? null;
  }
  if (!topics.has(id)) id = null;
  const hash = id === null ? topicsHash : chatHash + encodeURIComponent(id);
  if (location.hash !== hash) history.replaceState(history.state, '', hash);
  routeReady = true;
  showRoute(id, focus && scheduled === undefined);
  if (scheduled !== undefined) {
    current.scheduled = scheduled;
    refreshCurrent();
  }
}
function visit(id) {
  if (backPending || !topics.has(id) || current?.id === id) return;
  const fromTopics = location.hash === topicsHash;
  history[fromTopics ? 'pushState' : 'replaceState']({channelsTopicsParent: fromTopics || history.state?.channelsTopicsParent === true}, '', chatHash + encodeURIComponent(id));
  showRoute(id, true);
}
window.addEventListener('popstate', () => {
  backPending = false;
  applyLocation(true);
  if (!current) refreshTopics();
  controls();
});
topicsBack.onclick = () => {
  if (!current) return;
  // Render synchronously to make a second click harmless while Back is queued.
  if (history.state?.channelsTopicsParent === true) {
    backPending = true;
    history.back();
  }
  else history.replaceState(null, '', topicsHash);
  showRoute(null, true);
  if (!backPending) refreshTopics();
};

// listTopics is the authority for both labels and pinned/recent order.
// A newer notification invalidates any listing still in flight.
async function refreshTopics() {
  if (phase !== 'ready') return;
  const owner = connection;
  owner.listDirty = true;
  if (owner.listing) return;
  owner.listing = true;
  try {
    while (connection === owner && owner.listDirty) {
      owner.listDirty = false;
      const listing = await owner.client.listTopics();
      if (connection !== owner || owner.listDirty) continue;
      const previousUnread = current?.topic.unread;
      topics = new Map(listing.map(topic => [String(topic.id), topic]));
      topicsNote = '';
      if (!backPending) applyLocation();
      renderTopics();
      if (current?.topic.unread && current.topic.unread !== previousUnread) refreshCurrent();
    }
  } catch {
    if (connection === owner) {
      topicsNote = 'Could not refresh Topics. The list may be out of date.';
      controls();
    }
  } finally {
    owner.listing = false;
  }
}

// Only the current connection can publish its reads. Serialize openTopic on
// that connection because opening a different topic can change its subscription.
function refreshCurrent() {
  if (!current || phase !== 'ready') return;
  current.fresh = false;
  current.dirty = true;
  current.readFailed = false;
  controls();
  void readCurrent(connection);
}
async function readCurrent(owner) {
  if (owner.reading) return;
  owner.reading = true;
  try {
    while (connection === owner && current?.dirty) {
      const target = current;
      target.dirty = false;
      try {
        const snapshot = await owner.client.openTopic(target.topic.id);
        if (connection !== owner || current !== target) continue;
        target.snapshot = snapshot;
        // A change during a read requires another read before enabling Send.
        target.fresh = !target.dirty;
        target.readFailed = false;
        if (target.fresh && !snapshot.busy) stopRequested.delete(operationKey(target.id));
        if (target.fresh) reconcileDelivery(owner, target);
        renderMessages(snapshot.messages);
        if (target.fresh && target.scheduled !== undefined) {
          revealScheduled(snapshot.messages, target.scheduled);
          delete target.scheduled;
        }
        const unread = target.topic.unread;
        if (target.fresh && unread && !document.hidden && !settings.open &&
            snapshot.messages.some(row => row.event === unread)) {
          void owner.client.readTopic(target.id, unread).catch(() => {});
        }
      } catch {
        if (connection !== owner || current !== target) continue;
        target.fresh = false;
        target.readFailed = !target.dirty;
      }
      controls();
    }
  } finally {
    owner.reading = false;
  }
}
function reconcileDelivery(owner, target) {
  const {id, snapshot} = target;
  const delivery = marker(id);
  if (delivery && snapshot.messages.some(row => row.role === 'user' && row.submissionId === delivery.submissionId)) {
    markDelivery(id, null);
    if (drafts.get(id)?.submissionId === delivery.submissionId) clearDraft(id);
  }
  if (marker(id) !== delivery || snapshot.busy) {
    clearTimeout(target.historyCheck);
    target.historyCheck = undefined;
    return;
  }
  if (!delivery?.admitted || delivery.checks >= historyChecks.length || target.historyCheck !== undefined) return;
  // Admission can precede both the busy event and the transcript. Probe only
  // the visible idle topic, without depending on another event arriving.
  target.historyCheck = setTimeout(() => {
    target.historyCheck = undefined;
    if (connection !== owner || current !== target || !target.fresh || marker(id) !== delivery) return;
    delivery.checks++;
    refreshCurrent();
  }, historyChecks[delivery.checks]);
}
function closeConnection() {
  const owner = connection;
  connection = null;
  if (current) {
    clearTimeout(current.historyCheck);
    current.historyCheck = undefined;
    current.fresh = false;
  }
  owner?.auth.abort();
  owner?.client?.disconnect();
}
function disconnected() {
  if (!navigator.onLine) {
    clearTimeout(retryTimer);
    retryTimer = undefined;
  }
  closeConnection();
  phase = 'disconnected';
  controls();
  if (suspended || !navigator.onLine || retryTimer !== undefined) return;
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    void connect();
  }, retryDelay);
  retryDelay = Math.min(30000, retryDelay * 2);
}
function clearAccount() {
  menu.hidePopover();
  if (taskDialog.open) taskDialog.close();
  actionView = null;
  if (settings.open) settings.close();
  if (modelDialog.open) modelDialog.close();
  modelView = null;
  client?.close();
  client = null;
  deliveryMarkers.clear();
  current = null;
  account = null;
  registryKnown = false;
  topics = new Map();
  topicsNote = '';
  backPending = false;
  for (const id of drafts.keys()) clearDraft(id);
  renderDraftImages();
  pickerOwner = undefined;
  picker.value = '';
  notices.clear();
  stopRequested.clear();
  clearView();
  app.dataset.page = 'topics';
  setTitle('');
  draft.value = '';
  $('#account').hidden = true;
  renderTopics();
}
async function connect() {
  if (suspended || phase === 'connecting' || !navigator.onLine) return;
  clearTimeout(retryTimer);
  retryTimer = undefined;
  closeConnection();
  const owner = {auth: new AbortController(), client: null, reading: false, created: new Map()};
  connection = owner;
  phase = 'connecting';
  controls();
  try {
    const signal = AbortSignal.any([owner.auth.signal, AbortSignal.timeout(10000)]);
    const response = await fetch('/api/auth/me', {credentials: 'same-origin', cache: 'no-store', signal});
    if (connection !== owner) return;
    if (response.status === 401 || response.status === 403) {
      clearAccount();
      const next = `${location.pathname}${location.search}${location.hash}`;
      location.replace(`/login?${new URLSearchParams({next})}`);
      return;
    }
    if (!response.ok) throw new Error('Auth unavailable');
    const identity = await response.json();
    if (connection !== owner) return;
    if (!identity?.user_id) throw new Error('No verified identity');
    const verified = JSON.stringify([identity.provider, identity.org_id, identity.user_id]);
    if (account !== null && account !== verified) clearAccount();
    account = verified;
    $('#account').hidden = false;
    if (!client) {
      const active = new HermesClient({
        onChange(id) {
          if (connection?.client !== active) return;
          if (current?.id === id) refreshCurrent();
          refreshTopics();
        },
        onDisconnect() {
          if (connection?.client === active) disconnected();
        },
      });
      client = active;
    }
    owner.client = client;
    await owner.client.connect();
    if (connection !== owner) return;
    const listing = await owner.client.listTopics();
    if (connection !== owner) return;
    topics = new Map(listing.map(topic => [String(topic.id), topic]));
    for (const [id, topic] of owner.created) topics.set(id, topic);
    owner.created.clear();
    registryKnown = true;
    topicsNote = '';
    phase = 'ready';
    retryDelay = 1000;
    const previous = current;
    renderTopics();
    applyLocation();
    if (current && current === previous) refreshCurrent();
  } catch {
    if (connection === owner) disconnected();
  }
}
resume.onclick = refreshCurrent;
$('#topics-resume').onclick = refreshTopics;
window.addEventListener('focus', () => {
  if (phase === 'disconnected') void connect();
  refreshTopics();
  refreshCurrent();
});
function reconnectIfNeeded() {
  if (phase === 'disconnected') void connect();
}
window.addEventListener('online', reconnectIfNeeded);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    reconnectIfNeeded();
    refreshTopics();
    refreshCurrent();
  }
});
window.addEventListener('offline', disconnected);
window.addEventListener('pagehide', () => {
  suspended = true;
  clearTimeout(retryTimer);
  retryTimer = undefined;
  retryDelay = 1000;
  closeConnection();
  phase = 'disconnected';
  clearAccount();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) {
    suspended = false;
    void connect();
  }
});

function captureTopicAction() {
  return {view: current, owner: connection, fence: current.snapshot.fence,
    name: current.topic.name, pinned: Boolean(current.topic.pinned), instructions: current.topic.instructions,
    family: current.topic.family, effort: current.topic.effort};
}

function renderEfforts(intent, selected = '') {
  const levels = intent.families.find(choice => choice.id === familyField.value)?.levels ?? [];
  effortField.replaceChildren(new Option('Hermes default', ''), ...levels.map(level => new Option(effortLabels[level], level)));
  if (selected && !levels.includes(selected)) {
    const option = new Option('Saved level unavailable', selected);
    option.disabled = true;
    effortField.append(option);
  }
  effortField.value = selected;
}

async function loadModelOptions(intent) {
  intent.modelLoading = true;
  intent.families = [];
  familyField.replaceChildren(new Option('Hermes default', ''));
  renderEfforts(intent);
  text(modelStatus, 'Checking signed-in providers…');
  controls();
  let status = '';
  try {
    intent.families = await intent.owner.client.modelOptions();
    if (!intent.families.length) status = 'No Codex or Claude families available. Check provider sign-in in Hermes.';
  } catch {
    status = 'Couldn’t check signed-in providers. Reopen to try again.';
  }
  if (!modelDialog.open || modelView !== intent) return;
  intent.modelLoading = false;
  for (const choice of intent.families) familyField.add(new Option(choice.label, choice.id));
  if (intent.family && !intent.families.some(choice => choice.id === intent.family)) {
    const option = new Option('Saved family unavailable', intent.family);
    option.disabled = true;
    familyField.add(option);
  }
  familyField.value = intent.family;
  renderEfforts(intent, intent.effort);
  text(modelStatus, status);
  controls();
}

function openTask(kind) {
  if (taskDialog.open) return;
  menu.hidePopover();
  taskDialog.dataset.kind = kind;
  const isFresh = kind === 'fresh', isRename = kind === 'rename', isInstructions = kind === 'instructions';
  // Freeze the reviewed context at dialog entry, not while the menu is browsing live state.
  actionView = kind === 'create' ? null : captureTopicAction();
  const title = isFresh ? 'Start fresh?' : isRename ? 'Rename topic' : isInstructions ? 'Topic instructions' : 'New topic';
  text($('#topic-task-title'), title);
  const note = isFresh ? (actionView.view.snapshot.messages.length
    ? `In “${actionView.name}”, Hermes won’t receive earlier messages as conversation history. You can still scroll back to them here. This can’t be undone.`
    : `Start a new context in “${actionView.name}”. There are no earlier messages here.`)
    : isRename ? 'Change the topic name everywhere. Its bookmark stays the same.'
    : isInstructions ? 'Applies with each new message, even after Start fresh. Included in Hermes history.'
    : 'Start a separate conversation in your workspace.';
  text($('#topic-task-note'), note);
  $('#create-fields').hidden = isFresh || isInstructions;
  $('#instruction-fields').hidden = !isInstructions;
  nameField.value = isRename ? actionView.name : '';
  instructionField.value = isInstructions ? actionView.instructions : '';
  text(taskSubmit, isFresh ? 'Start fresh' : isRename ? 'Save name' : isInstructions ? 'Save instructions' : 'Create topic');
  text(taskError, '');
  taskDialog.showModal();
  controls();
  if (isFresh) $('#topic-cancel').focus();
  else if (isInstructions) instructionField.focus();
  else {
    nameField.focus();
    if (isRename) nameField.select();
  }
}
newTopic.onclick = () => { if (!newTopic.disabled) openTask('create'); };
rename.onclick = () => { if (!rename.disabled) openTask('rename'); };
editInstructions.onclick = () => { if (!editInstructions.disabled) openTask('instructions'); };
editModel.onclick = () => {
  if (editModel.disabled || modelDialog.open) return;
  menu.hidePopover();
  modelView = captureTopicAction();
  text($('#topic-model-name'), modelView.name);
  menuOpener?.focus({preventScroll: true});
  modelDialog.showModal();
  void loadModelOptions(modelView);
};
$('#topic-model-back').onclick = $('#topic-model-cancel').onclick = () => modelDialog.close();
familyField.onchange = () => { renderEfforts(modelView); controls(); };
$('#topic-model-form').onsubmit = event => {
  event.preventDefault();
  if (!modelDialog.open || modelSave.disabled) return;
  modelDialog.close();
  void changeTopic('model', modelView, [familyField.value, effortField.value]);
};
modelDialog.addEventListener('close', () => {
  if (!modelDialog.open) modelView = null;
});
effortField.onchange = controls;
fresh.onclick = () => { if (!fresh.disabled) openTask('fresh'); };
pin.onclick = () => {
  if (pin.disabled) return;
  const intent = captureTopicAction();
  menu.hidePopover();
  void changeTopic('pin', intent);
};
$('#topic-back').onclick = $('#topic-cancel').onclick = () => taskDialog.close();
nameField.oninput = controls;
$('#topic-form').onsubmit = async event => {
  event.preventDefault();
  if (taskSubmit.disabled || !taskDialog.open) return;
  const kind = taskDialog.dataset.kind;
  const name = (kind === 'instructions' ? instructionField.value : nameField.value).trim();
  if (kind !== 'create') {
    taskDialog.close();
    await changeTopic(kind, actionView, name);
    return;
  }
  const start = {owner: connection, account, hash: location.hash, current};
  creation = start;
  text(taskError, 'Creating topic…');
  controls();
  try {
    const topic = await start.owner.client.createTopic(name);
    if (suspended || account !== start.account) return;
    const id = String(topic.id);
    topics.set(id, topic);
    if (phase === 'connecting') connection.created.set(id, topic);
    topicsNote = '';
    renderTopics();
    if (taskDialog.open && taskDialog.dataset.kind === 'create' && connection === start.owner && current === start.current && location.hash === start.hash) {
      taskDialog.close();
      visit(id);
    }
    refreshTopics();
  } catch {
    if (suspended || account !== start.account) return;
    if (taskDialog.open && taskDialog.dataset.kind === 'create') taskDialog.close();
    topicsNote = 'Topic creation wasn’t confirmed. Check Topics before trying again.';
    if (connection === start.owner) disconnected();
  } finally {
    creation = null;
    controls();
  }
};

async function changeTopic(kind, {view, owner, fence, pinned, instructions, family, effort}, name) {
  const id = view.id, actor = account, key = operationKey(id);
  operations.set(key, kind);
  notices.delete(key);
  controls();
  try {
    if (kind === 'pin') await owner.client.pinTopic(id, !pinned, fence);
    else if (kind === 'rename') await owner.client.renameTopic(id, name, fence);
    else if (kind === 'instructions') await owner.client.setInstructions(id, name, instructions, fence);
    else if (kind === 'model') await owner.client.setModel(id, ...name, [family, effort], fence);
    else await owner.client.freshTopic(id, fence);
    if (account === actor && kind !== 'fresh') {
      notices.set(key, kind === 'instructions' ? 'Topic instructions saved.' :
        kind === 'model' ? 'Model settings saved.' :
        kind === 'rename' ? 'Topic renamed.' : pinned ? 'Topic unpinned.' : 'Topic pinned.');
    }
  } catch (error) {
    if (account === actor) notices.set(key, kind === 'model' && ['topic_model_unavailable', 'model_options_unavailable'].includes(error.reason)
      ? 'Model settings weren’t saved. Check Model and thinking in Topic actions.'
      : 'The change wasn’t confirmed. Check Topics and the conversation before trying again.');
  } finally {
    operations.delete(key);
    if (account === actor) {
      refreshTopics();
      if (current?.id === id) refreshCurrent();
    }
    controls();
  }
}

async function chatAction(action) {
  if ((action === 'send' ? send : stop).disabled) return;
  const {id, snapshot} = current;
  const actor = account, key = operationKey(id), owner = connection;
  const composition = drafts.get(id);
  const submissionId = action === 'send' ? requestId() : null;
  operations.set(key, action);
  notices.delete(key);
  controls();
  try {
    if (submissionId) {
      composition.submissionId = submissionId;
      const admitted = await owner.client.send(id, composition.value.trim(), submissionId, composition.fence, composition.images,
        () => { if (account === actor) markDelivery(id, submissionId); });
      if (account === actor) {
        if (marker(id)?.submissionId === submissionId) markDelivery(id, admitted ? submissionId : null, admitted);
        if (drafts.get(id) === composition) clearDraft(id);
      }
    } else {
      await owner.client.stop(id, snapshot.fence);
      if (account === actor) stopRequested.add(key);
    }
  } catch (error) {
    if (submissionId && error?.notSubmitted === true && account === actor) {
      markDelivery(id, null);
      notices.set(key, error.modelNotice ?? error.imageNotice ??
        'Not sent. Your draft is intact. Check the current conversation before trying again.');
    } else if (!submissionId && account === actor) {
      notices.set(key, 'Stop wasn’t confirmed. Check the current reply before trying again.');
    }
  } finally {
    operations.delete(key);
    if (account === actor) refreshTopics();
    if (current?.id === id && key === operationKey(id)) refreshCurrent();
    controls();
  }
}
$('#composer').onsubmit = event => { event.preventDefault(); void chatAction('send'); };
stop.onclick = () => void chatAction('stop');
addImage.onclick = () => {
  pickerOwner = current;
  picker.click();
};
picker.onchange = () => {
  const picked = Array.from(picker.files);
  picker.value = '';
  if (!current || pickerOwner !== current || addImage.disabled || !picked.length) return;
  const key = operationKey(current.id);
  const composition = drafts.get(current.id) ?? {value: draft.value, fence: current.snapshot.fence, images: []};
  const failure = composition.images.length + picked.length > IMAGE_LIMIT ? `Choose up to ${IMAGE_LIMIT} images.` :
    picked.some(file => !IMAGE_TYPES.includes(file.type)) ? 'Choose a PNG, JPEG, GIF or WebP image.' :
    picked.some(file => file.size === 0 || file.size > IMAGE_BYTES) ? 'Choose images between 1 byte and 5 MiB each.' : '';
  if (failure) notices.set(key, failure);
  else {
    for (const file of picked) composition.images.push({file, url: URL.createObjectURL(file)});
    delete composition.submissionId;
    drafts.set(current.id, composition);
    notices.delete(key);
    renderDraftImages();
  }
  controls();
};
draft.oninput = () => {
  if (current) {
    const composition = drafts.get(current.id) ?? {fence: current.snapshot.fence, images: []};
    composition.value = draft.value;
    delete composition.submissionId;
    if (draft.value || composition.images.length) drafts.set(current.id, composition);
    else drafts.delete(current.id);
  }
  controls();
};
draft.onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    if (!send.disabled) $('#composer').requestSubmit();
  }
};
review.onclick = () => {
  if (review.hidden) return;
  const composition = drafts.get(current.id);
  composition.fence = current.snapshot.fence;
  delete composition.submissionId;
  notices.delete(operationKey(current.id));
  controls();
  draft.focus();
};
$('#resume-sending').onclick = () => {
  if (!current || $('#resume-sending').hidden) return;
  markDelivery(current.id, null);
  controls();
  draft.focus();
};

function placeActions() {
  const focused = document.activeElement, wasOpen = menu.matches(':popover-open');
  menu.hidePopover();
  if (compact.matches) {
    $('#topic-header').append(search, overflow);
    $('.topic-action-list').append(files);
    if (wasOpen || focused === files) overflow.focus({preventScroll: true});
  } else {
    $('.chat-head').append(search, files, overflow);
    if (wasOpen || [switcher, overflow, topicsBack, files].includes(focused)) {
      (files.disabled ? $('#feed') : files).focus({preventScroll: true});
    }
  }
  if (focused === search) search.focus({preventScroll: true});
}
compact.addEventListener('change', placeActions);
placeActions();
function positionTopicActions() {
  const {bottom, right} = overflow.getBoundingClientRect();
  menu.style.setProperty('--actions-top', `${bottom + 4}px`);
  menu.style.setProperty('--actions-right', `${Math.max(8, document.documentElement.clientWidth - right)}px`);
}
window.addEventListener('resize', () => {
  if (menu.matches(':popover-open')) positionTopicActions();
});
switcher.onclick = overflow.onclick = event => {
  event.preventDefault();
  if (!current) return;
  if (menu.matches(':popover-open')) {
    menu.hidePopover();
    return;
  }
  menuOpener = event.currentTarget;
  controls();
  positionTopicActions();
  menuOpener.focus({preventScroll: true});
  menu.showPopover({source: menuOpener});
  menu.querySelector('button:enabled:not([hidden])')?.focus({preventScroll: true});
};
taskDialog.addEventListener('close', () => {
  if (!taskDialog.open) actionView = null;
});
menu.addEventListener('toggle', () => {
  const open = menu.matches(':popover-open');
  for (const button of [switcher, overflow]) button.setAttribute('aria-expanded', String(open));
});
search.onclick = () => openWorkspace('search', current.topic.name, search);
files.onclick = () => {
  const trigger = menu.matches(':popover-open') ? menuOpener : files;
  menu.hidePopover();
  openWorkspace('files', current.topic.name, trigger);
};
const jobsPanel = $('#scheduled-jobs');
let jobsLoad;
jobsPanel.ontoggle = async () => {
  jobsLoad?.abort();
  if (!jobsPanel.open) return;
  const owner = jobsLoad = new AbortController();
  const list = $('#scheduled-jobs-list'), status = $('#scheduled-jobs-status');
  list.replaceChildren();
  text(status, 'Loading scheduled jobs…');
  try {
    const response = await fetch('/api/scheduled-jobs', {cache: 'no-store',
      signal: AbortSignal.any([owner.signal, AbortSignal.timeout(12000)])});
    if (!response.ok) throw new Error();
    const jobs = await response.json();
    if (owner.signal.aborted) return;
    const next = job => job.nextRun ? Date.parse(job.nextRun) : Infinity;
    jobs.sort((a, b) => (b.status === 'Enabled') - (a.status === 'Enabled') ||
      next(a) - next(b) || a.name.localeCompare(b.name));
    const date = new Intl.DateTimeFormat(undefined, {dateStyle: 'medium', timeStyle: 'short'});
    for (const job of jobs) {
      const row = document.createElement('li');
      const name = document.createElement('strong');
      text(name, job.name);
      row.append(name);
      for (const line of [`${job.status} · ${job.schedule}`,
        job.nextRun ? `Next: ${date.format(new Date(job.nextRun))}` : 'No next run scheduled',
        `Delivers to: ${job.destinations.join(', ')}`]) {
        const detail = document.createElement('p');
        text(detail, line);
        row.append(detail);
      }
      list.append(row);
    }
    text(status, jobs.length ? `${jobs.length} ${jobs.length === 1 ? 'job' : 'jobs'}` : 'No scheduled jobs.');
  } catch {
    if (!owner.signal.aborted) text(status, 'Could not load jobs. Close and reopen this list to retry.');
  }
};
settings.addEventListener('close', () => {
  jobsPanel.open = false;
  if (current?.topic.unread) refreshCurrent();
});

$('#app-gear').onclick = () => { settings.showModal(); void loadPushSettings(); };
$('#app-back').onclick = () => settings.close();
if (navigator.onLine) void connect();
else controls();
