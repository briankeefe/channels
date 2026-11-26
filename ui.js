import {HermesClient, requestId, IMAGE_TYPES, IMAGE_LIMIT, IMAGE_BYTES} from './hermes-client.js';
import {clearView, openWorkspace, renderMessages, setViewedTopic, setWorkspaceTopicName} from './channels-view.js';

const $ = selector => document.querySelector(selector);
const app = $('#app'), draft = $('#draft'), send = $('#send'), stop = $('#stop'), resume = $('#resume');
const picker = $('#image-picker'), addImage = $('#add-image'), draftImages = $('#draft-images');
const search = $('#search'), files = $('#files'), menu = $('#topic-actions'), overflow = $('#topic-overflow');
const switcher = $('#switcher'), topicsBack = $('#topics-back'), topicRows = $('#topic-rows');
const taskDialog = $('#topic-task'), nameField = $('#topic-name'), taskError = $('#topic-error');
const taskSubmit = $('#topic-submit'), newTopic = $('#new-topic'), settings = $('#options');
const rename = $('#topic-rename'), pin = $('#topic-pin'), fresh = $('#topic-fresh'), review = $('#review-draft');
const tools = $('#timeline-tools'), thread = $('#thread'), telegramStatus = $('#timeline-status');
const older = $('#timeline-older'), retry = $('#timeline-retry'), recorded = new Map();
const compact = matchMedia('(max-width:740px), (orientation:landscape) and (max-height:600px)');
const topicsHash = '#/topics', chatHash = '#/chat/';
const drafts = new Map(), topicButtons = new Map(), operations = new Map();
const deliveryMarkers = new Map(), accepted = new Set(), stopRequested = new Set(), notices = new Map();
let topics = new Map(), registryKnown = false, routeReady = false, current, connection, account, client;
let phase = 'disconnected', connectionNote = '', topicsNote = '', creation, menuOpener, suspended = false, backPending = false;
let actionView;
let telegramRead, telegramCursor, oldestOrder = Infinity;
let pickerOwner;

function text(element, value) {
  if (element.textContent !== value) element.textContent = value;
}
function operationKey(id) { return JSON.stringify([account, id]); }
// Only the opaque receipt marker survives reload. No message content, cookies
// or credentials are stored here, and the marker is never a replay input.
function marker(id) {
  if (!deliveryMarkers.has(id)) {
    try { deliveryMarkers.set(id, sessionStorage.getItem(`channels.webapp.delivery:${id}`)); } catch {}
  }
  return deliveryMarkers.get(id);
}
function markDelivery(id, submissionId) {
  deliveryMarkers.set(id, submissionId);
  try {
    if (submissionId) sessionStorage.setItem(`channels.webapp.delivery:${id}`, submissionId);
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
  const awaitingHistory = accepted.has(key);
  const starting = phase === 'connecting';
  const pendingStop = stopRequested.has(key);
  const unconfirmed = Boolean(topic && marker(topic.id));
  const composition = topic && drafts.get(topic.id);
  const staleDraft = composition && topic.snapshot && composition.fence !== topic.snapshot.fence;
  draft.disabled = !topic?.snapshot;
  draft.readOnly = op === 'send';
  addImage.disabled = !topic?.snapshot || draft.readOnly;
  for (const button of draftImages.querySelectorAll('button')) button.disabled = draft.readOnly;
  const images = composition?.images ?? [];
  send.disabled = !confirmed || busy || unconfirmed || !composition || staleDraft ||
    images.some(item => item.invalid) || (!draft.value.trim() && !images.length);
  review.hidden = !confirmed || !staleDraft;
  stop.hidden = !busy;
  search.disabled = files.disabled = !topic?.snapshot;
  newTopic.disabled = !ready || backPending || Boolean(creation);
  const staleAction = actionView && (current !== actionView.view || connection !== actionView.owner ||
    topic?.snapshot?.fence !== actionView.fence || topic.topic.name !== actionView.name ||
    Boolean(topic.topic.pinned) !== actionView.pinned);
  rename.disabled = pin.disabled = !confirmed || !actionView || staleAction;
  stop.disabled = rename.disabled || !busy || pendingStop;
  fresh.disabled = rename.disabled || busy || unconfirmed;
  const actionNote = staleAction ? 'This view has changed. Close and reopen Topic actions to review the current context.' :
    !confirmed ? 'Check the connection and wait for current history before changing this topic.' :
    unconfirmed ? 'Check the unconfirmed message before starting fresh.' : busy ? 'Wait for the reply to finish before starting fresh.' : '';
  text($('#action-note'), actionNote);
  const kind = taskDialog.dataset.kind;
  nameField.disabled = kind === 'fresh' || !ready || Boolean(creation);
  taskSubmit.disabled = kind === 'fresh' ? fresh.disabled :
    nameField.disabled || !nameField.value.trim() || (kind === 'rename' && rename.disabled);
  if (kind !== 'create' && taskDialog.open) text(taskError, taskSubmit.disabled ? actionNote : '');
  $('#topics-empty').hidden = !registryKnown || topics.size > 0;
  $('#topics-resume').hidden = phase !== 'disconnected' && !(ready && topicsNote);
  text($('#topics-resume'), ready ? 'Refresh topics' : 'Reconnect');
  resume.hidden = phase !== 'disconnected' && !topic?.readFailed;
  text($('#topics-status'), starting ? 'Connecting to Hermes…' : [connectionNote, topicsNote].filter(Boolean).join(' '));
  const label = starting ? 'Connecting…' : !ready ? 'Disconnected' : topic?.readFailed ? 'History unavailable' :
    op === 'send' ? 'Sending…' : op === 'stop' ? 'Stopping…' :
    op ? 'Updating topic…' :
    !topic?.fresh ? (topic?.snapshot ? 'Checking history…' : 'Loading thread…') :
    pendingStop ? 'Stopping…' : busy ? 'Receiving reply' : awaitingHistory ? 'Waiting for history…' : 'Ready';
  text($('#chat-status'), label);
  $('#typing-indicator').hidden = !ready || topic?.readFailed || !busy || op === 'send' || op === 'stop' || pendingStop;
  $('#timeline-context').hidden = !topic?.topic.imported || topic.snapshot?.messages.at(-1)?.role !== 'separator';
  $('#feed').setAttribute('aria-busy', String(Boolean(topic && ready && !topic.fresh && !topic.readFailed)));
  const unverified = unconfirmed && op !== 'send';
  const deliveryNotice = !unverified ? '' : awaitingHistory
    ? (busy ? '' : 'Hermes accepted the message, but it isn’t in history yet. Check the thread before resuming.')
    : 'Delivery wasn’t confirmed. Check the message history before resuming. Nothing will be resent.';
  text($('#notice'), [
    !ready ? connectionNote : topic?.readFailed ? 'Reconnect to check this conversation.' : key && notices.get(key),
    deliveryNotice,
    ready && topicsNote,
    staleDraft ? 'This draft was written in an earlier context. Review the conversation before using it here.' : '',
  ].filter(Boolean).join(' '));
  $('#resume-sending').hidden = !unverified || !confirmed || busy;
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
    const row = button.parentElement;
    if (row === cursor) cursor = cursor.nextElementSibling;
    else topicRows.insertBefore(row, cursor);
  }
  if (focus !== document.activeElement && focus?.isConnected && topicRows.contains(focus)) focus.focus({preventScroll: true});
  updateCurrentRow();
  text($('#active-total'), String(topics.size));
  $('.topics-meta').hidden = !topics.size;
  controls();
}
function setTitle(name) {
  text($('#title'), name);
  text(switcher.querySelector('.switch-name'), name);
  setWorkspaceTopicName(name);
  document.title = `${name || 'Topics'} · Hermes Channels`;
}
// Only the visible route owns Telegram text and its continuation. Invalidating
// the read also fences a late response after leaving and reopening the same topic.
function clearTelegram(note = '', canRetry = false) {
  telegramRead = telegramCursor = null;
  recorded.clear();
  oldestOrder = Infinity;
  if (current?.topic.imported && (document.activeElement === older || document.activeElement === retry ||
      document.activeElement?.closest('article[data-source="telegram"]'))) tools.focus({preventScroll: true});
  thread.removeAttribute('aria-busy');
  tools.hidden = $('#timeline-note').hidden = !current?.topic.imported;
  if (tools.hidden) draft.removeAttribute('aria-describedby');
  else draft.setAttribute('aria-describedby', 'timeline-note');
  draft.placeholder = tools.hidden ? 'Message this channel…' : 'Message privately in Channels…';
  older.hidden = true;
  retry.hidden = tools.hidden || !canRetry;
  retry.disabled = false;
  text(telegramStatus, tools.hidden ? '' : note);
  if (!tools.hidden && (current.snapshot || thread.childElementCount)) renderMessages(current.snapshot?.messages ?? [], recorded);
}
function openTelegram() {
  clearTelegram('Reconnect to view Telegram history.');
  if (!tools.hidden && phase === 'ready') void readTelegram();
}
function renderConversation(followTail = true) {
  const messages = current.snapshot?.messages ?? [];
  if (current.topic.imported && messages.some(row => recorded.has(row.id))) {
    clearTelegram('Telegram history unavailable.', true);
    return false;
  }
  renderMessages(messages, current.topic.imported ? recorded : null, followTail);
  return true;
}
async function readTelegram(cursor) {
  if (phase !== 'ready' || !current?.topic.imported || telegramRead) return;
  const request = telegramRead = {};
  const fromAction = document.activeElement === retry || document.activeElement === older;
  if (fromAction) tools.focus({preventScroll: true});
  older.disabled = retry.disabled = true;
  thread.setAttribute('aria-busy', 'true');
  text(telegramStatus, cursor ? 'Loading older messages…' : 'Loading Telegram history…');
  try {
    const page = await connection.client.telegramHistory(current.id, cursor);
    if (telegramRead !== request) return;
    for (let i = page.messages.length - 1; i >= 0; i--) {
      const {order, role, text} = page.messages[i];
      if (!Number.isSafeInteger(order) || order <= 0 || order >= oldestOrder) throw new Error('Invalid stock order');
      recorded.set(order, {id: order, source: 'telegram', role, text, files: []});
      oldestOrder = order;
    }
    if (!renderConversation(!cursor)) return;
    telegramCursor = page.cursor;
    older.hidden = telegramCursor === null;
    older.disabled = false;
    retry.hidden = true;
    const count = recorded.size;
    const summary = count ? `${count} recorded ${count === 1 ? 'message' : 'messages'} shown.` :
      telegramCursor ? 'No displayable messages on this page.' : 'No displayable Telegram messages in this segment.';
    text(telegramStatus, `${summary} Verified current Telegram segment only. Timeline in Hermes record order.`);
    thread.setAttribute('aria-busy', 'false');
    if (fromAction && document.activeElement === tools && !older.hidden) older.focus({preventScroll: true});
    telegramRead = null;
  } catch {
    if (telegramRead === request) {
      clearTelegram('Telegram history unavailable.', true);
      if (fromAction && document.activeElement === tools) retry.focus({preventScroll: true});
    }
  }
}
older.onclick = () => { if (telegramCursor) void readTelegram(telegramCursor); };
retry.onclick = () => { if (!retry.hidden) void readTelegram(); };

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
  if (menu.open) menu.close();
  const previous = current?.id;
  current = topic ? {id, topic, snapshot: null, fresh: false, dirty: false, readFailed: false} : null;
  setViewedTopic(current ? id : null);
  app.dataset.page = current ? 'chat' : 'topics';
  setTitle(topic?.name || '');
  draft.value = drafts.get(id)?.value ?? '';
  renderDraftImages();
  updateCurrentRow();
  openTelegram();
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
  if (location.hash.startsWith(chatHash)) {
    try { id = decodeURIComponent(location.hash.slice(chatHash.length)); } catch {}
  } else if (!routeReady && !location.hash && !compact.matches) {
    id = topics.keys().next().value ?? null;
  }
  if (!topics.has(id)) id = null;
  const hash = id === null ? topicsHash : chatHash + encodeURIComponent(id);
  if (location.hash !== hash) history.replaceState(null, '', hash);
  routeReady = true;
  showRoute(id, focus);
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
      topics = new Map(listing.map(topic => [String(topic.id), topic]));
      topicsNote = '';
      if (!backPending) applyLocation();
      renderTopics();
    }
  } catch {
    if (connection === owner) {
      topicsNote = 'Could not refresh Topics. The list may be out of date.';
      clearTelegram('Telegram history unavailable.', true);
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
        if (target.fresh) reconcileAccepted(target.id, snapshot);
        renderConversation();
      } catch (error) {
        if (connection !== owner || current !== target) continue;
        target.fresh = false;
        target.readFailed = !target.dirty;
        if (error.reason === 'topic_not_listed') clearTelegram('Telegram history unavailable.', true);
      }
      controls();
    }
  } finally {
    owner.reading = false;
  }
}
function reconcileAccepted(id, snapshot) {
  const submissionId = marker(id);
  if (!submissionId || !snapshot.messages.some(row => row.role === 'user' && row.submissionId === submissionId)) return;
  accepted.delete(operationKey(id));
  markDelivery(id, null);
  if (drafts.get(id)?.submissionId === submissionId) clearDraft(id);
}
function closeConnection() {
  const owner = connection;
  connection = null;
  if (current) current.fresh = false;
  clearTelegram('Reconnect to view Telegram history.');
  owner?.auth.abort();
  owner?.client?.disconnect();
}
function disconnected(note) {
  closeConnection();
  phase = 'disconnected';
  connectionNote = note;
  if (taskDialog.open) text(taskError, 'Close this dialog and reconnect to check the topic list.');
  controls();
}
function clearAccount() {
  if (menu.open) menu.close();
  if (taskDialog.open) taskDialog.close();
  actionView = null;
  if (settings.open) settings.close();
  client?.close();
  client = null;
  deliveryMarkers.clear();
  current = null;
  clearTelegram();
  account = null;
  registryKnown = false;
  topics = new Map();
  topicsNote = '';
  backPending = false;
  for (const id of drafts.keys()) clearDraft(id);
  renderDraftImages();
  pickerOwner = undefined;
  picker.value = '';
  accepted.clear();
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
  if (suspended || phase === 'connecting') return;
  closeConnection();
  const owner = {auth: new AbortController(), client: null, reading: false, created: new Map()};
  connection = owner;
  phase = 'connecting';
  connectionNote = '';
  controls();
  try {
    const response = await fetch('/api/auth/me', {credentials: 'same-origin', cache: 'no-store', signal: owner.auth.signal});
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
          if (connection?.client === active) disconnected('Connection lost. Reconnect to check history.');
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
    const previous = current;
    renderTopics();
    applyLocation();
    if (current && current === previous) {
      openTelegram();
      refreshCurrent();
    }
  } catch {
    if (connection === owner) disconnected('Could not connect to Hermes.');
  }
}
resume.onclick = () => void connect();
$('#topics-resume').onclick = () => phase === 'ready' ? refreshTopics() : connect();
window.addEventListener('focus', () => {
  refreshTopics();
  refreshCurrent();
});
window.addEventListener('online', () => { if (phase === 'disconnected') void connect(); });
window.addEventListener('pagehide', () => {
  suspended = true;
  closeConnection();
  phase = 'disconnected';
  connectionNote = '';
  clearAccount();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) {
    suspended = false;
    void connect();
  }
});

function openTask(kind) {
  if (taskDialog.open) return;
  if (menu.open) menu.close();
  taskDialog.dataset.kind = kind;
  const isFresh = kind === 'fresh', isRename = kind === 'rename';
  const title = isFresh ? 'Start fresh?' : isRename ? 'Rename topic' : 'New topic';
  text($('#topic-task-title'), title);
  const note = isFresh && actionView.view.topic.imported ?
    `Start a new private Channels context in “${actionView.name}”? Earlier messages stay visible. Recorded Telegram messages are never part of the Channels prompt.` :
    isFresh ? (actionView.view.snapshot.messages.length
    ? `In “${actionView.name}”, Hermes won’t receive earlier messages as conversation history. You can still scroll back to them here. This can’t be undone.`
    : `Start a new context in “${actionView.name}”. There are no earlier messages here.`)
    : isRename ? 'Change the topic name everywhere. Its bookmark stays the same.' : 'Start a separate conversation in your workspace.';
  text($('#topic-task-note'), note);
  $('#create-fields').hidden = isFresh;
  nameField.value = isRename ? actionView.name : '';
  text(taskSubmit, isFresh ? 'Start fresh' : isRename ? 'Save name' : 'Create topic');
  text(taskError, '');
  controls();
  taskDialog.showModal();
  if (isFresh) $('#topic-cancel').focus();
  else {
    nameField.focus();
    if (isRename) nameField.select();
  }
}
newTopic.onclick = () => { if (!newTopic.disabled) openTask('create'); };
rename.onclick = () => { if (!rename.disabled) openTask('rename'); };
fresh.onclick = () => { if (!fresh.disabled) openTask('fresh'); };
pin.onclick = () => {
  if (pin.disabled) return;
  menu.close();
  void changeTopic('pin', actionView);
};
$('#topic-back').onclick = $('#topic-cancel').onclick = () => taskDialog.close();
nameField.oninput = controls;
$('#topic-form').onsubmit = async event => {
  event.preventDefault();
  if (taskSubmit.disabled || !taskDialog.open) return;
  const kind = taskDialog.dataset.kind, name = nameField.value.trim();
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
    topicsNote = 'Topic creation wasn’t confirmed. Reconnect to check Topics before trying again.';
    if (taskDialog.open) text(taskError, topicsNote);
    // An unconfirmed create is never retried in the same dialog.
    if (connection === start.owner) disconnected('Reconnect to check the topic list.');
  } finally {
    creation = null;
    controls();
  }
};

async function changeTopic(kind, {view, owner, fence, pinned}, name) {
  const id = view.id, actor = account, key = operationKey(id);
  operations.set(key, kind);
  notices.delete(key);
  controls();
  try {
    if (kind === 'pin') await owner.client.pinTopic(id, !pinned, fence);
    else if (kind === 'rename') await owner.client.renameTopic(id, name, fence);
    else await owner.client.freshTopic(id, fence);
    if (account === actor) notices.set(key, kind === 'fresh' ? 'Fresh context started.' :
      kind === 'rename' ? 'Topic renamed.' : pinned ? 'Topic unpinned.' : 'Topic pinned.');
  } catch {
    if (account === actor) notices.set(key, 'The change wasn’t confirmed. Check Topics and the conversation before trying again.');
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
      await owner.client.send(id, composition.value.trim(), submissionId, composition.fence, composition.images,
        () => markDelivery(id, submissionId));
      if (account === actor) {
        if (marker(id) === submissionId) accepted.add(key);
        if (drafts.get(id) === composition) clearDraft(id);
      }
    } else {
      await owner.client.stop(id, snapshot.fence);
      if (account === actor) stopRequested.add(key);
    }
  } catch (error) {
    if (submissionId && error?.notSubmitted === true && account === actor) {
      markDelivery(id, null);
      notices.set(key, error.imageNotice ??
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
  drafts.get(current.id).fence = current.snapshot.fence;
  notices.delete(operationKey(current.id));
  controls();
  draft.focus();
};
$('#resume-sending').onclick = () => {
  if (!current || $('#resume-sending').hidden) return;
  accepted.delete(operationKey(current.id));
  markDelivery(current.id, null);
  controls();
  draft.focus();
};

function placeActions() {
  const focused = document.activeElement, wasOpen = menu.open;
  if (wasOpen) menu.close();
  if (compact.matches) {
    $('#topic-header').append(search, overflow);
    $('.topic-action-list').append(files);
    if (focused === files) overflow.focus({preventScroll: true});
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
switcher.onclick = overflow.onclick = event => {
  if (!current || menu.open) return;
  menuOpener = event.currentTarget;
  // Freeze the intent at menu open, not when a later confirmation arrives.
  actionView = {view: current, owner: connection, fence: current.snapshot?.fence,
    name: current.topic.name, pinned: Boolean(current.topic.pinned)};
  text(pin, actionView.pinned ? 'Unpin topic' : 'Pin topic');
  controls();
  text($('#topic-actions-title'), current.topic.name);
  menuOpener.focus({preventScroll: true});
  menu.showModal();
  setMenuExpanded(true);
};
function setMenuExpanded(open) {
  for (const button of [switcher, overflow]) button.setAttribute('aria-expanded', String(open));
}
function releaseActionView() {
  if (!menu.open && !taskDialog.open) actionView = null;
}
taskDialog.addEventListener('close', releaseActionView);
menu.addEventListener('close', () => {
  setMenuExpanded(menu.open);
  releaseActionView();
});
search.onclick = () => openWorkspace('search', current.topic.name, search);
files.onclick = () => {
  const trigger = menu.open ? menuOpener : files;
  if (menu.open) menu.close();
  openWorkspace('files', current.topic.name, trigger);
};
$('#app-gear').onclick = () => settings.showModal();
$('#app-back').onclick = () => settings.close();
void connect();
