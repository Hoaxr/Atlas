import { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { trackStreamUrl, albumCoverUrl } from '../lib/posterUrl';
import api from '../lib/api';
import toast from 'react-hot-toast';

const AudioPlayerContext = createContext(null);
const AudioProgressContext = createContext({ progress: 0, duration: 0 });

export function AudioPlayerProvider({ children }) {
  const audioRef = useRef(null);

  // State
  const [currentTrack, setCurrentTrack] = useState(null);
  const [queue, setQueue] = useState([]);
  const [queueIndex, setQueueIndex] = useState(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(() => {
    const saved = localStorage.getItem('atlas_music_volume');
    return saved !== null ? parseFloat(saved) : 0.8;
  });
  const [isMuted, setIsMuted] = useState(false);
  const [repeatMode, setRepeatMode] = useState('none'); // 'none' | 'all' | 'one'
  const [isShuffle, setIsShuffle] = useState(false);
  const [queueVisible, setQueueVisible] = useState(false);

  // Keep latest volume, mute, and nextTrack in refs so freshly created Audio elements always use current values
  const volumeRef = useRef(volume);
  const isMutedRef = useRef(isMuted);
  const nextTrackRef = useRef(null);
  const cleanupAudioRef = useRef(null);
  const activeTrackRef = useRef({ id: null, streamUrl: null });
  const activeTrackObjRef = useRef(null);
  const lastAudioProgressSavedAtRef = useRef(0);
  const pendingStartPosRef = useRef(0);
  const blobCacheRef = useRef(new Map());

  const persistBookAudioProgress = useCallback((track, audioEl, force = false, markComplete = false) => {
    if (!track?.book_id || !track?.book_file_id || !audioEl) return;
    const now = Date.now();
    if (!force && now - lastAudioProgressSavedAtRef.current < 5000) return;

    const dur = (audioEl.duration && isFinite(audioEl.duration)) ? audioEl.duration : (track.duration || 0);
    const pos = markComplete && dur > 0 ? dur : (audioEl.currentTime || 0);
    if (!force && pos <= 0) return;

    lastAudioProgressSavedAtRef.current = now;
    const pct = dur > 0 ? Math.min(100, Math.round((pos / dur) * 1000) / 10) : 0;

    api.put(`/library/books/${track.book_id}/progress`, {
      file_id: track.book_file_id,
      media_kind: 'audiobook',
      position_seconds: pos,
      duration_seconds: dur,
      progress_percent: pct,
    }).then((res) => {
      if (res.data?.data) {
        window.dispatchEvent(new CustomEvent('atlas:book-progress-updated', {
          detail: { bookId: track.book_id, progress: res.data.data },
        }));
      }
    }).catch(() => {});
  }, []);

  const preloadTrackBlob = useCallback((trackId, streamUrl) => {
    if (!trackId || !streamUrl) return Promise.resolve(null);
    const cache = blobCacheRef.current;
    const existing = cache.get(trackId);
    if (existing?.url) return Promise.resolve(existing.url);
    if (existing?.promise) return existing.promise;

    const promise = fetch(streamUrl)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.blob();
      })
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        if (cache.size >= 3) {
          const oldestKey = cache.keys().next().value;
          const oldest = cache.get(oldestKey);
          if (oldest?.url) URL.revokeObjectURL(oldest.url);
          cache.delete(oldestKey);
        }
        cache.set(trackId, { url, promise: null });
        return url;
      })
      .catch(() => {
        cache.delete(trackId);
        return null;
      });

    cache.set(trackId, { url: null, promise });
    return promise;
  }, []);

  useEffect(() => {
    volumeRef.current = volume;
    isMutedRef.current = isMuted;
    if (audioRef.current) {
      audioRef.current.volume = isMuted ? 0 : volume;
    }
  }, [volume, isMuted]);

  const disposeCurrentAudio = useCallback(() => {
    if (cleanupAudioRef.current) {
      cleanupAudioRef.current();
      cleanupAudioRef.current = null;
    }
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      } catch { /* ignore */ }
      audioRef.current = null;
    }
  }, []);

  const createFreshAudio = useCallback(() => {
    disposeCurrentAudio();
    const audio = new Audio();
    audio.preload = 'auto';
    audio.volume = isMutedRef.current ? 0 : volumeRef.current;

    const handleTimeUpdate = () => {
      const cur = audio.currentTime || 0;
      if (pendingStartPosRef.current > 2 && cur < 2) return;
      if (pendingStartPosRef.current > 0 && Math.abs(cur - pendingStartPosRef.current) <= 5) {
        pendingStartPosRef.current = 0;
      }
      setProgress(cur);
      persistBookAudioProgress(activeTrackObjRef.current, audio, false);
    };
    const handleLoadedMetadata = () => {
      if (audio.duration && !isNaN(audio.duration) && isFinite(audio.duration)) {
        setDuration(audio.duration);
      }
    };
    const handleDurationChange = () => {
      if (audio.duration && !isNaN(audio.duration) && isFinite(audio.duration)) {
        setDuration(audio.duration);
      }
    };
    const handlePlay = () => setIsPlaying(true);
    const handlePause = () => {
      setIsPlaying(false);
      persistBookAudioProgress(activeTrackObjRef.current, audio, true);
    };
    const handleEnded = () => {
      persistBookAudioProgress(activeTrackObjRef.current, audio, true, true);
      nextTrackRef.current?.();
    };

    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('loadedmetadata', handleLoadedMetadata);
    audio.addEventListener('durationchange', handleDurationChange);
    audio.addEventListener('play', handlePlay);
    audio.addEventListener('pause', handlePause);
    audio.addEventListener('ended', handleEnded);

    cleanupAudioRef.current = () => {
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
      audio.removeEventListener('durationchange', handleDurationChange);
      audio.removeEventListener('play', handlePlay);
      audio.removeEventListener('pause', handlePause);
      audio.removeEventListener('ended', handleEnded);
    };

    audioRef.current = audio;
    return audio;
  }, [disposeCurrentAudio, persistBookAudioProgress]);

  useEffect(() => {
    const cache = blobCacheRef.current;
    return () => {
      disposeCurrentAudio();
      for (const entry of cache.values()) {
        if (entry?.url) URL.revokeObjectURL(entry.url);
      }
      cache.clear();
    };
  }, [disposeCurrentAudio]);

  // Next / Previous helpers
  const playTrackAtIndex = useCallback((index, trackList = queue) => {
    if (!trackList || trackList.length === 0 || index < 0 || index >= trackList.length) return;

    const track = trackList[index];
    const streamUrl = track.streamUrl || trackStreamUrl(track.id);
    if (!streamUrl) {
      toast.error('Unable to stream track');
      return;
    }

    if (activeTrackObjRef.current && audioRef.current) {
      persistBookAudioProgress(activeTrackObjRef.current, audioRef.current, true);
    }

    setQueue(trackList);
    setQueueIndex(index);
    setCurrentTrack(track);
    const initialPos = Number(track.startPosition) || 0;
    pendingStartPosRef.current = initialPos > 0 ? initialPos : 0;
    setProgress(initialPos);
    setDuration(track.duration || 0);
    activeTrackRef.current = { id: track.id, streamUrl };
    activeTrackObjRef.current = track;

    const cachedBlobUrl = blobCacheRef.current.get(track.id)?.url;
    if (!cachedBlobUrl && !track.book_id) {
      preloadTrackBlob(track.id, streamUrl);
    }

    // Create a fresh Audio element per track so browser seekable/demuxer state never carries over
    const audio = createFreshAudio();
    const baseSrc = cachedBlobUrl || streamUrl;
    audio.src = initialPos > 1 ? `${baseSrc}#t=${Math.floor(initialPos)}` : baseSrc;
    if (initialPos > 0) {
      const applyStartPos = () => {
        const dur = (audio.duration && isFinite(audio.duration)) ? audio.duration : initialPos;
        const target = Math.max(0, Math.min(initialPos, dur));
        if (Math.abs(audio.currentTime - target) > 2) {
          audio.currentTime = target;
        }
        setProgress(target);
        pendingStartPosRef.current = 0;
        if (audio.paused) {
          audio.play().catch(() => {});
        }
      };
      audio.addEventListener('loadedmetadata', applyStartPos, { once: true });
    }
    audio.play().catch((err) => {
      console.warn('[AudioPlayer] Autoplay prevented or stream error:', err);
    });

    // MediaSession lockscreen / notification controls
    if ('mediaSession' in navigator) {
      try {
        const cover = track.coverUrl || albumCoverUrl(track.album_id || track.album_mbid);
        navigator.mediaSession.metadata = new window.MediaMetadata({
          title: track.title || 'Unknown Title',
          artist: track.artist_name || 'Unknown Artist',
          album: track.album_title || 'Unknown Album',
          artwork: cover ? [{ src: cover, sizes: '512x512', type: 'image/jpeg' }] : []
        });
      } catch { /* ignore */ }
    }
  }, [queue, createFreshAudio, preloadTrackBlob, persistBookAudioProgress]);

  const nextTrack = useCallback(() => {
    if (queue.length === 0) return;

    if (repeatMode === 'one') {
      if (audioRef.current) {
        audioRef.current.currentTime = 0;
        audioRef.current.play().catch(() => {});
      }
      return;
    }

    if (isShuffle && queue.length > 1) {
      let rand = Math.floor(Math.random() * queue.length);
      while (rand === queueIndex && queue.length > 1) {
        rand = Math.floor(Math.random() * queue.length);
      }
      playTrackAtIndex(rand, queue);
      return;
    }

    const nextIdx = queueIndex + 1;
    if (nextIdx < queue.length) {
      playTrackAtIndex(nextIdx, queue);
    } else if (repeatMode === 'all') {
      playTrackAtIndex(0, queue);
    } else {
      setIsPlaying(false);
    }
  }, [queue, queueIndex, repeatMode, isShuffle, playTrackAtIndex]);

  const prevTrack = useCallback(() => {
    if (queue.length === 0) return;

    if (audioRef.current && audioRef.current.currentTime > 3) {
      audioRef.current.currentTime = 0;
      return;
    }

    const prevIdx = queueIndex - 1;
    if (prevIdx >= 0) {
      playTrackAtIndex(prevIdx, queue);
    } else if (repeatMode === 'all') {
      playTrackAtIndex(queue.length - 1, queue);
    } else if (audioRef.current) {
      audioRef.current.currentTime = 0;
    }
  }, [queue, queueIndex, repeatMode, playTrackAtIndex]);

  // Keep nextTrackRef up to date for fresh Audio elements' ended handler
  useEffect(() => {
    nextTrackRef.current = nextTrack;
  }, [nextTrack]);

  // Setup MediaSession action handlers
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;

    navigator.mediaSession.setActionHandler('play', () => {
      audioRef.current?.play().catch(() => {});
    });
    navigator.mediaSession.setActionHandler('pause', () => {
      audioRef.current?.pause();
    });
    navigator.mediaSession.setActionHandler('previoustrack', () => {
      prevTrack();
    });
    navigator.mediaSession.setActionHandler('nexttrack', () => {
      nextTrack();
    });
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (details.seekTime !== undefined && audioRef.current) {
        audioRef.current.currentTime = details.seekTime;
      }
    });

    return () => {
      try {
        navigator.mediaSession.setActionHandler('play', null);
        navigator.mediaSession.setActionHandler('pause', null);
        navigator.mediaSession.setActionHandler('previoustrack', null);
        navigator.mediaSession.setActionHandler('nexttrack', null);
        navigator.mediaSession.setActionHandler('seekto', null);
      } catch { /* ignore */ }
    };
  }, [prevTrack, nextTrack]);

  // Public Methods
  const playTrack = useCallback((track, trackList = null) => {
    if (!track) return;
    const list = trackList && trackList.length > 0 ? trackList : [track];
    const idx = list.findIndex((t) => t.id === track.id);
    playTrackAtIndex(idx >= 0 ? idx : 0, list);
  }, [playTrackAtIndex]);

  const playAlbum = useCallback(async (album, explicitTracks = null) => {
    try {
      let tracks = explicitTracks;
      if (!tracks || tracks.length === 0) {
        const res = await api.get(`/library/music/albums/${album.id}/tracks`);
        if (res.data.status === 'success') {
          tracks = res.data.data;
        }
      }

      const playable = (tracks || []).filter((t) => t.status === 'downloaded' || t.file_path);
      if (playable.length === 0) {
        toast.error('No downloaded tracks found for this album');
        return;
      }

      const enriched = playable.map((t) => ({
        ...t,
        artist_name: t.artist_name || album.artist_name,
        album_title: t.album_title || album.title,
        album_mbid: t.album_mbid || album.mbid,
      }));

      playTrackAtIndex(0, enriched);
      toast.success(`Playing ${album.title}`);
    } catch (err) {
      console.error('[AudioPlayer] Failed to play album:', err);
      toast.error('Failed to load album tracks');
    }
  }, [playTrackAtIndex]);

  const playArtist = useCallback(async (artist) => {
    try {
      const res = await api.get(`/library/music/artists/${artist.id}/tracks`);
      if (res.data.status === 'success' && res.data.data?.length > 0) {
        const enriched = res.data.data.map((t) => ({
          ...t,
          artist_name: t.artist_name || artist.name
        }));
        playTrackAtIndex(0, enriched);
        toast.success(`Playing ${artist.name}`);
      } else {
        toast.error('No downloaded tracks found for this artist');
      }
    } catch (err) {
      console.error('[AudioPlayer] Failed to play artist:', err);
      toast.error('Failed to load artist tracks');
    }
  }, [playTrackAtIndex]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, []);

  const seekTo = useCallback((seconds) => {
    const audio = audioRef.current;
    if (!audio || isNaN(seconds) || !isFinite(seconds)) return;
    const maxDuration = (audio.duration && isFinite(audio.duration)) ? audio.duration : seconds;
    const clamped = Math.max(0, Math.min(seconds, maxDuration));
    const wasPlaying = !audio.paused;
    const { id: trackId, streamUrl } = activeTrackRef.current;

    audio.currentTime = clamped;
    setProgress(clamped);

    // Fallback: if the stream format/proxy snapped currentTime back to ~0, switch to buffered Blob URL and seek
    if (clamped > 3 && trackId && streamUrl && !audio.src.startsWith('blob:')) {
      setTimeout(async () => {
        if (activeTrackRef.current.id !== trackId || audioRef.current !== audio) return;
        if (audio.currentTime < 1) {
          const blobUrl = await preloadTrackBlob(trackId, streamUrl);
          if (!blobUrl || activeTrackRef.current.id !== trackId) return;
          const fresh = createFreshAudio();
          fresh.src = blobUrl;
          fresh.addEventListener('loadedmetadata', () => {
            if (activeTrackRef.current.id !== trackId || audioRef.current !== fresh) return;
            const dur = (fresh.duration && isFinite(fresh.duration)) ? fresh.duration : clamped;
            const target = Math.max(0, Math.min(clamped, dur));
            fresh.currentTime = target;
            setProgress(target);
            if (wasPlaying) fresh.play().catch(() => {});
          }, { once: true });
        }
      }, 150);
    }
  }, [createFreshAudio, preloadTrackBlob]);

  const setVolume = useCallback((v) => {
    const clamped = Math.max(0, Math.min(1, v));
    setVolumeState(clamped);
    setIsMuted(false);
    localStorage.setItem('atlas_music_volume', String(clamped));
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => !prev);
  }, []);

  const toggleRepeat = useCallback(() => {
    setRepeatMode((prev) => {
      if (prev === 'none') return 'all';
      if (prev === 'all') return 'one';
      return 'none';
    });
  }, []);

  const toggleShuffle = useCallback(() => {
    setIsShuffle((prev) => !prev);
  }, []);

  const clearQueue = useCallback(() => {
    if (activeTrackObjRef.current && audioRef.current) {
      persistBookAudioProgress(activeTrackObjRef.current, audioRef.current, true);
    }
    activeTrackObjRef.current = null;
    disposeCurrentAudio();
    setCurrentTrack(null);
    setQueue([]);
    setQueueIndex(-1);
    setIsPlaying(false);
    setProgress(0);
    setDuration(0);
  }, [disposeCurrentAudio, persistBookAudioProgress]);

  const removeFromQueue = useCallback((idx) => {
    if (idx === queueIndex) {
      const nextQueue = queue.filter((_, i) => i !== idx);
      if (nextQueue.length === 0) {
        clearQueue();
      } else {
        const nextIdx = Math.min(idx, nextQueue.length - 1);
        playTrackAtIndex(nextIdx, nextQueue);
      }
    } else {
      if (idx < queueIndex) {
        setQueueIndex((prevIdx) => prevIdx - 1);
      }
      setQueue((prev) => prev.filter((_, i) => i !== idx));
    }
  }, [queue, queueIndex, clearQueue, playTrackAtIndex]);

  const playerValue = useMemo(() => ({
    currentTrack,
    queue,
    queueIndex,
    isPlaying,
    volume,
    isMuted,
    repeatMode,
    isShuffle,
    queueVisible,
    setQueueVisible,
    playTrack,
    playAlbum,
    playArtist,
    playTrackAtIndex,
    togglePlay,
    nextTrack,
    prevTrack,
    seekTo,
    setVolume,
    toggleMute,
    toggleRepeat,
    toggleShuffle,
    clearQueue,
    removeFromQueue
  }), [
    currentTrack,
    queue,
    queueIndex,
    isPlaying,
    volume,
    isMuted,
    repeatMode,
    isShuffle,
    queueVisible,
    setQueueVisible,
    playTrack,
    playAlbum,
    playArtist,
    playTrackAtIndex,
    togglePlay,
    nextTrack,
    prevTrack,
    seekTo,
    setVolume,
    toggleMute,
    toggleRepeat,
    toggleShuffle,
    clearQueue,
    removeFromQueue
  ]);

  const progressValue = useMemo(() => ({
    progress,
    duration
  }), [progress, duration]);

  return (
    <AudioPlayerContext.Provider value={playerValue}>
      <AudioProgressContext.Provider value={progressValue}>
        {children}
      </AudioProgressContext.Provider>
    </AudioPlayerContext.Provider>
  );
}

export function useAudioPlayer() {
  const context = useContext(AudioPlayerContext);
  if (!context) {
    throw new Error('useAudioPlayer must be used within an AudioPlayerProvider');
  }
  return context;
}

export function useAudioProgress() {
  return useContext(AudioProgressContext);
}

