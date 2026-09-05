const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
const inputEl = document.getElementById('input-username');
const navEl = document.querySelector('nav');
const timestampEl = document.getElementById('timestamp');
const statusEl = document.getElementById('status');

function setStatus(message) {
  statusEl.innerHTML = message;
}

function setTimestamp(message) {
  timestampEl.innerHTML = message;
}

function setTimestampVisible() {
  if (!timestampEl.classList.contains('visible')) {
    timestampEl.classList += 'visible';
  }
}

function clearRender() {
  VirtualScroll.clear();
}

function getScrollPercent() {
  const h = document.documentElement,
    b = document.body,
    st = 'scrollTop',
    sh = 'scrollHeight';
  return (h[st] || b[st]) / ((h[sh] || b[sh]) - h.clientHeight);
}

let _scrollHandler = null;

function displayImages(newTracks) {
  const isReload = !newTracks || newTracks === state.tracks;
  if (isReload) {
    VirtualScroll.setTracks(() => state.tracks, _scrollHandler);
  } else {
    VirtualScroll.appendTracks(newTracks, _scrollHandler);
  }
}

function setScrollHandler(fn) {
  _scrollHandler = fn;
}
