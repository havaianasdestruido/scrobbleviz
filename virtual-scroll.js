(function () {
  const BUFFER = 50;
  const COLUMNS_DESKTOP = 20;
  const COLUMNS_MOBILE = 10;
  const POOL_SIZE = 200;

  let tracks = [];
  let columns = COLUMNS_DESKTOP;
  let cellW = 0;
  let cellH = 0;
  let topPad = 0;
  let pool = [];
  let freeSlots = [];
  let boundAt = new Map();
  let vizEl = null;
  let topSpacer = null;
  let bottomSpacer = null;
  let viewportStart = 0;
  let viewportEnd = 0;
  let onChangeCb = null;
  let scheduled = false;

  function columnsForViewport() {
    return window.innerWidth >= 1440 ? COLUMNS_DESKTOP : COLUMNS_MOBILE;
  }

  function rowOf(i) {
    return Math.floor(i / columns);
  }

  function recomputeLayout() {
    columns = columnsForViewport();
    cellW = window.innerWidth / columns;
    cellH = cellW;
    topPad = parseFloat(getComputedStyle(vizEl).marginTop) || 0;
    for (const img of pool) {
      img.style.width = cellW + 'px';
      img.style.height = cellH + 'px';
    }
  }

  function totalHeight() {
    if (tracks.length === 0) return 0;
    return topPad + rowOf(tracks.length - 1) * cellH + cellH;
  }

  function buildPool() {
    vizEl = document.getElementById('viz');
    topSpacer = document.createElement('div');
    bottomSpacer = document.createElement('div');
    vizEl.insertBefore(topSpacer, vizEl.firstChild);
    vizEl.appendChild(bottomSpacer);
    topSpacer.style.cssText = 'position:absolute;left:0;top:0;width:1px;';
    bottomSpacer.style.cssText = 'position:absolute;left:0;width:1px;';

    for (let i = 0; i < POOL_SIZE; i++) {
      const img = new Image();
      img.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;will-change:transform;';
      img.dataset.slot = '-1';
      vizEl.appendChild(img);
      pool.push(img);
      freeSlots.push(i);
    }
  }

  function placeSlot(img, index) {
    const r = rowOf(index);
    const c = index - r * columns;
    img.style.transform = `translate(${c * cellW}px, ${r * cellH}px)`;
    img.dataset.slot = String(index);
  }

  function bindImage(img, index) {
    const url = `${ALBUM_IMG_BASE_URL}/${tracks[index].cover}`;
    if (img.dataset.src !== url) {
      img.dataset.src = url;
      img.onload = null;
      img.onerror = null;
      img.onerror = () => {
        const fallback = `${ALBUM_IMG_BASE_URL}${DEFAULT_IMG}`;
        if (img.dataset.src !== fallback) {
          img.dataset.src = fallback;
          img.src = fallback;
        }
      };
      img.src = url;
    }
    placeSlot(img, index);
    boundAt.set(index, img);
  }

  function releaseImage(img) {
    const idx = parseInt(img.dataset.slot, 10);
    if (idx >= 0) boundAt.delete(idx);
    img.dataset.slot = '-1';
    delete img.dataset.src;
    img.src = '';
  }

  function repositionAll() {
    topSpacer.style.height = topPad + 'px';
    bottomSpacer.style.height = totalHeight() + 'px';
    for (const img of pool) {
      const idx = parseInt(img.dataset.slot, 10);
      if (idx >= 0) placeSlot(img, idx);
    }
  }

  function visibleRange() {
    const scrollTop = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop;
    const vh = window.innerHeight;
    const startRow = Math.max(0, Math.floor((scrollTop - topPad - cellH * BUFFER) / cellH));
    const lastRow = rowOf(Math.max(0, tracks.length - 1));
    const endRow = Math.min(lastRow + 1, Math.ceil((scrollTop + vh + cellH * BUFFER) / cellH));
    return [startRow * columns, Math.min(tracks.length, endRow * columns)];
  }

  function syncVisible() {
    if (tracks.length === 0) {
      viewportStart = 0;
      viewportEnd = 0;
      return;
    }
    const [start, end] = visibleRange();
    viewportStart = start;
    viewportEnd = end;
    const want = new Set();
    for (let i = start; i < end; i++) want.add(i);

    for (const [idx, img] of boundAt) {
      if (!want.has(idx)) {
        releaseImage(img);
        freeSlots.push(pool.indexOf(img));
      }
    }

    for (const idx of want) {
      if (boundAt.has(idx)) continue;
      let slot;
      if (freeSlots.length) {
        slot = freeSlots.pop();
      } else {
        let victimIdx = -1;
        for (let k = 0; k < pool.length; k++) {
          if (parseInt(pool[k].dataset.slot, 10) >= 0) {
            victimIdx = k;
            break;
          }
        }
        if (victimIdx < 0) continue;
        releaseImage(pool[victimIdx]);
        slot = victimIdx;
      }
      bindImage(pool[slot], idx);
    }
    if (onChangeCb) onChangeCb();
  }

  function scheduleSync() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      syncVisible();
    });
  }

  function resetBindings() {
    for (const img of pool) releaseImage(img);
    freeSlots.length = 0;
    for (let i = 0; i < pool.length; i++) freeSlots.push(i);
    boundAt.clear();
  }

  window.VirtualScroll = {
    init(getTracks, onChange) {
      tracks = getTracks();
      onChangeCb = onChange;
      recomputeLayout();
      buildPool();
      repositionAll();
      syncVisible();

      window.addEventListener('scroll', scheduleSync, { passive: true });
      window.addEventListener('resize', () => {
        recomputeLayout();
        repositionAll();
        syncVisible();
      });
    },
    setTracks(getTracks, onChange) {
      onChangeCb = onChange || onChangeCb;
      tracks = getTracks();
      resetBindings();
      recomputeLayout();
      repositionAll();
      syncVisible();
    },
    appendTracks(more, onChange) {
      onChangeCb = onChange || onChangeCb;
      tracks = tracks.concat(more);
      repositionAll();
      scheduleSync();
    },
    clear(onChange) {
      onChangeCb = onChange || onChangeCb;
      tracks = [];
      resetBindings();
      repositionAll();
      if (onChangeCb) onChangeCb();
    },
    getRange() {
      return [viewportStart, viewportEnd];
    },
    updateImageHeight(ratio) {
      if (ratio && ratio > 0) {
        cellH = cellW * ratio;
        for (const img of pool) img.style.height = cellH + 'px';
        repositionAll();
        syncVisible();
      }
    },
  };
})();
