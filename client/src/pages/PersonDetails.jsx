import { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowLeft, Film, Tv, Star, User, CheckCircle2, ExternalLink, Plus,
  Clapperboard, Cake, MapPin, Sparkles,
} from 'lucide-react';
import api from '../lib/api';
import { setCachedMovies, setCachedShows } from '../lib/libraryCache';
import { invalidateLibraryIndex } from '../lib/libraryIndex';
import MediaDetailsModal from '../components/MediaDetailsModal';
import EmptyState from '../components/shared/EmptyState';
import { posterUrl } from '../lib/posterUrl';
import { getPosterCardScale, useGlobalPosterSize } from '../lib/posterSize';
import {
  getBadgePositionStyle,
  isBadgeEnabled,
  usePosterBadgeLayout,
} from '../lib/posterBadgeLayout';
import { customAlert } from '../utils/alerts';

const IMG_BASE = 'https://image.tmdb.org/t/p/';

const formatDate = (value) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 4);
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};

const calcAge = (birthday, deathday) => {
  if (!birthday) return null;
  const birth = new Date(birthday);
  const end = deathday ? new Date(deathday) : new Date();
  if (Number.isNaN(birth.getTime()) || Number.isNaN(end.getTime())) return null;
  let age = end.getFullYear() - birth.getFullYear();
  const monthDiff = end.getMonth() - birth.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && end.getDate() < birth.getDate())) age -= 1;
  return age > 0 ? age : null;
};

function StatTile({ label, value, accent = 'text-slate-100' }) {
  return (
    <div className="px-3 py-2 rounded-xl bg-slate-950/55 border border-white/10 text-center sm:text-left">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
      <div className={`mt-0.5 text-sm font-bold tabular-nums ${accent}`}>{value}</div>
    </div>
  );
}

export default function PersonDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [person, setPerson]   = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab]         = useState('acting'); // 'acting' | 'directing'
  const [expanded, setExpanded] = useState(false);
  const [selectedMediaId, setSelectedMediaId] = useState(null);
  const [selectedMediaType, setSelectedMediaType] = useState(null);
  const [posterSize] = useGlobalPosterSize();
  const cardScale = useMemo(() => getPosterCardScale(posterSize), [posterSize]);
  const [posterBadgeLayout] = usePosterBadgeLayout();

  const updateCredit = (tmdbId, updates) => {
    setPerson(prev => {
      if (!prev) return prev;
      const newCredits = { ...prev.combined_credits };
      ['cast', 'crew'].forEach(list => {
        if (newCredits[list]) {
          newCredits[list] = newCredits[list].map(c =>
            c.id === tmdbId ? { ...c, ...updates } : c
          );
        }
      });
      return { ...prev, combined_credits: newCredits };
    });
  };

  const handleAddMedia = async (tmdbId, type) => {
    try {
      const endpoint = type === 'movie' ? '/library/movies' : '/library/shows';
      const res = await api.post(endpoint, { tmdbId });
      if (res.data.status === 'success') {
        if (type === 'movie') setCachedMovies(null);
        else setCachedShows(null);
        invalidateLibraryIndex();
        customAlert(`${type === 'movie' ? 'Movie' : 'Show'} added to library successfully!`);
        // Update person state to mark this credit as inLibrary
        updateCredit(tmdbId, { inLibrary: true, libraryId: res.data.data?.id ?? null });
        if (res.data.data?.id) {
          navigate(type === 'movie' ? `/movies/${res.data.data.id}` : `/shows/${res.data.data.id}`);
        }
      }
    } catch (err) {
      customAlert(err.response?.data?.message || `Failed to add ${type} to library.`, 'error');
    }
  };

  useEffect(() => {
    let cancelled = false;
    setPerson(null);
    setLoading(true);
    setTab('acting');
    setExpanded(false);
    setSelectedMediaId(null);
    setSelectedMediaType(null);
    api.get(`/tmdb/person/${id}`)
      .then(res => { if (!cancelled && res.data.status === 'success') setPerson(res.data.data); })
      .catch(() => { /* show empty */ })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [id]);

  const goBack = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/discover'));

  if (loading) {
    return null;
  }

  if (!person) {
    return (
      <div className="max-w-6xl mx-auto w-full space-y-5">
        <button
          onClick={goBack}
          className="inline-flex items-center gap-2 px-3.5 py-1.5 bg-slate-900/80 hover:bg-slate-800 text-slate-200 rounded-lg border border-slate-800 hover:border-slate-700 transition-colors text-sm font-medium cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" /> Back
        </button>
        <div className="bg-slate-900/70 border border-slate-800/80 rounded-2xl">
          <EmptyState
            icon="search"
            title="Person not found"
            description="We couldn't load this person. It may not exist or the TMDB key isn't configured."
          />
        </div>
      </div>
    );
  }

  const credits = person.combined_credits || {};
  const castCredits = (credits.cast || [])
    .filter(c => c.media_type === 'movie' || c.media_type === 'tv')
    .sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0));

  const directorCredits = (credits.crew || [])
    .filter(c => c.job === 'Director')
    .sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0));

  const displayed = tab === 'acting' ? castCredits : directorCredits;
  const bio = person.biography || '';
  const bioLines = bio.split('\n\n').filter(Boolean);
  const hasBioMore = bioLines.length > 2;

  const age = calcAge(person.birthday, person.deathday);
  const aliases = (person.also_known_as || []).filter((name) => name && name !== person.name).slice(0, 3);
  const inLibraryCount = [...castCredits, ...directorCredits]
    .filter((credit, index, list) => list.findIndex((item) => item.id === credit.id && item.media_type === credit.media_type) === index)
    .filter((credit) => credit.inLibrary).length;
  const tabs = [
    { key: 'acting',    label: 'Acting',    count: castCredits.length,     icon: Film },
    { key: 'directing', label: 'Directing', count: directorCredits.length, icon: Clapperboard },
  ].filter(({ key }) => key === 'acting' || directorCredits.length > 0);

  return (
    <div className="relative min-h-screen pb-24 sm:pb-6">
      {person.profile_path && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 1.2 }}
          className="fixed inset-0 z-0 pointer-events-none"
        >
          <img
            src={`${IMG_BASE}w780${person.profile_path}`}
            alt=""
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
            className="w-full h-full object-cover blur-2xl scale-110"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-slate-950/80 via-slate-950/82 to-slate-950" />
        </motion.div>
      )}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 max-w-6xl mx-auto w-full space-y-5"
      >
        {/* ── Top Navigation ── */}
        <button
          onClick={goBack}
          className="inline-flex items-center gap-2 px-3.5 py-1.5 bg-slate-900/80 hover:bg-slate-800 text-slate-200 rounded-lg border border-slate-800 hover:border-slate-700 transition-colors text-sm font-medium shrink-0 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" /> Back
        </button>

        {/* ── Hero ── */}
        <div className="bg-slate-900/75 border border-white/10 rounded-2xl shadow-xl shadow-black/40 backdrop-blur-md overflow-hidden">
          <div className="p-4 sm:p-6 flex flex-col sm:flex-row gap-5 sm:gap-7">
            <div className="relative w-36 sm:w-48 aspect-[2/3] mx-auto sm:mx-0 shrink-0 rounded-2xl overflow-hidden bg-slate-800 ring-1 ring-white/10 shadow-2xl shadow-black/40 flex items-center justify-center">
              <User className="w-12 h-12 text-slate-600" />
              {person.profile_path && (
                <img
                  src={`${IMG_BASE}w500${person.profile_path}`}
                  alt={person.name}
                  onError={(e) => { e.currentTarget.style.display = 'none'; }}
                  className="absolute inset-0 w-full h-full object-cover"
                />
              )}
            </div>

            <div className="flex-1 min-w-0 flex flex-col gap-4 text-center sm:text-left">
              <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                <div className="flex-1 min-w-0 space-y-2">
                  <h1 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight leading-tight break-words !mb-0">
                    {person.name}
                  </h1>

                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-3 gap-y-1.5 text-xs sm:text-sm text-slate-400">
                    {person.known_for_department && (
                      <span className="inline-flex items-center gap-1.5 bg-cyan-500/10 text-cyan-300 border border-cyan-500/20 px-2.5 py-0.5 rounded-full font-semibold text-xs">
                        <Sparkles className="w-3 h-3" />
                        {person.known_for_department}
                      </span>
                    )}
                    {person.birthday && (
                      <span className="inline-flex items-center gap-1.5">
                        <Cake className="w-3.5 h-3.5 text-slate-500" />
                        Born {formatDate(person.birthday)}
                        {age && !person.deathday && <span className="text-slate-500">· {age} years old</span>}
                      </span>
                    )}
                    {person.deathday && (
                      <span className="inline-flex items-center gap-1.5 text-slate-500">
                        Died {formatDate(person.deathday)}
                        {age && <span>· {age} years</span>}
                      </span>
                    )}
                    {person.place_of_birth && (
                      <span className="inline-flex items-center gap-1.5 text-slate-500 min-w-0">
                        <MapPin className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{person.place_of_birth}</span>
                      </span>
                    )}
                  </div>
                  {aliases.length > 0 && (
                    <p className="text-xs text-slate-500 truncate" title={aliases.join(', ')}>
                      Also known as {aliases.join(' · ')}
                    </p>
                  )}
                </div>

                <a
                  href={`https://www.themoviedb.org/person/${id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 self-center sm:self-start shrink-0 px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 text-xs font-semibold text-slate-300 hover:text-cyan-300 hover:border-cyan-500/30 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> TMDB
                </a>
              </div>

              <div className="grid grid-cols-3 gap-2.5 w-full">
                <StatTile label="Acting" value={castCredits.length} accent="text-cyan-400" />
                <StatTile label="Directing" value={directorCredits.length} accent="text-purple-400" />
                <StatTile label="In library" value={inLibraryCount} accent="text-emerald-400" />
              </div>

              {bio && (
                <div>
                  <p className={`text-slate-300 text-sm leading-relaxed whitespace-pre-line ${expanded ? '' : 'line-clamp-3'}`}>
                    {bio}
                  </p>
                  {(hasBioMore || bio.length > 220) && (
                    <button
                      onClick={() => setExpanded(e => !e)}
                      className="text-xs font-semibold text-cyan-400 hover:text-cyan-300 mt-1.5 inline-flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      {expanded ? 'Show less' : 'Show more'}
                    </button>
                  )}
                </div>
              )}

            </div>
          </div>
        </div>

        {/* ── Tabs ── */}
        <div className="inline-flex items-center gap-1 p-1 bg-slate-900/60 border border-slate-800 rounded-xl">
          {tabs.map(({ key, label, count, icon: Icon }) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                tab === key
                  ? 'bg-cyan-500/15 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
              <span className={`text-[11px] font-bold tabular-nums px-1.5 py-0.5 rounded-md ${
                tab === key ? 'bg-cyan-500/20 text-cyan-200' : 'bg-slate-800 text-slate-400'
              }`}>
                {count}
              </span>
            </button>
          ))}
        </div>

        {/* ── Credits grid ── */}
        {displayed.length > 0 ? (
          <div
            className="dashboard-poster-grid gap-2 sm:gap-4 relative"
            style={{ '--poster-size': `${posterSize}px` }}
          >
            {displayed.map((credit) => {
              const isMovie = credit.media_type === 'movie';
              const displayType = isMovie ? 'movie' : 'tv';
              const title = isMovie ? credit.title : credit.name;
              const year = (isMovie ? credit.release_date : credit.first_air_date || '').slice(0, 4);
              const subtitle = tab === 'acting' ? (credit.character ? `as ${credit.character}` : '') : (credit.job || '');
              const rawRating = Number(credit.vote_average);
              const rating = rawRating > 0 ? rawRating.toFixed(1) : 'N/A';
              const isCompact = cardScale.isCompact;
              const poster = posterUrl(isMovie ? 'movies' : 'shows', credit.id, credit.poster_path);

              const openDetails = () => {
                setSelectedMediaId(credit.id);
                setSelectedMediaType(displayType);
              };
              const openLibrary = () => {
                if (credit.libraryId) {
                  navigate(isMovie ? `/movies/${credit.libraryId}` : `/shows/${credit.libraryId}`);
                }
              };
              const handleCardClick = () => {
                if (credit.inLibrary && credit.libraryId) openLibrary();
                else openDetails();
              };

              return (
                <div
                  key={`${credit.id}-${credit.credit_id}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`View details for ${title}`}
                  onClick={handleCardClick}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleCardClick();
                    }
                  }}
                  className="w-full h-full min-w-0 cursor-pointer glass-panel interactive-glow-card rounded-xl overflow-hidden group hover:z-10 transition-[transform,box-shadow,border-color] duration-300 relative flex flex-col focus:outline-none focus:ring-2 focus:ring-cyan-500/50 hover:shadow-[0_0_30px_-5px_rgba(6,182,212,0.25)] hover:border-cyan-500/40"
                >
                  <div className="w-full aspect-[2/3] relative bg-slate-800 flex-shrink-0 overflow-hidden">
                    {isBadgeEnabled(posterBadgeLayout, 'status') && credit.inLibrary && (
                      <div
                        style={{
                          ...getBadgePositionStyle(posterBadgeLayout, 'status'),
                          width: `${cardScale.badgeSize}px`,
                          height: `${cardScale.badgeSize}px`,
                        }}
                        className="absolute z-20 bg-slate-900/80 backdrop-blur border border-emerald-500/30 rounded-full shadow-lg flex items-center justify-center"
                        title="In Library"
                      >
                        <CheckCircle2
                          style={{
                            width: `${cardScale.badgeIconSize}px`,
                            height: `${cardScale.badgeIconSize}px`,
                          }}
                          className="text-emerald-400 fill-emerald-400/20"
                        />
                      </div>
                    )}

                    {isBadgeEnabled(posterBadgeLayout, 'rating') && (() => {
                      const hasRating = rating !== 'N/A' && rawRating > 0;
                      return (
                        <div
                          style={{
                            ...getBadgePositionStyle(posterBadgeLayout, 'rating'),
                            height: `${cardScale.badgeSize}px`,
                            paddingLeft: `${Math.max(5, Math.round(cardScale.badgeSize * 0.24))}px`,
                            paddingRight: `${Math.max(5, Math.round(cardScale.badgeSize * 0.24))}px`,
                            gap: `${Math.max(2, Math.round(cardScale.seasonIconSize * 0.25))}px`,
                          }}
                          className={`absolute z-20 flex items-center justify-center whitespace-nowrap rounded-lg border bg-slate-900/80 backdrop-blur shadow-lg pointer-events-none ${hasRating
                            ? 'border-amber-500/30 text-amber-300'
                            : 'border-white/15 text-slate-400'
                          }`}
                        >
                          <Star
                            style={{
                              width: `${cardScale.seasonIconSize}px`,
                              height: `${cardScale.seasonIconSize}px`,
                            }}
                            className={hasRating ? 'text-amber-400 fill-amber-400 shrink-0' : 'text-slate-400 shrink-0'}
                          />
                          <span
                            style={{
                              fontSize: `${Math.max(9, Math.round(cardScale.seasonFontSize * 0.92))}px`,
                            }}
                            className={`tabular-nums leading-none whitespace-nowrap ${hasRating ? 'font-bold' : 'font-semibold'}`}
                          >
                            {hasRating ? rating : 'N/A'}
                          </span>
                        </div>
                      );
                    })()}

                    <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500 text-center p-2 text-xs">
                      {isMovie ? <Film className="w-8 h-8 text-slate-600 mb-1" /> : <Tv className="w-8 h-8 text-slate-600 mb-1" />}
                      <span className="text-[11px] text-slate-400 font-medium line-clamp-1 px-1">{title}</span>
                    </div>

                    {poster && (
                      <img
                        src={poster}
                        alt={title}
                        width="500"
                        height="750"
                        loading="lazy"
                        decoding="async"
                        onError={(e) => {
                          const target = e.currentTarget;
                          if (!target.dataset.triedCdn && credit.poster_path) {
                            target.dataset.triedCdn = 'true';
                            target.src = credit.poster_path.startsWith('http')
                              ? credit.poster_path
                              : `https://image.tmdb.org/t/p/w500${credit.poster_path}`;
                            return;
                          }
                          if (!target.dataset.triedSmall && credit.poster_path) {
                            target.dataset.triedSmall = 'true';
                            target.src = credit.poster_path.startsWith('http')
                              ? credit.poster_path
                              : `https://image.tmdb.org/t/p/w342${credit.poster_path}`;
                            return;
                          }
                          target.style.display = 'none';
                        }}
                        className="absolute inset-0 w-full h-full object-cover z-10"
                      />
                    )}

                    <div className={`absolute inset-0 bg-slate-950/80 opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex flex-col items-center justify-center z-10 pointer-events-none ${isCompact ? 'p-2 gap-1.5' : 'p-4 gap-3'}`}>
                      {!credit.inLibrary ? (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAddMedia(credit.id, displayType);
                          }}
                          className={`bg-cyan-500 hover:bg-cyan-400 text-slate-950 w-full rounded-lg font-bold flex items-center justify-center shadow-lg pointer-events-auto cursor-pointer ${isCompact ? 'py-1 px-1 text-xs gap-1' : 'py-1.5 px-2 text-sm gap-1.5'}`}
                        >
                          <Plus className={`${isCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'} flex-shrink-0`} /> Add {isCompact ? '' : (isMovie ? 'Movie' : 'Show')}
                        </button>
                      ) : (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            openLibrary();
                          }}
                          className={`bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-400 border-emerald-500/30 transition-colors border w-full rounded-lg font-bold flex items-center justify-center shadow-lg cursor-pointer pointer-events-auto ${isCompact ? 'py-1 px-1 text-xs gap-1' : 'py-1.5 px-2 text-sm gap-1.5'}`}
                          title="In Library"
                        >
                          <CheckCircle2 className={`${isCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'} flex-shrink-0`} />
                          <span>In Library</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className={`${isCompact ? 'p-1.5 sm:p-2' : 'px-2.5 py-2 sm:px-3 sm:py-2.5'} w-full flex-1 flex flex-col justify-between relative z-20 bg-gradient-to-b from-slate-800/95 to-slate-900/95 border-t border-white/10 group-hover:border-cyan-500/30 transition-colors`}>
                    <h3
                      className={`font-semibold ${isCompact ? 'text-[11px] sm:text-xs leading-snug' : 'text-xs sm:text-sm'} text-slate-100 group-hover:text-cyan-400 transition-colors truncate tracking-wide`}
                      title={year ? `${title} (${year})` : title}
                    >
                      {title}
                    </h3>
                    <div className={`flex items-center justify-between gap-2 ${isCompact ? 'mt-0.5' : 'mt-1'}`}>
                      <span className={`${isCompact ? 'text-[10px]' : 'text-[11px] sm:text-xs'} text-slate-400 font-medium tabular-nums`}>
                        {year || ''}
                      </span>
                    </div>
                    {subtitle && (
                      <p className={`${isCompact ? 'text-[10px]' : 'text-[11px]'} text-slate-500 truncate mt-0.5`} title={subtitle}>{subtitle}</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="bg-slate-900/70 border border-slate-800/80 rounded-2xl">
            <EmptyState
              icon="search"
              title="No credits available"
              description={tab === 'acting' ? 'No acting credits are available for this person.' : 'No directing credits are available for this person.'}
            />
          </div>
        )}
      </motion.div>

      <MediaDetailsModal
        isOpen={!!selectedMediaId}
        onClose={() => setSelectedMediaId(null)}
        mediaId={selectedMediaId}
        mediaType={selectedMediaType}
        isInLibrary={selectedMediaId ? displayed.find(c => c.id === selectedMediaId)?.inLibrary : false}
        libraryId={
          selectedMediaId
            ? [...(credits.cast || []), ...(credits.crew || [])].find(c => c.id === selectedMediaId)?.libraryId ?? null
            : null
        }
        onAdded={(tmdbId) => updateCredit(tmdbId, { inLibrary: true })}
      />
    </div>
  );
}
