const POLL_ALARM = 'rss-poll';
const POLL_INTERVAL_MINUTES = 30;
const MAX_ITEMS_PER_FEED = 100;

chrome.runtime.onInstalled.addListener(async () => {
  chrome.alarms.create(POLL_ALARM, { periodInMinutes: POLL_INTERVAL_MINUTES });
  const { feeds = [] } = await chrome.storage.local.get('feeds');
  if (feeds.length > 0) pollAllFeeds();
});

chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL('page.html') });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === POLL_ALARM) pollAllFeeds();
});

async function pollAllFeeds() {
  const { feeds = [] } = await chrome.storage.local.get('feeds');
  for (const feed of feeds) {
    try {
      await fetchAndUpdateFeed(feed.id);
    } catch (e) {
      await markFeedError(feed.id, e.message);
    }
  }
}

async function fetchAndUpdateFeed(feedId) {
  const { feeds = [], items = {} } = await chrome.storage.local.get(['feeds', 'items']);
  const feed = feeds.find(f => f.id === feedId);
  if (!feed) return;

  let response;
  try {
    response = await fetch(feed.url);
  } catch (e) {
    throw new Error(`Network error: ${e.message}`);
  }

  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const text = await response.text();
  const parsed = parseRSS(text);
  if (!parsed) throw new Error('Could not parse feed');

  const existingItems = items[feedId] || [];
  const existingIds = new Set(existingItems.map(i => i.id));
  const newItems = parsed.items.filter(i => !existingIds.has(i.id));

  const updatedFeeds = feeds.map(f => f.id !== feedId ? f : {
    ...f,
    title: parsed.title || f.title || f.url,
    lastFetched: Date.now(),
    error: null
  });

  const merged = [
    ...newItems.map(i => ({ ...i, isNew: true })),
    ...existingItems.map(i => ({ ...i, isNew: false }))
  ];
  items[feedId] = merged.slice(0, MAX_ITEMS_PER_FEED);

  await chrome.storage.local.set({ feeds: updatedFeeds, items });

  if (newItems.length > 0) {
    const feedTitle = parsed.title || feed.title || feed.url;
    chrome.notifications.create(`rss-${feedId}-${Date.now()}`, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon48.png'),
      title: `New in ${feedTitle}`,
      message: newItems.length === 1
        ? newItems[0].title
        : `${newItems.length} new items`
    });
  }

  return { feed: updatedFeeds.find(f => f.id === feedId), newItems };
}

async function markFeedError(feedId, errorMsg) {
  const { feeds = [] } = await chrome.storage.local.get('feeds');
  const updated = feeds.map(f => f.id !== feedId ? f : { ...f, error: errorMsg, lastFetched: Date.now() });
  await chrome.storage.local.set({ feeds: updated });
}

// Pure string-based parser — no DOMParser, works in any service worker context
function parseRSS(xml) {
  try {
    return /<feed\b/i.test(xml) ? parseAtomStr(xml) : parseRSS2Str(xml);
  } catch (e) {
    console.error('RSS parse error:', e);
    return null;
  }
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function getTag(xml, tag) {
  const re = new RegExp(`<${escRe(tag)}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escRe(tag)}>`, 'i');
  const m = xml.match(re);
  return m ? m[1].trim() : '';
}

function getAllTags(xml, tag) {
  const re = new RegExp(`<${escRe(tag)}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escRe(tag)}>`, 'gi');
  const out = [];
  let m;
  while ((m = re.exec(xml)) !== null) out.push(m[1]);
  return out;
}

function getAttr(snippet, attr) {
  const m = snippet.match(new RegExp(`\\s${escRe(attr)}=["']([^"']*)["']`, 'i'));
  return m ? m[1] : '';
}

function toText(raw) {
  if (!raw) return '';
  // Unwrap CDATA, decode XML entities, strip HTML tags
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

function parseRSS2Str(xml) {
  // Get channel title from the section before the first <item>
  const beforeFirstItem = xml.replace(/<item[\s\S]*$/i, '');
  const title = toText(getTag(beforeFirstItem, 'title'));

  const items = getAllTags(xml, 'item').map(raw => {
    const itemTitle = toText(getTag(raw, 'title')) || '(No title)';
    const link = toText(getTag(raw, 'link')) || toText(getTag(raw, 'guid'));
    const desc = toText(getTag(raw, 'description'));
    const pubDate = toText(getTag(raw, 'pubDate') || getTag(raw, 'dc:date'));
    const guid = toText(getTag(raw, 'guid')) || link;
    return {
      id: guid || link || itemTitle,
      title: itemTitle,
      link,
      description: desc,
      pubDate: pubDate ? new Date(pubDate).getTime() : Date.now()
    };
  });

  return { title, items };
}

function parseAtomStr(xml) {
  const beforeFirstEntry = xml.replace(/<entry[\s\S]*$/i, '');
  const title = toText(getTag(beforeFirstEntry, 'title'));

  const items = getAllTags(xml, 'entry').map(raw => {
    const itemTitle = toText(getTag(raw, 'title')) || '(No title)';
    // Atom links are self-closing: <link href="..."/>
    const linkTagMatch = raw.match(/<link\b([^>]*)\/?>/i);
    const linkHref = linkTagMatch ? getAttr(linkTagMatch[1], 'href') : '';
    const link = linkHref || toText(getTag(raw, 'link'));
    const desc = toText(getTag(raw, 'summary') || getTag(raw, 'content'));
    const published = toText(getTag(raw, 'published') || getTag(raw, 'updated'));
    const id = toText(getTag(raw, 'id')) || link;
    return {
      id: id || link || itemTitle,
      title: itemTitle,
      link,
      description: desc,
      pubDate: published ? new Date(published).getTime() : Date.now()
    };
  });

  return { title, items };
}

function stripHtml(html) {
  if (!html) return '';
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handlers = {
    ADD_FEED: () => addFeed(msg.url),
    REMOVE_FEED: () => removeFeed(msg.id),
    REFRESH_FEED: () => fetchAndUpdateFeed(msg.id),
    REFRESH_ALL: () => pollAllFeeds().then(() => ({ ok: true })),
    MARK_READ: () => markRead(msg.feedId, msg.itemId),
    MARK_ALL_READ: () => markAllRead(msg.feedId)
  };

  const handler = handlers[msg.type];
  if (handler) {
    handler().then(sendResponse).catch(err => sendResponse({ error: err.message }));
    return true;
  }
});

async function addFeed(url) {
  const { feeds = [] } = await chrome.storage.local.get('feeds');
  if (feeds.some(f => f.url === url)) throw new Error('Feed already added');

  const id = crypto.randomUUID();
  const newFeed = { id, url, title: url, addedAt: Date.now(), lastFetched: null, error: null };

  await chrome.storage.local.set({ feeds: [...feeds, newFeed] });
  await fetchAndUpdateFeed(id);

  const { feeds: updated } = await chrome.storage.local.get('feeds');
  return { feed: updated.find(f => f.id === id) };
}

async function removeFeed(id) {
  const { feeds = [], items = {} } = await chrome.storage.local.get(['feeds', 'items']);
  delete items[id];
  await chrome.storage.local.set({ feeds: feeds.filter(f => f.id !== id), items });
  return { ok: true };
}

async function markRead(feedId, itemId) {
  const { items = {} } = await chrome.storage.local.get('items');
  if (items[feedId]) {
    items[feedId] = items[feedId].map(i => i.id === itemId ? { ...i, isNew: false } : i);
    await chrome.storage.local.set({ items });
  }
  return { ok: true };
}

async function markAllRead(feedId) {
  const { items = {} } = await chrome.storage.local.get('items');
  if (feedId === 'all') {
    for (const fid of Object.keys(items)) {
      items[fid] = items[fid].map(i => ({ ...i, isNew: false }));
    }
  } else if (items[feedId]) {
    items[feedId] = items[feedId].map(i => ({ ...i, isNew: false }));
  }
  await chrome.storage.local.set({ items });
  return { ok: true };
}
