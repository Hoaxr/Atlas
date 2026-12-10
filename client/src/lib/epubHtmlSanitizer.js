import DOMPurify from 'dompurify';

const ALLOWED_TAGS = [
  'a', 'abbr', 'address', 'article', 'aside', 'b', 'bdi', 'bdo', 'blockquote', 'br',
  'caption', 'cite', 'code', 'col', 'colgroup', 'dd', 'del', 'details', 'dfn', 'div',
  'dl', 'dt', 'em', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr',
  'i', 'img', 'ins', 'kbd', 'li', 'main', 'mark', 'ol', 'p', 'pre', 'q', 's', 'samp',
  'section', 'small', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td',
  'tfoot', 'th', 'thead', 'tr', 'u', 'ul', 'var', 'wbr',
];

const ALLOWED_ATTR = [
  'alt', 'aria-label', 'cite', 'colspan', 'dir', 'headers', 'height', 'href', 'lang',
  'rowspan', 'scope', 'src', 'start', 'title', 'type', 'value', 'width',
];

export const resolveEpubRelativePath = (baseDir, relPath) => {
  if (!relPath) return '';
  const cleanRel = relPath.split('#')[0].split('?')[0];
  if (!baseDir) return cleanRel.replace(/^\/+/, '');
  const stack = baseDir.split('/').filter(Boolean);
  for (const part of cleanRel.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/');
};

export const sanitizeEpubChapterHtml = (rawHtml, chapterDir, assetUrlMap = new Map()) => {
  const safeHtml = DOMPurify.sanitize(typeof rawHtml === 'string' ? rawHtml : '', {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    FORBID_ATTR: ['style'],
  });
  const doc = new window.DOMParser().parseFromString(safeHtml, 'text/html');

  doc.querySelectorAll('a[href]').forEach((anchor) => {
    const href = Array.from(anchor.getAttribute('href') || '')
      .filter((character) => {
        const code = character.charCodeAt(0);
        return code > 0x1f && (code < 0x7f || code > 0x9f);
      })
      .join('')
      .trim();
    try {
      const parsed = new URL(href, window.location.href);
      if (!href || !['http:', 'https:', 'mailto:', 'tel:'].includes(parsed.protocol)) {
        anchor.removeAttribute('href');
        return;
      }

      anchor.setAttribute('href', parsed.href);
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.origin !== window.location.origin) {
        anchor.setAttribute('target', '_blank');
        anchor.setAttribute('rel', 'noopener noreferrer');
      }
    } catch {
      anchor.removeAttribute('href');
    }
  });

  doc.querySelectorAll('img[src]').forEach((img) => {
    const src = img.getAttribute('src');
    if (/^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z0-9+/]*={0,2}$/i.test(src)) return;
    const resolved = resolveEpubRelativePath(chapterDir, src);
    let blobUrl = assetUrlMap.get(resolved);
    if (!blobUrl) {
      try {
        blobUrl = assetUrlMap.get(decodeURIComponent(resolved));
      } catch {
        blobUrl = null;
      }
    }
    if (blobUrl) img.setAttribute('src', blobUrl);
    else img.removeAttribute('src');
  });

  return doc.body ? doc.body.innerHTML : '';
};
