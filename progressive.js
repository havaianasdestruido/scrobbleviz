const ALBUM_THUMB_URL = 'https://lastfm.freetls.fastly.net/i/u/34s/';
const ALBUM_IMG_BASE_URL = 'https://lastfm.freetls.fastly.net/i/u/174s/';
const PLACEHOLDER_COLOR = '#333333';

function createProgressiveImage(src) {
  const container = document.createElement('div');
  container.style.cssText = `position:relative;width:100%;height:100%;overflow:hidden;background:${PLACEHOLDER_COLOR};`;

  const thumb = new Image();
  thumb.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;object-fit:cover;filter:blur(20px);transform:scale(1.1);opacity:1;transition:opacity 0.3s ease-out;';

  const full = new Image();
  full.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity 0.3s ease-out;';

  if (src) {
    thumb.src = `${ALBUM_THUMB_URL}${src}`;
    full.src = `${ALBUM_IMG_BASE_URL}${src}`;
  }

  full.onload = () => {
    full.style.opacity = '1';
    thumb.style.opacity = '0';
  };

  container._thumb = thumb;
  container._full = full;

  container.appendChild(thumb);
  container.appendChild(full);

  return container;
}

function attachProgressiveImage(container, src) {
  let imgContainer = container._imgContainer;
  if (!imgContainer) {
    imgContainer = createProgressiveImage(src);
    container._imgContainer = imgContainer;
    container.appendChild(imgContainer);
    return;
  }

  const thumb = imgContainer._thumb;
  const full = imgContainer._full;

  thumb.src = `${ALBUM_THUMB_URL}${src}`;
  full.onload = null;
  full.src = `${ALBUM_IMG_BASE_URL}${src}`;

  full.style.opacity = '0';
  thumb.style.opacity = '1';

  full.onload = () => {
    full.style.opacity = '1';
    thumb.style.opacity = '0';
  };
}
