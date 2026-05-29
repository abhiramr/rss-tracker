let state = {
  feeds: [],
  items: {},
  selectedFeedId: 'all',
  selectedItemId: null
};

async function loadData() {
  const data = await chrome.storage.local.get(['feeds', 'items']);
  state.feeds = data.feeds || [];
  state.items = data.items || {};
  renderSidebar();
  renderArticles();
}

function send(msg) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (res) => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      if (res?.error) return reject(new Error(res.error));
      resolve(res);
    });
  });
}

// ─── Sidebar ────────────────────────────────────────────────────────────────

function renderSidebar() {
  const list = document.getElementById('feeds-list');
  const badgeAll = document.getElementById('badge-all');

  const totalNew = Object.values(state.items).flat().filter(i => i.isNew).length;
  if (totalNew > 0) {
    badgeAll.textContent = totalNew;
    badgeAll.style.display = '';
  } else {
    badgeAll.style.display = 'none';
  }

  // Remove existing feed items (keep the "all" button)
  const allBtn = list.querySelector('[data-feed-id="all"]');
  list.innerHTML = '';
  list.appendChild(allBtn);

  allBtn.className = 'feed-item' + (state.selectedFeedId === 'all' ? ' active' : '');

  for (const feed of state.feeds) {
    const newCount = (state.items[feed.id] || []).filter(i => i.isNew).length;
    const btn = document.createElement('button');
    btn.className = 'feed-item' + (state.selectedFeedId === feed.id ? ' active' : '') + (feed.error ? ' has-error' : '');
    btn.dataset.feedId = feed.id;

    btn.innerHTML = `
      <div class="feed-item-info">
        <span class="feed-item-title">${esc(feed.title || feed.url)}</span>
        ${feed.error ? `<span class="feed-item-sub" title="${esc(feed.error)}">Error fetching</span>` : ''}
      </div>
      <div class="feed-item-actions">
        <button class="btn-icon" data-action="refresh" data-id="${feed.id}" title="Refresh">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M23 4v6h-6M1 20v-6h6"/>
            <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"/>
          </svg>
        </button>
        <button class="btn-icon" data-action="delete" data-id="${feed.id}" title="Remove feed">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/>
            <path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2"/>
          </svg>
        </button>
      </div>
      ${newCount > 0 ? `<span class="badge">${newCount}</span>` : ''}
    `;

    btn.addEventListener('click', (e) => {
      const action = e.target.closest('[data-action]')?.dataset.action;
      if (action === 'refresh') { e.stopPropagation(); refreshFeed(feed.id); return; }
      if (action === 'delete') { e.stopPropagation(); deleteFeed(feed.id); return; }
      selectFeed(feed.id);
    });

    list.appendChild(btn);
  }
}

// ─── Articles ────────────────────────────────────────────────────────────────

function getVisibleItems() {
  if (state.selectedFeedId === 'all') {
    return state.feeds.flatMap(f => (state.items[f.id] || []).map(i => ({ ...i, feedId: f.id, feedTitle: f.title || f.url })))
      .sort((a, b) => b.pubDate - a.pubDate);
  }
  const feed = state.feeds.find(f => f.id === state.selectedFeedId);
  return (state.items[state.selectedFeedId] || [])
    .map(i => ({ ...i, feedId: state.selectedFeedId, feedTitle: feed?.title || feed?.url || '' }))
    .sort((a, b) => b.pubDate - a.pubDate);
}

function renderArticles() {
  const container = document.getElementById('articles-container');
  const emptyState = document.getElementById('empty-state');
  const title = document.getElementById('current-feed-title');
  const count = document.getElementById('current-feed-count');

  if (state.selectedFeedId === 'all') {
    title.textContent = 'All Items';
  } else {
    const feed = state.feeds.find(f => f.id === state.selectedFeedId);
    title.textContent = feed?.title || feed?.url || 'Feed';
  }

  if (state.feeds.length === 0) {
    container.innerHTML = '';
    container.appendChild(emptyState);
    emptyState.style.display = '';
    count.textContent = '';
    return;
  }

  const items = getVisibleItems();
  count.textContent = items.length ? `${items.length} item${items.length !== 1 ? 's' : ''}` : '';

  if (items.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">
          <svg width="40" height="40" viewBox="0 0 20 20" fill="none">
            <circle cx="4" cy="16" r="2" fill="#d1d5db"/>
            <path d="M2 10c4.4 0 8 3.6 8 8" stroke="#d1d5db" stroke-width="2" stroke-linecap="round" fill="none"/>
            <path d="M2 4c7.7 0 14 6.3 14 14" stroke="#d1d5db" stroke-width="2" stroke-linecap="round" fill="none"/>
          </svg>
        </div>
        <p>No items yet — try refreshing</p>
      </div>`;
    return;
  }

  const html = items.map(item => `
    <div class="article-card ${item.isNew ? 'is-new' : 'is-read'}" data-item-id="${esc(item.id)}" data-feed-id="${esc(item.feedId || '')}">
      <div class="article-meta">
        ${state.selectedFeedId === 'all' ? `<span class="article-feed-name">${esc(item.feedTitle)}</span><span class="article-dot">·</span>` : ''}
        <span class="article-date">${formatDate(item.pubDate)}</span>
        ${item.isNew ? '<span class="new-pill">NEW</span>' : ''}
      </div>
      <div class="article-title">${esc(item.title)}</div>
      ${item.description ? `<div class="article-desc">${esc(item.description)}</div>` : ''}
    </div>
  `).join('');

  container.innerHTML = html;

  container.querySelectorAll('.article-card').forEach(card => {
    card.addEventListener('click', () => {
      const itemId = card.dataset.itemId;
      const item = items.find(i => i.id === itemId);
      if (item) openDetail(item);
    });
  });
}

function selectFeed(feedId) {
  state.selectedFeedId = feedId;
  state.selectedItemId = null;
  closeDetail();
  document.querySelectorAll('.feed-item').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.feedId === feedId);
  });
  renderArticles();
}

// ─── Detail panel ────────────────────────────────────────────────────────────

function openDetail(item) {
  state.selectedItemId = item.id;
  const panel = document.getElementById('detail-panel');
  const link = document.getElementById('detail-open-link');
  const content = document.getElementById('detail-content');

  link.href = item.link || '#';

  content.innerHTML = `
    <div class="detail-feed-name">${esc(item.feedTitle || '')}</div>
    <div class="detail-title">${esc(item.title)}</div>
    <div class="detail-date">${formatDateFull(item.pubDate)}</div>
    ${item.description ? `<div class="detail-desc">${esc(item.description)}</div>` : ''}
    ${item.link ? `<div style="margin-top:16px"><a href="${esc(item.link)}" target="_blank" class="btn-text" style="padding-left:0">Read full article →</a></div>` : ''}
  `;

  panel.style.display = 'flex';

  if (item.isNew) {
    const feedId = state.feeds.find(f => (state.items[f.id] || []).some(i => i.id === item.id))?.id;
    if (feedId) {
      send({ type: 'MARK_READ', feedId, itemId: item.id }).then(() => loadData());
    }
  }
}

function closeDetail() {
  document.getElementById('detail-panel').style.display = 'none';
  state.selectedItemId = null;
}

// ─── Add feed modal ───────────────────────────────────────────────────────────

function openAddModal(prefillUrl = '') {
  const modal = document.getElementById('modal-add');
  const input = document.getElementById('feed-url-input');
  const error = document.getElementById('add-feed-error');
  input.value = prefillUrl;
  error.style.display = 'none';
  modal.style.display = 'flex';
  setTimeout(() => input.focus(), 50);
}

function closeAddModal() {
  document.getElementById('modal-add').style.display = 'none';
}

async function confirmAddFeed() {
  const input = document.getElementById('feed-url-input');
  const error = document.getElementById('add-feed-error');
  const btnText = document.getElementById('btn-add-text');
  const btnSpinner = document.getElementById('btn-add-spinner');
  const confirmBtn = document.getElementById('btn-confirm-add');

  const url = input.value.trim();
  if (!url) { showError(error, 'Please enter a URL'); return; }

  let fullUrl = url;
  if (!fullUrl.startsWith('http://') && !fullUrl.startsWith('https://')) {
    fullUrl = 'https://' + fullUrl;
  }

  error.style.display = 'none';
  btnText.style.display = 'none';
  btnSpinner.style.display = '';
  confirmBtn.disabled = true;

  try {
    await send({ type: 'ADD_FEED', url: fullUrl });
    closeAddModal();
    await loadData();
    const newFeed = state.feeds.find(f => f.url === fullUrl);
    if (newFeed) selectFeed(newFeed.id);
  } catch (e) {
    showError(error, e.message);
  } finally {
    btnText.style.display = '';
    btnSpinner.style.display = 'none';
    confirmBtn.disabled = false;
  }
}

function showError(el, msg) {
  el.textContent = msg;
  el.style.display = '';
}

// ─── Actions ─────────────────────────────────────────────────────────────────

async function refreshFeed(feedId) {
  try {
    await send({ type: 'REFRESH_FEED', id: feedId });
    await loadData();
  } catch (e) {
    console.error('Refresh failed:', e);
    await loadData();
  }
}

async function deleteFeed(feedId) {
  if (!confirm('Remove this feed?')) return;
  await send({ type: 'REMOVE_FEED', id: feedId });
  if (state.selectedFeedId === feedId) state.selectedFeedId = 'all';
  await loadData();
}

async function markAllRead() {
  await send({ type: 'MARK_ALL_READ', feedId: state.selectedFeedId });
  await loadData();
}

async function refreshAll() {
  const btn = document.getElementById('btn-refresh-all');
  btn.classList.add('spinning');
  try {
    await send({ type: 'REFRESH_ALL' });
    await loadData();
  } finally {
    btn.classList.remove('spinning');
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function esc(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatDate(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatDateFull(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}

// ─── Event listeners ──────────────────────────────────────────────────────────

document.getElementById('btn-add-feed').addEventListener('click', () => openAddModal());
document.getElementById('btn-empty-add').addEventListener('click', () => openAddModal());
document.getElementById('btn-close-modal').addEventListener('click', closeAddModal);
document.getElementById('btn-cancel-add').addEventListener('click', closeAddModal);
document.getElementById('btn-confirm-add').addEventListener('click', confirmAddFeed);
document.getElementById('btn-refresh-all').addEventListener('click', refreshAll);
document.getElementById('btn-mark-all-read').addEventListener('click', markAllRead);
document.getElementById('btn-close-detail').addEventListener('click', closeDetail);
document.getElementById('feeds-list').querySelector('[data-feed-id="all"]').addEventListener('click', () => selectFeed('all'));

document.getElementById('feed-url-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') confirmAddFeed();
  if (e.key === 'Escape') closeAddModal();
});

document.getElementById('modal-add').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) closeAddModal();
});

document.querySelectorAll('.chip').forEach(chip => {
  chip.addEventListener('click', () => {
    document.getElementById('feed-url-input').value = chip.dataset.url;
  });
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (document.getElementById('modal-add').style.display !== 'none') closeAddModal();
    else closeDetail();
  }
});

// Listen for storage changes (background updates)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.feeds || changes.items)) {
    loadData();
  }
});

// Init
loadData();
