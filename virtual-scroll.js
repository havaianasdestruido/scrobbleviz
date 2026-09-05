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
    for (const container of pool) {
      container.style.width = cellW + 'px';
      container.style.height = cellH + 'px';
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
      const container = document.createElement('div');
      container.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;will-change:transform;overflow:hidden;background:#333;';
      container.dataset.slot = '-1';
      vizEl.appendChild(container);
      pool.push(container);
      freeSlots.push(i);
    }
  }

  function placeSlot(container, index) {
    const r = rowOf(index);
    const c = index - r * columns;
    container.style.transform = `translate(${c * cellW}px, ${r * cellH}px)`;
    container.dataset.slot = String(index);
  }

  function bindImage(container, index) {
    const cover = tracks[index].cover;
    if (container.dataset.src !== cover) {
      container.dataset.src = cover;
      attachProgressiveImage(container, cover);
    }
    placeSlot(container, index);
    boundAt.set(index, container);
  }

  function releaseImage(container) {
    const idx = parseInt(container.dataset.slot, 10);
    if (idx >= 0) boundAt.delete(idx);
    container.dataset.slot = '-1';
    delete container.dataset.src;
  }

  function repositionAll() {
    topSpacer.style.height = topPad + 'px';
    bottomSpacer.style.height = totalHeight() + 'px';
    for (const container of pool) {
      const idx = parseInt(container.dataset.slot, 10);
      if (idx >= 0) placeSlot(container, idx);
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

    for (const [idx, container] of boundAt) {
      if (!want.has(idx)) {
        releaseImage(container);
        freeSlots.push(pool.indexOf(container));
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
    for (const container of pool) releaseImage(container);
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
        for (const container of pool) container.style.height = cellH + 'px';
        repositionAll();
        syncVisible();
      }
    },
  };
})();
