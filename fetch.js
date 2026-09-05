const API_KEY = '56b54ab233380061bbdd39999aedef89';
const TRACKS_PER_PAGE = 50;
const MAX_PAGES = 375;
const DEFAULT_IMG = '2a96cbd8b46e442fc41c2b86b821562f.png';
const ALBUM_IMG_BASE_URL = 'https://lastfm.freetls.fastly.net/i/u/174s/';

const MAX_CONCURRENT = 5;
const PREFETCH_THRESHOLD = 0.75;

const getUrl = (username, page, toDate, tracksPerPage = TRACKS_PER_PAGE) =>
  `https://ws.audioscrobbler.com/2.0/?method=user.getrecenttracks&user=${username}&api_key=${API_KEY}&format=json&limit=${tracksPerPage}&page=${page}&to=${toDate}`;

const parseTrack = (track) => {
  const patt = new RegExp('[^/]*$');
  const fileName = patt.exec(track.image[2]['#text'])[0] ?? DEFAULT_IMG;

  return {
    date: track.date.uts,
    cover: fileName,
  };
};

const parsePage = (page) => {
  const tracks = page.track;
  return tracks.filter((track) => !!track.date).map(parseTrack);
};

class NetworkMonitor {
  constructor(sampleSize = 5) {
    this.samples = [];
    this.sampleSize = sampleSize;
    this.avgLatency = 500;
    this.batchSize = 10;
  }

  recordLatency(latencyMs) {
    this.samples.push(latencyMs);
    if (this.samples.length > this.sampleSize) {
      this.samples.shift();
    }
    this.avgLatency = this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
    this.batchSize = this.calculateBatchSize();
  }

  calculateBatchSize() {
    if (this.avgLatency < 200) return 25;
    if (this.avgLatency < 400) return 15;
    if (this.avgLatency < 800) return 10;
    return 5;
  }

  getBatchSize() {
    return this.batchSize;
  }
}

class FetchQueue {
  constructor(concurrency = MAX_CONCURRENT) {
    this.concurrency = concurrency;
    this.queue = [];
    this.running = 0;
  }

  async add(task) {
    return new Promise((resolve, reject) => {
      this.queue.push({ task, resolve, reject });
      this.process();
    });
  }

  async process() {
    while (this.running < this.concurrency && this.queue.length > 0) {
      const { task, resolve, reject } = this.queue.shift();
      this.running++;
      task()
        .then(resolve)
        .catch(reject)
        .finally(() => {
          this.running--;
          this.process();
        });
    }
  }
}

const networkMonitor = new NetworkMonitor();
const fetchQueue = new FetchQueue(MAX_CONCURRENT);
let prefetchPromise = null;
let lastPrefetchParams = null;

async function fetchPage(username, page, toDate) {
  const startTime = performance.now();
  
  const response = await fetch(getUrl(username, page, toDate), {
    method: 'GET',
  });

  const latency = performance.now() - startTime;
  networkMonitor.recordLatency(latency);

  if (response.status === 404) {
    throw new Error('Could not find user with that name. Please check the spelling.');
  }

  const data = await response.json();

  if (data.error === 17) {
    throw new Error('Please turn on your hidden your recent track visibility in Profile > Privacy & try again.');
  } else if (data.error) {
    throw new Error(data.error.message);
  }

  return data.recenttracks;
}

async function fetchTracks(username, totalPages, toDate, cachedTracks = []) {
  const seenDates = new Set(cachedTracks.map(t => t.date));
  const allTracks = [...cachedTracks];
  
  const batchSize = networkMonitor.getBatchSize();
  
  for (let i = 1; i <= totalPages; i += batchSize) {
    const batchEnd = Math.min(i + batchSize - 1, totalPages);
    const batch = [];
    
    for (let page = i; page <= batchEnd; page++) {
      batch.push(page);
    }
    
    const pages = await Promise.all(
      batch.map(page => fetchQueue.add(() => fetchPage(username, page, toDate)))
    );

    for (const pageData of pages) {
      const tracks = parsePage(pageData);
      for (const track of tracks) {
        if (!seenDates.has(track.date)) {
          seenDates.add(track.date);
          allTracks.push(track);
        }
      }
    }
  }

  allTracks.sort((a, b) => b.date - a.date);
  return allTracks;
}

async function prefetchTracks(username, currentPage, toDate) {
  const cacheKey = `${username}:${currentPage}:${toDate}`;
  if (prefetchPromise && lastPrefetchParams === cacheKey) {
    return prefetchPromise;
  }

  lastPrefetchParams = cacheKey;
  prefetchPromise = (async () => {
    const batchSize = networkMonitor.getBatchSize();
    const prefetchPages = Math.min(batchSize, MAX_PAGES - currentPage);
    
    if (prefetchPages <= 0) return [];

    const pages = [];
    for (let i = 1; i <= prefetchPages; i++) {
      pages.push(currentPage + i);
    }

    const results = await Promise.all(
      pages.map(page => fetchQueue.add(() => fetchPage(username, page, toDate)))
    );

    return results.map(parsePage).flat();
  })();

  return prefetchPromise;
}

function shouldPrefetch(scrollPercent, currentPage) {
  return scrollPercent >= PREFETCH_THRESHOLD && 
         currentPage < MAX_PAGES &&
         !prefetchPromise;
}

export { fetchTracks, prefetchTracks, shouldPrefetch, networkMonitor };
