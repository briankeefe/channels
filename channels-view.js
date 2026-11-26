const $ = selector => document.querySelector(selector);
const screen = $('.screen'), conversation = $('.conversation'), feed = $('#feed'), thread = $('#thread');
const workspace = $('#workspace'), find = $('#find'), keyword = $('#keyword'), results = $('#results');
const search = $('#search'), files = $('#files'), preview = $('#image-preview'), imageContent = $('#image-content');
// Allow a desktop rail and two readable columns before splitting the workspace.
const wide = matchMedia('(min-width: 65rem) and (min-height: 38rem)');
const positions = new Map();
let topic, page, opener, match, query, loaded, restoreScroll, rows = new Map(), attachments = new Map();

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}
function button(className, text, action) {
  const element = node('button', className, text);
  element.type = 'button';
  element.onclick = action;
  return element;
}
function say(text) {
  const status = $('#work-status');
  if (status.textContent !== text) status.textContent = text;
}
function fileURL(raw) {
  if (!raw) return null;
  try {
    const url = new URL(raw, location.href);
    return url.origin === location.origin && ['http:', 'https:'].includes(url.protocol) &&
      !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
function fileLink(file, url) {
  const link = node('a', 'attachment-link', file.name || 'Download attachment');
  link.href = url;
  link.download = '';
  return link;
}
function image(file, url, loading) {
  const img = node('img');
  img.alt = file.name || 'Image attachment';
  img.loading = loading;
  img.decoding = 'async';
  img.src = url;
  return img;
}
function video(file, url) {
  const player = node('video');
  player.controls = player.playsInline = true;
  player.preload = 'metadata';
  player.setAttribute('aria-label', file.name);
  player.addEventListener('error', () => {
    player.replaceWith(node('p', 'file-note', 'Playback unavailable.'), fileLink(file, url));
  }, {once: true});
  player.src = url;
  return player;
}
function showImage(file, url) {
  const img = image(file, url, 'eager');
  img.addEventListener('error', () => img.replaceWith(node('p', 'file-note', 'Image unavailable.')), {once: true});
  imageContent.replaceChildren(img);
  $('#image-caption').textContent = file.name || 'Image attachment';
  preview.showModal();
}
preview.addEventListener('close', () => { if (!preview.open) imageContent.replaceChildren(); });

function sameMessage(a, b) {
  if (a.role === 'separator' || b.role === 'separator') return a.role === b.role && a.content === b.content;
  return a.source === b.source && a.fresh === b.fresh && a.role === b.role && a.text === b.text && a.files.length === b.files.length &&
    a.files.every((file, i) => file.url === b.files[i].url && file.name === b.files[i].name && file.type === b.files[i].type);
}
function messageRow(message, id) {
  if (message.role === 'separator') {
    const boundary = node('div', 'context-separator', message.content);
    boundary.dataset.id = id;
    boundary.dataset.role = message.role;
    boundary.setAttribute('role', 'separator');
    boundary.setAttribute('aria-label', message.content);
    return boundary;
  }
  const user = message.role === 'user';
  const recorded = message.source === 'telegram';
  const author = user ? 'User' : 'Assistant';
  const article = node('article', user ? 'msg yours' : 'msg');
  article.dataset.id = id;
  article.dataset.role = message.role;
  article.setAttribute('aria-label', recorded ? `${author} from Telegram` : author);
  article.tabIndex = -1;
  if (message.source) {
    article.dataset.source = message.source;
    if (message.fresh) article.append(node('span', 'message-context', 'First message in new Channels context'));
  }
  if (message.text) article.append(node('p', '', message.text));
  if (recorded) {
    const provenance = node('span', 'message-provenance', 'Telegram');
    provenance.setAttribute('aria-hidden', 'true');
    article.append(provenance);
  }
  for (const file of message.files) {
    const url = fileURL(file.url);
    if (!url) continue;
    if (file.type.startsWith('image/')) {
      const thumb = button('thumb', '', () => showImage(file, url));
      const img = image(file, url, 'lazy');
      img.addEventListener('error', () => thumb.replaceWith(node('p', 'file-note', 'Image unavailable.')), {once: true});
      thumb.append(img);
      article.append(thumb);
    } else if (file.type.startsWith('video/')) {
      article.append(video(file, url));
    } else {
      article.append(fileLink(file, url));
    }
  }
  return article;
}
function placeChildren(parent, children) {
  // Leave unchanged rows (including media controls and focused nodes) mounted.
  let cursor = parent.firstElementChild;
  for (const child of children) {
    if (child === cursor) cursor = cursor.nextElementSibling;
    else parent.insertBefore(child, cursor);
  }
  while (cursor) {
    const next = cursor.nextElementSibling;
    cursor.remove();
    cursor = next;
  }
}
function saveScroll() {
  if (topic && loaded && feed.clientHeight) positions.set(topic, feed.scrollTop);
}
function restorePosition() {
  if (restoreScroll && loaded && feed.clientHeight) {
    feed.scrollTop = positions.get(topic) ?? feed.scrollHeight;
    restoreScroll = false;
  }
}
function layoutWorkspace() {
  const full = Boolean(page) && !wide.matches;
  if (full && !conversation.hidden) {
    saveScroll();
    restoreScroll = true;
  }
  conversation.hidden = full;
  screen.toggleAttribute('data-split', Boolean(page) && !full);
  restorePosition();
}
wide.addEventListener('change', () => {
  const disappearing = page && !wide.matches && conversation.contains(document.activeElement);
  layoutWorkspace();
  if (disappearing) $('#work-title').focus({preventScroll: true});
});
function setWorkspace(next) {
  if (page === next) return;
  page = next;
  workspace.hidden = !page;
  workspace.dataset.page = page || '';
  find.hidden = page !== 'search';
  search.setAttribute('aria-expanded', String(page === 'search'));
  files.setAttribute('aria-expanded', String(page === 'files'));
  for (const player of results.querySelectorAll('audio,video')) player.pause();
  attachments = new Map();
  results.replaceChildren();
  say('');
  layoutWorkspace();
}
function dismissWorkspace() {
  if (!page) return;
  setWorkspace(null);
  if (opener?.getClientRects().length) opener.focus({preventScroll: true});
  else (files.getClientRects().length ? files : $('#topic-overflow')).focus({preventScroll: true});
}
function clearMatch() {
  match?.classList.remove('matched');
  match = null;
}
function jump(id) {
  const row = rows.get(id)?.element;
  if (!row) return;
  if (!wide.matches) setWorkspace(null);
  clearMatch();
  match = row;
  row.classList.add('matched');
  row.focus({preventScroll: true});
  row.scrollIntoView({block: 'nearest'});
}
function fileRow(id, file, url) {
  const item = node('div', 'attachment-item');
  const name = file.name || 'Attachment';
  if (file.type.startsWith('image/')) {
    const resource = button('resource', '', () => showImage(file, url));
    const icon = node('span', 'file-icon');
    icon.append(image(file, url, 'lazy'));
    icon.setAttribute('aria-hidden', 'true');
    const label = node('span', 'item-copy');
    label.append(node('span', 'item-title', name), node('span', 'meta', 'Preview image'));
    resource.append(icon, label);
    item.append(resource);
  } else if (file.type.startsWith('video/')) {
    item.append(node('div', 'item-title', name), video(file, url));
  } else {
    item.append(fileLink(file, url));
  }
  item.append(button('file-origin', 'Jump to message', () => jump(id)));
  return item;
}
function renderFiles() {
  const next = new Map();
  for (const [id, {message}] of rows) {
    if (message.role === 'separator') continue;
    message.files.forEach((file, index) => {
      const url = fileURL(file.url);
      if (!url) return;
      const key = JSON.stringify([id, index, url, file.name, file.type]);
      next.set(key, attachments.get(key) ?? fileRow(id, file, url));
    });
  }
  for (const [key, item] of attachments) {
    if (!next.has(key)) {
      item.querySelector('audio,video')?.pause();
      item.remove();
    }
  }
  attachments = next;
  const count = attachments.size;
  placeChildren(results, count ? attachments.values() : [node('p', 'empty', 'No attachments in this channel.')]);
  say(`${count} ${count === 1 ? 'attachment' : 'attachments'}.`);
}
function renderSearch() {
  if (!query) {
    results.replaceChildren(node('p', 'empty', 'Enter a word or phrase to search this channel’s message history.'));
    say('');
    return;
  }
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu');
  const found = [];
  for (const [id, {message}] of rows) {
    if (message.role === 'separator' || message.source === 'telegram') continue;
    const hit = pattern.exec(message.text);
    if (!hit) continue;
    const end = hit.index + hit[0].length;
    const result = button('result', '', () => jump(id));
    const excerpt = node('span', 'item-copy');
    excerpt.append(node('span', 'meta', `Jump to message · ${message.role === 'user' ? 'You' : 'Hermes'}`),
      message.text.slice(Math.max(0, hit.index - 45), hit.index), node('mark', '', hit[0]), message.text.slice(end, end + 65));
    result.append(excerpt);
    found.push(result);
  }
  const count = found.length;
  const label = `${count} ${count === 1 ? 'result' : 'results'} for “${query}”`;
  results.replaceChildren(...(count ? [node('p', 'section-label', label), ...found] : [node('p', 'empty', 'No matching messages.')]));
  say(label);
}
export function setWorkspaceTopicName(name) {
  if (page) $('#work-context').textContent = page === 'search' ? `Search · # ${name}` : `# ${name}`;
}
export function openWorkspace(next, topicName, trigger) {
  opener = trigger;
  setWorkspace(next);
  setWorkspaceTopicName(topicName);
  $('#work-title').textContent = next === 'search' ? 'Find a message' : 'Channel files';
  if (next === 'files') renderFiles();
  else renderSearch();
  (page === 'search' ? keyword : $('#work-title')).focus({preventScroll: true});
}
$('#dismiss').onclick = dismissWorkspace;
document.addEventListener('keydown', event => {
  if (page && event.key === 'Escape' && !event.isComposing && !event.defaultPrevented && !document.querySelector('dialog[open]')) {
    event.preventDefault();
    dismissWorkspace();
  }
});
keyword.oninput = () => { if (query) { query = ''; renderSearch(); } };
find.onsubmit = event => {
  event.preventDefault();
  query = keyword.value.trim();
  renderSearch();
};
export function setViewedTopic(id) {
  saveScroll();
  if (preview.open) preview.close();
  imageContent.replaceChildren();
  clearMatch();
  setWorkspace(null);
  topic = id;
  loaded = false;
  restoreScroll = true;
  query = '';
  keyword.value = '';
  rows.clear();
  thread.replaceChildren();
}
export function clearView() {
  setViewedTopic(null);
  positions.clear();
}
// Both sources use stock messages.id. A context marker has no record order;
// attach it to the next Channels message, not an intervening Telegram row.
function unifiedMessages(native, recorded) {
  const merged = [...recorded.values()];
  let fresh = false;
  for (const message of native) {
    if (message.role === 'separator') fresh = true;
    else {
      merged.push({...message, source: 'channels', fresh});
      fresh = false;
    }
  }
  return merged.sort((a, b) => a.id - b.id);
}

export function renderMessages(native, recorded, followTail = true) {
  const messages = recorded ? unifiedMessages(native, recorded) : native;
  const follow = followTail && loaded && feed.clientHeight && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 36;
  // Each openTopic result is a full snapshot, never an append-only event.
  const unique = new Map(messages.map(message => [String(message.id), message]));
  const next = new Map();
  let changed = !loaded || unique.size !== rows.size;
  const former = rows.keys();
  for (const [id, message] of unique) {
    if (former.next().value !== id) changed = true;
    const old = rows.get(id);
    if (old && sameMessage(old.message, message)) {
      next.set(id, old);
    } else {
      const element = messageRow(message, id);
      if (old && match === old.element) {
        match = element;
        match.classList.add('matched');
      }
      old?.element.replaceWith(element);
      next.set(id, {message, element});
      changed = true;
    }
  }
  if (changed) {
    for (const [id, {element}] of rows) if (!next.has(id)) element.remove();
    rows = next;
    const empty = recorded ? 'No messages shown.' : 'No Channels messages yet. Start the conversation below.';
    placeChildren(thread, rows.size ? [...rows.values()].map(row => row.element) : [node('p', 'empty', empty)]);
    if (page === 'files') renderFiles();
  }
  loaded = true;
  restorePosition();
  if (follow && changed) feed.scrollTop = feed.scrollHeight;
}
