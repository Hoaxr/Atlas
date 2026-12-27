import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Toaster, ToastBar, useToaster, useToasterStore, toast } from 'react-hot-toast';
import { ThemeProvider } from './lib/ThemeContext';
import { AudioPlayerProvider, useAudioPlayer } from './context/AudioPlayerContext';
import ErrorBoundary from './components/shared/ErrorBoundary';
import Layout from './components/layout/Layout';
import LoadingState from './components/shared/LoadingState';
import { isChunkLoadError, reloadForStaleChunk } from './lib/chunkReload';
import { isNativeApp, getServerUrl } from './lib/serverUrl';

const lazyWithRetry = (importer) =>
  lazy(() =>
    importer().catch((err) => {
      if (isChunkLoadError(err) && reloadForStaleChunk()) {
        return new Promise(() => {});
      }
      throw err;
    })
  );

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    reloadForStaleChunk();
  });
}

const Dashboard = lazyWithRetry(() => import('./pages/dashboard/Dashboard'));
const Discover = lazyWithRetry(() => import('./pages/Discover'));
const ShowDetails = lazyWithRetry(() => import('./pages/ShowDetails'));
const MovieDetails = lazyWithRetry(() => import('./pages/MovieDetails'));
const Tracker = lazyWithRetry(() => import('./pages/Tracker'));

const Settings = lazyWithRetry(() => import('./pages/Settings'));
const SystemTasks = lazyWithRetry(() => import('./pages/SystemTasks'));
const Downloads = lazyWithRetry(() => import('./pages/Downloads'));
const Status = lazyWithRetry(() => import('./pages/Status'));
const Calendar = lazyWithRetry(() => import('./pages/Calendar'));
const Statistics = lazyWithRetry(() => import('./pages/Statistics'));
const MediaHealth = lazyWithRetry(() => import('./pages/MediaHealth'));
const CleanupCandidates = lazyWithRetry(() => import('./pages/CleanupCandidates'));
const PersonDetails = lazyWithRetry(() => import('./pages/PersonDetails'));
const Login = lazyWithRetry(() => import('./pages/Login'));
const Setup = lazyWithRetry(() => import('./pages/Setup'));
const UserPortal = lazyWithRetry(() => import('./pages/UserPortal'));
const Requests = lazyWithRetry(() => import('./pages/Requests'));
const Watcher = lazyWithRetry(() => import('./pages/Watcher'));
const Music = lazyWithRetry(() => import('./pages/Music'));
const ArtistDetails = lazyWithRetry(() => import('./pages/ArtistDetails'));
const AlbumDetails = lazyWithRetry(() => import('./pages/AlbumDetails'));
const Books = lazyWithRetry(() => import('./pages/Books'));
const BookAuthorDetails = lazyWithRetry(() => import('./pages/BookAuthorDetails'));
const BookDetails = lazyWithRetry(() => import('./pages/BookDetails'));
const ServerConnect = lazyWithRetry(() => import('./pages/ServerConnect'));

import ProtectedRoute from './components/layout/ProtectedRoute';

function PageFallback() {
  return <LoadingState className="min-h-[50vh] py-20" />;
}

/**
 * Keeps at most `limit` transient toasts on screen so bursts of notifications
 * (e.g. rapidly adding artists) don't stack into a wall of cards. Persistent
 * toasts (duration: Infinity, used by confirm dialogs) are never dismissed.
 */
function ToastLimiter({ limit = 3, endPause }) {
  const { toasts, pausedAt } = useToasterStore();
  useEffect(() => {
    const visibleTransient = toasts.filter((t) => t.visible && t.duration !== Infinity);
    const overflow = visibleTransient.filter((_, i) => i >= limit);
    overflow.forEach((t) => toast.dismiss(t.id));

    // Clicking or dismissing a hovered toast removes its pointer-events before
    // onMouseLeave can fire on <Toaster>, leaving react-hot-toast paused forever.
    if (pausedAt && (visibleTransient.length === 0 || overflow.length > 0)) {
      endPause();
    }
  }, [toasts, pausedAt, limit, endPause]);
  return null;
}

function LazyPage({ children }) {
  return <Suspense fallback={<PageFallback />}>{children}</Suspense>;
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.querySelector('main')?.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function AppToaster() {
  const { currentTrack } = useAudioPlayer();
  const { handlers } = useToaster();

  return (
    <>
    <ToastLimiter limit={3} endPause={handlers.endPause} />
    <Toaster
      position="bottom-right"
      gutter={10}
      containerStyle={{
        bottom: currentTrack ? 90 : 20,
        right: 20,
        transition: 'bottom 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
        zIndex: 9999,
      }}
      toastOptions={{
        duration: 3000,
        style: {
          background: 'transparent',
          boxShadow: 'none',
          padding: '0',
          maxWidth: '100%',
        },
        success: {
          duration: 2500,
          style: {
            background: 'rgba(15, 23, 42, 0.95)',
            color: '#e2e8f0',
            border: '1px solid rgba(16, 185, 129, 0.35)',
            borderRadius: '0.75rem',
            padding: '10px 14px',
            fontSize: '0.8125rem',
            maxWidth: '380px',
            boxShadow: '0 10px 30px -10px rgba(0, 0, 0, 0.6)',
          },
          iconTheme: { primary: '#10b981', secondary: '#0f172a' },
        },
        error: {
          duration: 4500,
          style: {
            background: 'rgba(15, 23, 42, 0.95)',
            color: '#e2e8f0',
            border: '1px solid rgba(239, 68, 68, 0.35)',
            borderRadius: '0.75rem',
            padding: '10px 14px',
            fontSize: '0.8125rem',
            maxWidth: '380px',
            boxShadow: '0 10px 30px -10px rgba(0, 0, 0, 0.6)',
          },
          iconTheme: { primary: '#ef4444', secondary: '#0f172a' },
        },
        loading: {
          style: {
            background: 'rgba(15, 23, 42, 0.95)',
            color: '#e2e8f0',
            border: '1px solid rgba(6, 182, 212, 0.35)',
            borderRadius: '0.75rem',
            padding: '10px 14px',
            fontSize: '0.8125rem',
            maxWidth: '380px',
          },
          iconTheme: { primary: '#06b6d4', secondary: '#0f172a' },
        },
      }}
    >
      {(t) => (
        <div
          onClick={() => {
            toast.dismiss(t.id);
            handlers.endPause();
          }}
          className="cursor-pointer transition-transform active:scale-95 select-none"
          title="Click to dismiss"
        >
          <ToastBar toast={t} />
        </div>
      )}
    </Toaster>
    </>
  );
}

function getDefaultLandingPage() {
  const saved = localStorage.getItem('atlas_landing_page');
  const valid = ['/tracker', '/movies', '/shows', '/music', '/books', '/discover', '/downloads'];
  return saved && valid.includes(saved) ? saved : '/tracker';
}

function App() {
  const [hasServer, setHasServer] = useState(() => !isNativeApp() || Boolean(getServerUrl()));

  return (
    <ErrorBoundary>
        <ThemeProvider>
          <AudioPlayerProvider>
          <AppToaster />
          {!hasServer ? (
            <Suspense fallback={<PageFallback />}>
              <ServerConnect onConnected={() => setHasServer(true)} />
            </Suspense>
          ) : (
          <BrowserRouter>
            <ScrollToTop />
            <Routes>
              <Route path="/login" element={<LazyPage><Login /></LazyPage>} />
              <Route path="/setup" element={<LazyPage><Setup /></LazyPage>} />
              <Route element={<ProtectedRoute />}>
                <Route path="/" element={<Layout />}>
                  <Route index element={<Navigate to={getDefaultLandingPage()} replace />} />
                  <Route path="movies" element={<LazyPage><Dashboard key="movies-view" /></LazyPage>} />
                  <Route path="shows" element={<LazyPage><Dashboard key="shows-view" /></LazyPage>} />
                  <Route path="movies/:id" element={<LazyPage><MovieDetails /></LazyPage>} />
                  <Route path="shows/:id" element={<LazyPage><ShowDetails /></LazyPage>} />
                  <Route path="music" element={<LazyPage><Music /></LazyPage>} />
                  <Route path="music/artists/:id" element={<LazyPage><ArtistDetails /></LazyPage>} />
                  <Route path="music/albums/:id" element={<LazyPage><AlbumDetails /></LazyPage>} />
                  <Route path="books" element={<LazyPage><Books /></LazyPage>} />
                  <Route path="books/authors/:id" element={<LazyPage><BookAuthorDetails /></LazyPage>} />
                  <Route path="books/:id" element={<LazyPage><BookDetails /></LazyPage>} />
                  <Route path="downloads" element={<LazyPage><Downloads /></LazyPage>} />
                  <Route path="discover" element={<LazyPage><Discover /></LazyPage>} />
                  <Route element={<ProtectedRoute adminOnly />}>
                    <Route path="tasks" element={<LazyPage><SystemTasks /></LazyPage>} />
                    <Route path="settings" element={<LazyPage><Settings /></LazyPage>} />
                    <Route path="stats/cleanup" element={<LazyPage><CleanupCandidates /></LazyPage>} />
                  </Route>
                  <Route path="status" element={<LazyPage><Status /></LazyPage>} />
                  <Route path="calendar" element={<LazyPage><Calendar /></LazyPage>} />
                  <Route path="stats" element={<LazyPage><Statistics /></LazyPage>} />
                  <Route path="stats/health" element={<LazyPage><MediaHealth /></LazyPage>} />
                  <Route path="requests" element={<LazyPage><Requests /></LazyPage>} />
                  <Route path="watcher" element={<LazyPage><Watcher /></LazyPage>} />
                  <Route path="tracker" element={<LazyPage><Tracker /></LazyPage>} />
                  <Route path="person/:id" element={<LazyPage><PersonDetails /></LazyPage>} />
                  <Route path="*" element={<Navigate to={getDefaultLandingPage()} replace />} />
                </Route>
                <Route path="/portal" element={<LazyPage><UserPortal /></LazyPage>} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </BrowserRouter>
          )}
          </AudioPlayerProvider>
        </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
