import { set, getAll, getMeta, clearUser, migrateFromLocalStorage } from './cache.js';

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
    setStatus(`Showing ${state.tracks.length} tracks from ${mostRecentTrackTime} to ${oldestTrackTime}`);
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
  flushPendingFetches();

  if (localStorage.getItem('version') !== '2') {
    resetData();
    await loadTracksAndDisplay();
    localStorage.setItem('version', '2');
    return;
  }

  if (localStorage.getItem('username')) {
    loadFromLocalStorage();

    if (state.tracks.length > 0) {
      await displayImages();
      updateTimestamp();
    } else {
      await loadTracksAndDisplay();
    }
  }
})();
