import { set, getAll, getMeta, clearUser, migrateFromLocalStorage, deleteByUsername, getCount, compactByInterval } from './cache.js';

const state = {
  username: '',
  tracks: [],
  isFetching: false,
  retryFn: null,
};

let toastTimeout = null;

function showToast(message, type = 'error') {
  const existing = document.getElementById('toast');
  if (existing) existing.remove();
  if (toastTimeout) clearTimeout(toastTimeout);

  const toast = document.createElement('div');
  toast.id = 'toast';
  toast.className = type;
  toast.innerHTML = `
    <span>${message}</span>
    <button id="toast-retry" ${type !== 'error' ? 'style="display:none"' : ''}>Retry</button>
    <button id="toast-close">&times;</button>
  `;
  document.body.appendChild(toast);

  document.getElementById('toast-close').onclick = () => toast.remove();

  toastTimeout = setTimeout(() => toast.remove(), 10000);
}

function setupToastRetry(retryFn) {
  state.retryFn = retryFn;
  const btn = document.getElementById('toast-retry');
  if (btn) {
    btn.style.display = '';
    btn.onclick = () => {
      document.getElementById('toast')?.remove();
      if (state.retryFn) state.retryFn();
    };
  }
}

const memorySettings = {
  autoCleanupMonths: 6,
  compactInterval: 10,
  lastCleanup: null,
};

const DEFAULT_MEMORY_SETTINGS_KEY = 'memorySettings';
const TRACKS_PER_BATCH = 100;

const initalMessageHTML = `Welcome.<br /><br />I wanted to have the experience of looking back at old photos, but for music.<br />This visualizes up to 75k of your most recent Last.fm tracks.<br />I hope you enjoy.`;
let newTracksToAdd = [];
let hasReachedSavedTrack = false;
let settingsOpen = false;

function loadMemorySettings() {
  const saved = localStorage.getItem(DEFAULT_MEMORY_SETTINGS_KEY);
  if (saved) {
    const parsed = JSON.parse(saved);
    Object.assign(memorySettings, parsed);
  }
}

function saveMemorySettings() {
  localStorage.setItem(DEFAULT_MEMORY_SETTINGS_KEY, JSON.stringify(memorySettings));
}

function getMemoryUsage() {
  const tracksCount = state.tracks.length;
  const tracksSize = new Blob([JSON.stringify(state.tracks)]).size;
  const totalSize = tracksSize;
  return {
    tracksCount,
    sizeBytes: totalSize,
    sizeFormatted: formatBytes(totalSize),
  };
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

function getMemoryStatsHTML() {
  const mem = getMemoryUsage();
  const cleanupInfo = memorySettings.lastCleanup
    ? `${moment(memorySettings.lastCleanup).format('MMM Do, HH:mm')}`
    : 'Never';
  return `<span class="memory-indicator" title="Tracks: ${mem.tracksCount.toLocaleString()}, Size: ${mem.sizeFormatted}, Last cleanup: ${cleanupInfo}">[${mem.tracksCount.toLocaleString()} | ${mem.sizeFormatted}]</span>`;
}

function getMemorySettingsHTML() {
  const cleanupInfo = memorySettings.lastCleanup
    ? `Last cleanup: ${moment(memorySettings.lastCleanup).format('MMM Do, HH:mm')}`
    : 'Never cleaned up';

  return `
    <div class="settings-panel" id="settings-panel">
      <h3>Memory Management</h3>
      <div class="settings-stats">
        <div>Tracks: <strong>${state.tracks.length.toLocaleString()}</strong></div>
        <div>${cleanupInfo}</div>
      </div>
      <div class="settings-controls">
        <label>
          Auto-cleanup after (months):
          <input type="number" id="cleanup-months" min="1" max="120" value="${memorySettings.autoCleanupMonths}" />
        </label>
        <label>
          Compact interval (keep every Nth):
          <input type="number" id="compact-interval" min="2" max="100" value="${memorySettings.compactInterval}" />
        </label>
        <div class="settings-actions">
          <button onclick="applyMemorySettings()">Apply</button>
          <button onclick="clearOldTracksAndUpdate()">Clear Old</button>
          <button onclick="compactCacheAndUpdate()">Compact</button>
        </div>
      </div>
    </div>
  `;
}

window.applyMemorySettings = applyMemorySettings;
window.clearOldTracksAndUpdate = clearOldTracksAndUpdate;
window.compactCacheAndUpdate = compactCacheAndUpdate;
window.toggleSettings = toggleSettings;

function toggleSettings() {
  settingsOpen = !settingsOpen;
  const panel = document.getElementById('settings-panel');
  if (!panel) {
    const newPanel = document.createElement('div');
    newPanel.innerHTML = getMemorySettingsHTML();
    const container = document.getElementById('settings-container');
    if (container) {
      container.appendChild(newPanel.firstElementChild);
    }
  } else {
    panel.style.display = settingsOpen ? '' : 'none';
  }
}

function applyMemorySettings() {
  const monthsInput = document.getElementById('cleanup-months');
  const intervalInput = document.getElementById('compact-interval');
  memorySettings.autoCleanupMonths = parseInt(monthsInput?.value, 10) || 6;
  memorySettings.compactInterval = parseInt(intervalInput?.value, 10) || 10;
  saveMemorySettings();
  setStatus(`Settings saved. Auto-cleanup: ${memorySettings.autoCleanupMonths}mo, Compact: every ${memorySettings.compactInterval}th`);
}

async function clearOldTracksAndUpdate() {
  const cutoffTime = moment().subtract(memorySettings.autoCleanupMonths, 'months').unix();
  const originalCount = state.tracks.length;
  const removed = await deleteByUsername(state.username, (track) => track.date < cutoffTime);
  state.tracks = state.tracks.filter((track) => track.date >= cutoffTime);
  memorySettings.lastCleanup = Date.now();
  saveMemorySettings();
  clearRender();
  await displayImages();
  updateTimestamp();
  setStatus(`Cleared ${removed} old tracks. ${state.tracks.length.toLocaleString()} tracks remain.`);
  scheduleIdleCleanup();
}

async function compactCacheAndUpdate() {
  if (state.tracks.length <= memorySettings.compactInterval) {
    setStatus('Not enough tracks to compact.');
    return;
  }
  const removed = await compactByInterval(state.username, memorySettings.compactInterval);
  state.tracks = await getAll(state.username);
  clearRender();
  await displayImages();
  updateTimestamp();
  setStatus(`Compacted, removed ${removed} tracks. ${state.tracks.length.toLocaleString()} tracks remain.`);
}

function scheduleIdleCleanup() {
  if (typeof requestIdleCallback !== 'undefined') {
    requestIdleCallback(() => performIdleCleanup(), { timeout: 5000 });
  } else {
    setTimeout(performIdleCleanup, 100);
  }
}

async function performIdleCleanup() {
  if (!state.username || state.tracks.length === 0) return;
  const mem = getMemoryUsage();
  if (mem.sizeBytes > 50 * 1024 * 1024) {
    const removed = await compactByInterval(state.username, Math.max(memorySettings.compactInterval, 5));
    if (removed > 0) {
      state.tracks = await getAll(state.username);
      console.log(`Idle cleanup: removed ${removed} tracks. Current: ${state.tracks.length}`);
    }
  }
}

async function loadFromCache() {
  state.username = localStorage.getItem('username') || '';
  inputEl.value = state.username;

  if (!state.username) {
    state.tracks = [];
    return;
  }

  const localTracks = JSON.parse(localStorage.getItem('tracks')) || [];
  if (localTracks.length > 0) {
    await migrateFromLocalStorage(state.username, localTracks);
    localStorage.removeItem('tracks');
  }

  state.tracks = await getAll(state.username);
  const meta = await getMeta(state.username);
  state.totalTracks = meta?.tracks || 0;
  mostRecentSavedTrack = state.tracks.length > 0 ? state.tracks[0] : null;
}

async function resetData() {
  const prevUsername = state.username;
  state.tracks = [];
  state.username = '';
  state.isFetching = false;
  state.totalTracks = 0;

  localStorage.removeItem('tracks');
  localStorage.removeItem('username');
  localStorage.removeItem('visited');

  if (prevUsername) {
    await clearUser(prevUsername);
  }

  timestampEl.classList = '';
  setTimestamp('');
  setStatus('');
}

function calculateTimestamp() {
  const perc = getScrollPercent() || 0;
  const itemIndex = perc >= 1 ? state.tracks.length - 1 : Math.floor(perc * state.tracks.length);
  const timestring = moment.unix(state.tracks[itemIndex].date).format('MMMM YYYY');
  return timestring;
}

let oldScroll = 0;
window.addEventListener('scroll', async () => {
  if (oldScroll < window.scrollY) {
    if (!navEl.classList.contains('hidden')) {
      navEl.classList += 'hidden';
    }
  } else {
    if (navEl.classList.contains('hidden')) {
      navEl.classList = '';
    }
  }
  oldScroll = window.scrollY;
  setTimestamp(calculateTimestamp(state.tracks));

  const perc = getScrollPercent() || 0;

  if (perc > 0.75) {
    await loadTracksAndDisplay(5);
  }
});

window.addEventListener('load', () => inputEl.focus());

function isTypingTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable;
}

function scrollToPercent(target) {
  const clamped = Math.max(0, Math.min(1, target));
  const h = document.documentElement;
  const b = document.body;
  const maxScroll = (h.scrollHeight || b.scrollHeight) - h.clientHeight;
  window.scrollTo({ top: maxScroll * clamped, behavior: 'smooth' });
}

function toggleShortcutsModal(force) {
  const modal = document.getElementById('shortcuts-modal');
  if (!modal) return;
  const willOpen = typeof force === 'boolean' ? force : !modal.classList.contains('open');
  modal.classList.toggle('open', willOpen);
}

document.addEventListener('keydown', (ev) => {
  const modal = document.getElementById('shortcuts-modal');
  const modalOpen = modal && modal.classList.contains('open');

  if (ev.key === 'Escape') {
    if (modalOpen) {
      ev.preventDefault();
      toggleShortcutsModal(false);
      return;
    }
    if (document.activeElement === inputEl) {
      inputEl.value = '';
      inputEl.blur();
      return;
    }
    if (settingsOpen) {
      toggleSettings();
      return;
    }
    const toast = document.getElementById('toast');
    if (toast) {
      toast.remove();
      return;
    }
  }

  if (isTypingTarget(ev.target)) return;

  if (ev.key === '/' || ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k')) {
    ev.preventDefault();
    inputEl.focus();
    inputEl.select();
    return;
  }

  if (ev.key === '?') {
    ev.preventDefault();
    toggleShortcutsModal();
    return;
  }

  if (ev.key === 'r' || ev.key === 'R') {
    if (state.username && !state.isFetching) {
      ev.preventDefault();
      loadTracksAndDisplay(1);
    }
    return;
  }

  if (ev.key === 'c' || ev.key === 'C') {
    ev.preventDefault();
    toggleSettings();
    return;
  }

  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    if (state.tracks.length === 0) return;
    ev.preventDefault();
    const step = 0.1;
    const current = getScrollPercent() || 0;
    const next = ev.key === 'ArrowDown' ? current + step : current - step;
    scrollToPercent(next);
  }
});

document.getElementById('shortcuts-modal')?.addEventListener('click', (ev) => {
  if (ev.target.id === 'shortcuts-modal') toggleShortcutsModal(false);
});

inputEl.addEventListener('keydown', async (ev) => {
  if (ev.keyCode == 13 && ev.target.value !== state.username) {
    resetData();
    clearRender();

    if (ev.target.value === '') {
      setStatus(initalMessageHTML);
      return;
    }

    state.username = ev.target.value.trim();
    inputEl.value = state.username;
    localStorage.setItem('username', state.username);
    await loadTracksAndDisplay();
  }
});

function updateTimestamp() {
  const dateFormat = 'MMMM Do YYYY';
  const mostRecentTrackTime = moment.unix(state.tracks[0].date).format(dateFormat);
  const oldestTrackTime = moment.unix(state.tracks[state.tracks.length - 1].date).format(dateFormat);

  if (mostRecentTrackTime && oldestTrackTime) {
    const memStats = state.username ? getMemoryStatsHTML() : '';
    setStatus(`Showing ${state.tracks.length} tracks from ${mostRecentTrackTime} to ${oldestTrackTime} ${memStats}`);
    setTimestampVisible();
    setTimestamp(calculateTimestamp(state.tracks));
  }
}

async function loadTracksAndDisplay(totalPages = 10) {
  if (state.isFetching) {
    return;
  }

  console.log('Getting new tracks...');

  state.isFetching = true;

  const oldestTrackDate = state.tracks.length > 0 ? state.tracks[state.tracks.length - 1].date : undefined;
  let newTracks;
  try {
    newTracks = await fetchTracks(state.username, totalPages, oldestTrackDate);
  } catch (error) {
    console.log(error);
    setStatus(error.message);
    showToast(error.message, 'error');
    setupToastRetry(() => loadTracksAndDisplay(totalPages));
    return;
  } finally {
    state.isFetching = false;
  }

  state.tracks = state.tracks.concat(newTracks);
  state.totalTracks = state.tracks.length;

  await set(state.username, newTracks);

  await displayImages(newTracks);
  updateTimestamp();
}

(async () => {
  if (typeof flushPendingFetches === 'undefined') window.flushPendingFetches = () => {};
  flushPendingFetches();
  loadMemorySettings();

  if (localStorage.getItem('version') !== '3') {
    await resetData();
    await loadTracksAndDisplay();
    localStorage.setItem('version', '3');
    return;
  }

  if (localStorage.getItem('username')) {
    await loadFromCache();

    if (state.tracks.length > 0) {
      await displayImages();
      updateTimestamp();
      scheduleIdleCleanup();
    } else {
      await loadTracksAndDisplay();
    }
  }
})();
