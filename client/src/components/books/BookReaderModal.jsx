import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import JSZip from 'jszip';
import {
  X, ChevronLeft, ChevronRight, ChevronUp, ChevronDown, BookOpen, List, Loader2,
  Minus, Plus, Download, AlertCircle
} from 'lucide-react';
import api from '../../lib/api';
import { bookFileStreamUrl } from '../../lib/posterUrl';

const THEMES = {
  dark: { label: 'Dark', bg: 'bg-[#0b1320]', text: 'text-slate-200', prose: 'prose-invert', border: 'border-[#1c2d46]', balloon: 'bg-[#0d1829]/85 border-[#1c2d46] text-cyan-400 hover:text-white' },
  sepia: { label: 'Sepia', bg: 'bg-[#f4ecd8]', text: 'text-[#3b2f1e]', prose: '', border: 'border-[#dccbb0]', balloon: 'bg-[#ebe0c6]/90 border-[#d2bea0] text-[#5c4931] hover:text-[#3b2f1e]' },
  light: { label: 'Light', bg: 'bg-white', text: 'text-slate-900', prose: '', border: 'border-slate-200', balloon: 'bg-slate-100/90 border-slate-300 text-slate-700 hover:text-slate-950' },
};

const resolveRelativePath = (baseDir, relPath) => {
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

const sanitizeChapterHtml = (rawHtml, chapterDir, assetUrlMap) => {
  const parser = new window.DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');

  doc.querySelectorAll('script, iframe, object, embed, link[rel="stylesheet"], style').forEach((el) => el.remove());

  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.toLowerCase().startsWith('on')) {
        el.removeAttribute(attr.name);
      } else if ((attr.name === 'href' || attr.name === 'src') && attr.value.trim().toLowerCase().startsWith('javascript:')) {
        el.removeAttribute(attr.name);
      }
    }
  });

  doc.querySelectorAll('img, image').forEach((img) => {
    const srcAttr = img.hasAttribute('src') ? 'src' : img.hasAttribute('xlink:href') ? 'xlink:href' : null;
    if (!srcAttr) return;
    const val = img.getAttribute(srcAttr);
    if (!val || val.startsWith('data:') || val.startsWith('blob:') || val.startsWith('http')) return;
    const resolved = resolveRelativePath(chapterDir, val);
    const blobUrl = assetUrlMap.get(resolved) || assetUrlMap.get(decodeURIComponent(resolved));
    if (blobUrl) {
      img.setAttribute(srcAttr, blobUrl);
    }
  });

  return doc.body ? doc.body.innerHTML : rawHtml;
};

export default function BookReaderModal({ open, onClose, book, file, initialProgress, onProgressSaved }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [chapters, setChapters] = useState([]);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [scrollPercent, setScrollPercent] = useState(0);
  const [chapterHtml, setChapterHtml] = useState('');
  const [tocOpen, setTocOpen] = useState(false);
  const [chromeHidden, setChromeHidden] = useState(false);
  const [theme, setTheme] = useState(() => localStorage.getItem('atlas_reader_theme') || 'dark');
  const [fontSize, setFontSize] = useState(() => Number(localStorage.getItem('atlas_reader_font_size')) || 17);

  const zipRef = useRef(null);
  const assetUrlsRef = useRef(new Map());
  const contentRef = useRef(null);
  const pendingScrollPercentRef = useRef(null);
  const saveTimerRef = useRef(null);
  const latestStateRef = useRef({ chapterIndex: 0, scrollPercent: 0, totalChapters: 0 });
  const initialProgressRef = useRef(initialProgress);
  initialProgressRef.current = initialProgress;
  const onProgressSavedRef = useRef(onProgressSaved);
  onProgressSavedRef.current = onProgressSaved;

  const isPdf = (file?.format || '').toUpperCase() === 'PDF' || /\.pdf$/i.test(file?.file_path || '');
  const streamUrl = file ? bookFileStreamUrl(file.id, false) : '';

  const persistProgress = useCallback(async (chIdx, scrollPct, totalCh) => {
    if (!book?.id || !file?.id || totalCh <= 0) return;
    const clampedScroll = Math.min(1, Math.max(0, scrollPct || 0));
    const overall = Math.min(100, Math.round(((chIdx + clampedScroll) / totalCh) * 1000) / 10);
    localStorage.setItem(`atlas_book_reader_${file.id}`, JSON.stringify({ chapter_index: chIdx, scroll_percent: clampedScroll }));
    try {
      const res = await api.put(`/library/books/${book.id}/progress`, {
        file_id: file.id,
        media_kind: 'ebook',
        chapter_index: chIdx,
        total_chapters: totalCh,
        scroll_percent: clampedScroll,
        progress_percent: overall,
      });
      if (res.data?.data && onProgressSavedRef.current) {
        onProgressSavedRef.current(res.data.data);
      }
    } catch { /* ignore */ }
  }, [book?.id, file?.id]);

  const scheduleSaveProgress = useCallback((chIdx, scrollPct, totalCh) => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      persistProgress(chIdx, scrollPct, totalCh);
    }, 1200);
  }, [persistProgress]);

  const handleClose = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const { chapterIndex: chIdx, scrollPercent: scPct, totalChapters: tot } = latestStateRef.current;
    if (!isPdf && tot > 0) {
      persistProgress(chIdx, scPct, tot);
    }
    onClose();
  }, [isPdf, persistProgress, onClose]);

  const cleanupAssets = useCallback(() => {
    for (const url of assetUrlsRef.current.values()) {
      try { URL.revokeObjectURL(url); } catch { /* ignore */ }
    }
    assetUrlsRef.current.clear();
    zipRef.current = null;
  }, []);

  useEffect(() => {
    localStorage.setItem('atlas_reader_theme', theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem('atlas_reader_font_size', String(fontSize));
  }, [fontSize]);

  useEffect(() => {
    if (!open || !file || isPdf) return undefined;

    let cancelled = false;
    setLoading(true);
    setError(null);
    setChapters([]);
    setChapterHtml('');

    (async () => {
      try {
        const res = await api.get(`/library/books/files/${file.id}/stream`, { responseType: 'arraybuffer' });
        if (cancelled) return;

        const zip = await JSZip.loadAsync(res.data);
        zipRef.current = zip;

        const containerFile = zip.file('META-INF/container.xml');
        if (!containerFile) throw new Error('Invalid EPUB: missing container.xml');
        const containerXml = await containerFile.async('text');
        const parser = new window.DOMParser();
        const containerDoc = parser.parseFromString(containerXml, 'application/xml');
        const rootfileEl = containerDoc.querySelector('rootfile');
        const opfPath = rootfileEl?.getAttribute('full-path');
        if (!opfPath || !zip.file(opfPath)) throw new Error('Invalid EPUB: missing OPF manifest');

        const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';
        const opfXml = await zip.file(opfPath).async('text');
        const opfDoc = parser.parseFromString(opfXml, 'application/xml');

        const manifestMap = new Map();
        opfDoc.querySelectorAll('manifest > item').forEach((item) => {
          const id = item.getAttribute('id');
          const href = item.getAttribute('href');
          const mediaType = item.getAttribute('media-type') || '';
          if (id && href) {
            manifestMap.set(id, {
              href: resolveRelativePath(opfDir, href),
              mediaType,
              properties: item.getAttribute('properties') || '',
            });
          }
        });

        // Preload image assets to blob URLs
        const assetEntries = Array.from(manifestMap.values()).filter((m) => m.mediaType.startsWith('image/'));
        await Promise.all(
          assetEntries.map(async (asset) => {
            const zf = zip.file(asset.href) || zip.file(decodeURIComponent(asset.href));
            if (!zf) return;
            const blob = await zf.async('blob');
            const typedBlob = new Blob([blob], { type: asset.mediaType });
            assetUrlsRef.current.set(asset.href, URL.createObjectURL(typedBlob));
          })
        );

        // Parse optional NCX TOC titles
        const tocTitles = new Map();
        const ncxItem = Array.from(manifestMap.values()).find((m) => m.mediaType === 'application/x-dtbncx+xml');
        if (ncxItem && zip.file(ncxItem.href)) {
          const ncxDir = ncxItem.href.includes('/') ? ncxItem.href.slice(0, ncxItem.href.lastIndexOf('/')) : '';
          const ncxXml = await zip.file(ncxItem.href).async('text');
          const ncxDoc = parser.parseFromString(ncxXml, 'application/xml');
          ncxDoc.querySelectorAll('navPoint').forEach((np) => {
            const label = np.querySelector('navLabel > text')?.textContent?.trim();
            const src = np.querySelector('content')?.getAttribute('src');
            if (label && src) {
              tocTitles.set(resolveRelativePath(ncxDir, src), label);
            }
          });
        }

        const spineChapters = [];
        opfDoc.querySelectorAll('spine > itemref').forEach((itemref, idx) => {
          const idref = itemref.getAttribute('idref');
          const entry = manifestMap.get(idref);
          if (entry) {
            spineChapters.push({
              href: entry.href,
              title: tocTitles.get(entry.href) || `Section ${idx + 1}`,
            });
          }
        });

        if (spineChapters.length === 0) throw new Error('No readable chapters found in EPUB');
        if (cancelled) return;

        let savedIdx = 0;
        let savedScroll = 0;
        const initProg = initialProgressRef.current;
        if (initProg && Number(initProg.file_id) === Number(file.id)) {
          savedIdx = Number(initProg.chapter_index) || 0;
          savedScroll = Number(initProg.scroll_percent) || 0;
        } else {
          try {
            const raw = localStorage.getItem(`atlas_book_reader_${file.id}`);
            if (raw) {
              const parsed = JSON.parse(raw);
              if (typeof parsed === 'number') savedIdx = parsed;
              else if (parsed && typeof parsed === 'object') {
                savedIdx = Number(parsed.chapter_index) || 0;
                savedScroll = Number(parsed.scroll_percent) || 0;
              }
            }
          } catch { /* ignore */ }
        }
        const initialIdx = Math.min(Math.max(0, savedIdx), spineChapters.length - 1);
        pendingScrollPercentRef.current = savedScroll > 0 ? savedScroll : null;
        setScrollPercent(savedScroll);
        latestStateRef.current = { chapterIndex: initialIdx, scrollPercent: savedScroll, totalChapters: spineChapters.length };
        setChapters(spineChapters);
        setChapterIndex(initialIdx);
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Failed to open EPUB file');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      cleanupAssets();
    };
  }, [open, file, isPdf, cleanupAssets]);

  useEffect(() => {
    if (!open || isPdf || chapters.length === 0 || !zipRef.current) return;
    const current = chapters[chapterIndex];
    if (!current) return;

    let cancelled = false;
    (async () => {
      const zf = zipRef.current.file(current.href) || zipRef.current.file(decodeURIComponent(current.href));
      if (!zf) return;
      const html = await zf.async('text');
      if (cancelled) return;
      const chapterDir = current.href.includes('/') ? current.href.slice(0, current.href.lastIndexOf('/')) : '';
      setChapterHtml(sanitizeChapterHtml(html, chapterDir, assetUrlsRef.current));
      const restoreScroll = pendingScrollPercentRef.current;
      pendingScrollPercentRef.current = null;
      const nextScroll = restoreScroll !== null ? restoreScroll : 0;
      setScrollPercent(nextScroll);
      latestStateRef.current = { chapterIndex, scrollPercent: nextScroll, totalChapters: chapters.length };
      persistProgress(chapterIndex, nextScroll, chapters.length);

      window.setTimeout(() => {
        if (!contentRef.current) return;
        if (restoreScroll !== null && restoreScroll > 0) {
          const maxScroll = Math.max(0, contentRef.current.scrollHeight - contentRef.current.clientHeight);
          contentRef.current.scrollTop = restoreScroll * maxScroll;
        } else {
          contentRef.current.scrollTop = 0;
        }
      }, 60);
    })();

    return () => { cancelled = true; };
  }, [open, isPdf, chapters, chapterIndex, file?.id, persistProgress]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') handleClose();
      else if (!isPdf && e.key === 'ArrowRight' && chapterIndex < chapters.length - 1) setChapterIndex((i) => i + 1);
      else if (!isPdf && e.key === 'ArrowLeft' && chapterIndex > 0) setChapterIndex((i) => i - 1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, handleClose, isPdf, chapterIndex, chapters.length]);

  if (!open || !file) return null;

  const activeTheme = THEMES[theme] || THEMES.dark;

  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col bg-[#080f1a]/95 backdrop-blur-md">
      {/* Top Toolbar */}
      {!chromeHidden && (
        <div className="border-b border-[#1c2d46] bg-[#0d1829] shrink-0">
          <div className="flex items-center justify-between gap-2 sm:gap-3 px-3 sm:px-6 py-2.5 sm:py-3">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <BookOpen className="w-5 h-5 text-cyan-400 shrink-0" />
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold text-slate-100 truncate">{book?.title || 'Book Reader'}</h2>
                <p className="text-xs text-slate-400 truncate">
                  {book?.author_name ? `${book.author_name} · ` : ''}{file.format}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {!isPdf && chapters.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setTocOpen((v) => !v)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 transition-colors ${tocOpen
                      ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                      : 'bg-[#101e31] text-slate-300 border-[#1c2d46] hover:text-white'
                      }`}
                    title="Table of Contents"
                  >
                    <List className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Chapters</span>
                  </button>

                  <div className="hidden md:flex items-center bg-[#101e31] border border-[#1c2d46] rounded-lg p-0.5">
                    <button
                      type="button"
                      onClick={() => setFontSize((s) => Math.max(13, s - 1))}
                      className="p-1.5 text-slate-300 hover:text-white"
                      title="Decrease font size"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-2 text-xs font-mono text-slate-300">{fontSize}px</span>
                    <button
                      type="button"
                      onClick={() => setFontSize((s) => Math.min(26, s + 1))}
                      className="p-1.5 text-slate-300 hover:text-white"
                      title="Increase font size"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="hidden md:flex items-center bg-[#101e31] border border-[#1c2d46] rounded-lg p-0.5">
                    {Object.entries(THEMES).map(([key, t]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setTheme(key)}
                        className={`px-2 py-1 rounded text-xs font-semibold transition-colors ${theme === key ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
                          }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  setTocOpen(false);
                  setChromeHidden(true);
                }}
                className="p-2 rounded-lg bg-[#101e31] hover:bg-[#162740] border border-[#1c2d46] text-slate-300 hover:text-white transition-colors"
                title="Minimize toolbars"
                aria-label="Minimize toolbars"
              >
                <ChevronUp className="w-4 h-4" />
              </button>

              <a
                href={bookFileStreamUrl(file.id, true)}
                className="p-2 rounded-lg bg-[#101e31] hover:bg-[#162740] border border-[#1c2d46] text-slate-300 hover:text-white transition-colors"
                title="Download file"
              >
                <Download className="w-4 h-4" />
              </a>

              <button
                type="button"
                onClick={handleClose}
                className="p-2 rounded-lg bg-[#101e31] hover:bg-[#162740] border border-[#1c2d46] text-slate-300 hover:text-white transition-colors"
                title="Close reader (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {!isPdf && chapters.length > 0 && (
            <div className="flex md:hidden items-center justify-between gap-2 px-3 pb-2.5 pt-0.5">
              <div className="flex items-center bg-[#101e31] border border-[#1c2d46] rounded-lg p-0.5">
                {Object.entries(THEMES).map(([key, t]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTheme(key)}
                    className={`px-2.5 py-1 rounded text-xs font-semibold transition-colors ${theme === key ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
                      }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center bg-[#101e31] border border-[#1c2d46] rounded-lg p-0.5">
                <button
                  type="button"
                  onClick={() => setFontSize((s) => Math.max(13, s - 1))}
                  className="p-1.5 text-slate-300 hover:text-white"
                  title="Decrease font size"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="px-2 text-xs font-mono text-slate-300">{fontSize}px</span>
                <button
                  type="button"
                  onClick={() => setFontSize((s) => Math.min(26, s + 1))}
                  className="p-1.5 text-slate-300 hover:text-white"
                  title="Increase font size"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Main Content */}
      <div className="relative flex-1 flex min-h-0 overflow-hidden">
        {chromeHidden && (
          <button
            type="button"
            onClick={() => setChromeHidden(false)}
            className={`fixed top-3 left-3 z-30 w-9 h-9 rounded-full backdrop-blur-md border shadow-lg flex items-center justify-center transition-all hover:scale-105 active:scale-95 ${activeTheme.balloon}`}
            title="Show reader controls"
            aria-label="Show reader controls"
          >
            <ChevronDown className="w-5 h-5" />
          </button>
        )}
        {!isPdf && tocOpen && chapters.length > 0 && (
          <div className="absolute inset-y-0 left-0 z-20 sm:static w-72 max-w-[85vw] border-r border-[#1c2d46] bg-[#0d1829] overflow-y-auto p-3 space-y-1 shrink-0 shadow-2xl sm:shadow-none">
            <p className="px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Contents ({chapters.length})
            </p>
            {chapters.map((ch, idx) => (
              <button
                key={ch.href + idx}
                type="button"
                onClick={() => {
                  setChapterIndex(idx);
                  setTocOpen(false);
                }}
                className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium truncate transition-colors ${idx === chapterIndex
                  ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                  : 'text-slate-300 hover:bg-[#162740]'
                  }`}
              >
                {ch.title}
              </button>
            ))}
          </div>
        )}

        {isPdf ? (
          <iframe
            src={streamUrl}
            title={book?.title || 'PDF Reader'}
            className="w-full h-full border-0 bg-slate-950"
          />
        ) : loading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-slate-400">
            <Loader2 className="w-8 h-8 animate-spin text-cyan-400" />
            <p className="text-sm">Loading book...</p>
          </div>
        ) : error ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-rose-400 p-6 text-center">
            <AlertCircle className="w-8 h-8" />
            <p className="text-sm font-medium">{error}</p>
            <a
              href={bookFileStreamUrl(file.id, true)}
              className="px-4 py-2 rounded-xl bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-xs font-semibold"
            >
              Download File Instead
            </a>
          </div>
        ) : (
          <div
            ref={contentRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
              const pct = maxScroll > 0 ? Math.min(1, Math.max(0, el.scrollTop / maxScroll)) : 0;
              setScrollPercent(pct);
              latestStateRef.current = { chapterIndex, scrollPercent: pct, totalChapters: chapters.length };
              scheduleSaveProgress(chapterIndex, pct, chapters.length);
            }}
            className={`flex-1 overflow-y-auto px-5 sm:px-10 py-8 ${activeTheme.bg} ${activeTheme.text} transition-colors`}
          >
            <article
              style={{ fontSize: `${fontSize}px`, lineHeight: 1.75 }}
              className="max-w-3xl mx-auto space-y-4 [&_img]:max-w-full [&_img]:h-auto [&_img]:mx-auto [&_img]:rounded-lg [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mb-4 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:mt-6 [&_h2]:mb-3 [&_p]:mb-4"
              dangerouslySetInnerHTML={{ __html: chapterHtml }}
            />
          </div>
        )}
      </div>

      {/* Bottom Chapter Navigation for EPUB */}
      {!chromeHidden && !isPdf && chapters.length > 0 && (
        <div className="flex items-center justify-between px-4 sm:px-6 py-2.5 border-t border-[#1c2d46] bg-[#0d1829] shrink-0">
          <button
            type="button"
            disabled={chapterIndex <= 0}
            onClick={() => setChapterIndex((i) => Math.max(0, i - 1))}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#101e31] hover:bg-[#162740] border border-[#1c2d46] text-xs font-semibold text-slate-200 disabled:opacity-40 disabled:pointer-events-none"
          >
            <ChevronLeft className="w-4 h-4" /> Previous
          </button>

          <span className="text-xs text-slate-400 font-medium truncate px-3">
            {chapters[chapterIndex]?.title} ({chapterIndex + 1} / {chapters.length})
            {chapters.length > 0 && ` · ${Math.min(100, Math.round(((chapterIndex + scrollPercent) / chapters.length) * 100))}%`}
          </span>

          <button
            type="button"
            disabled={chapterIndex >= chapters.length - 1}
            onClick={() => setChapterIndex((i) => Math.min(chapters.length - 1, i + 1))}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#101e31] hover:bg-[#162740] border border-[#1c2d46] text-xs font-semibold text-slate-200 disabled:opacity-40 disabled:pointer-events-none"
          >
            Next <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>,
    document.body
  );
}
