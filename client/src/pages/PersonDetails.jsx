import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Film, Tv, Star, User, Loader2, CheckCircle2, ExternalLink, Plus, Info } from 'lucide-react';
import api from '../lib/api';
import { setCachedMovies, setCachedShows } from '../lib/libraryCache';
import { invalidateLibraryIndex } from '../lib/libraryIndex';
import MediaDetailsModal from '../components/MediaDetailsModal';
import { customAlert } from '../utils/alerts';

const IMG_BASE = 'https://image.tmdb.org/t/p/';

export default function PersonDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [person, setPerson]   = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab]         = useState('acting'); // 'acting' | 'directing'
  const [expanded, setExpanded] = useState(false);
  const [selectedMediaId, setSelectedMediaId] = useState(null);
  const [selectedMediaType, setSelectedMediaType] = useState(null);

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

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="w-10 h-10 text-cyan-400 animate-spin" />
      </div>
    );
  }

  if (!person) {
    return (
      <div className="text-center py-24 text-slate-500">
        <User className="w-12 h-12 mx-auto mb-4 opacity-30" />
        <p>Person not found or TMDB key not configured.</p>
        <button onClick={() => navigate(-1)} className="mt-4 text-cyan-400 hover:underline text-sm">← Go back</button>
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
  const bioPreview = bioLines.slice(0, 2).join('\n\n');
  const hasBioMore = bioLines.length > 2;

  return (
    <div className="max-w-6xl mx-auto space-y-8">
      {/* Back button */}
      <button
        onClick={() => navigate(-1)}
        className="flex items-center gap-2 text-slate-400 hover:text-white transition-colors text-sm"
      >
        <ArrowLeft className="w-4 h-4" /> Back
      </button>

      {/* Hero */}
      <div className="flex flex-col sm:flex-row gap-6 items-start">
        <div className="relative w-36 h-52 rounded-2xl bg-slate-800 flex items-center justify-center shrink-0 overflow-hidden shadow-2xl ring-1 ring-white/10">
          <User className="w-12 h-12 text-slate-600" />
          {person.profile_path && (
            <img
              src={`${IMG_BASE}w342${person.profile_path}`}
              alt={person.name}
              onError={(e) => { e.currentTarget.style.display = 'none'; }}
              className="absolute inset-0 w-full h-full object-cover"
            />
          )}
        </div>

        <div className="space-y-3 flex-1">
          <h1 className="text-3xl font-black text-white">{person.name}</h1>

          <div className="flex flex-wrap gap-2 text-sm">
            {person.known_for_department && (
              <span className="bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 px-3 py-0.5 rounded-full font-medium">
                {person.known_for_department}
              </span>
            )}
            {person.birthday && (
              <span className="text-slate-400">Born {new Date(person.birthday).getFullYear()}</span>
            )}
            {person.place_of_birth && (
              <span className="text-slate-500">· {person.place_of_birth}</span>
            )}
          </div>

          {bio && (
            <div className="text-slate-400 text-sm leading-relaxed max-w-2xl">
              {expanded ? bio : bioPreview}
              {hasBioMore && (
                <button
                  onClick={() => setExpanded(e => !e)}
                  className="ml-2 text-cyan-400 hover:text-cyan-300 transition-colors"
                >
                  {expanded ? 'Show less' : 'Read more'}
                </button>
              )}
            </div>
          )}

          <a
            href={`https://www.themoviedb.org/person/${id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-300 transition-colors"
          >
            <ExternalLink className="w-3 h-3" /> View on TMDB
          </a>
        </div>
      </div>

      {/* Tab bar */}
      <div className="flex gap-2">
        {[
          { key: 'acting',    label: `Acting (${castCredits.length})`,     icon: Film },
          { key: 'directing', label: `Directing (${directorCredits.length})`, icon: Star },
        ].map(({ key, label, icon: Icon }) => (
          directorCredits.length > 0 || key === 'acting' ? (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold transition-all ${
                tab === key
                  ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/20'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent hover:border-white/10'
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          ) : null
        ))}
      </div>

      {/* Credits grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
        {displayed.map((credit) => {
          const isMovie = credit.media_type === 'movie';
          const title = isMovie ? credit.title : credit.name;
          const year = (isMovie ? credit.release_date : credit.first_air_date || '').slice(0, 4);

          return (
            <div
              key={`${credit.id}-${credit.credit_id}`}
              className="group block rounded-xl overflow-hidden bg-slate-900/60 border border-white/5 hover:border-white/15 transition-all hover:-translate-y-0.5 hover:shadow-xl relative"
            >
              <div className="relative aspect-[2/3] bg-slate-800">
                <div className="absolute inset-0 flex items-center justify-center text-slate-600">
                  {isMovie ? <Film className="w-8 h-8 text-slate-600" /> : <Tv className="w-8 h-8 text-slate-600" />}
                </div>
                {credit.poster_path && (
                  <img
                    src={`${IMG_BASE}w342${credit.poster_path}`}
                    alt={title}
                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                    className="relative z-10 w-full h-full object-cover"
                    loading="lazy"
                  />
                )}

                {/* In library badge */}
                {credit.inLibrary && (
                  <div className="absolute top-2 left-2 z-20 bg-slate-900/80 rounded-full shadow-lg flex items-center justify-center" title="In Library">
                    <CheckCircle2 className="w-6 h-6 text-emerald-400 fill-emerald-400/20" />
                  </div>
                )}

                {/* Hover Overlay */}
                <div className="absolute inset-0 bg-slate-950/80 opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex flex-col items-center justify-center gap-3 p-4 z-10">
                  {!credit.inLibrary ? (
                    <button 
                      onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleAddMedia(credit.id, isMovie ? 'movie' : 'tv'); }}
                      className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 w-full py-2 rounded-lg font-bold flex items-center justify-center gap-2 shadow-lg"
                    >
                      <Plus className="w-4 h-4" /> Add {isMovie ? 'Movie' : 'Show'}
                    </button>
                  ) : (
                    <button
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (credit.libraryId) {
                          navigate(isMovie ? `/movies/${credit.libraryId}` : `/shows/${credit.libraryId}`);
                        }
                      }}
                      className="bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-400 border border-emerald-500/30 w-full py-2 rounded-lg font-bold flex items-center justify-center gap-2 shadow-lg transition-colors"
                    >
                      <CheckCircle2 className="w-4 h-4" /> In Library
                    </button>
                  )}
                  <button 
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); setSelectedMediaId(credit.id); setSelectedMediaType(isMovie ? 'movie' : 'tv'); }}
                    className="bg-white/10 hover:bg-white/20 text-white w-full py-2 rounded-lg font-bold flex items-center justify-center gap-2 transition-colors shadow-lg border border-white/10"
                  >
                    <Info className="w-4 h-4" /> Details
                  </button>
                </div>

                {/* Type indicator */}
                <div className="absolute bottom-1.5 left-1.5 z-20">
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${isMovie ? 'bg-blue-500/80 text-white' : 'bg-purple-500/80 text-white'}`}>
                    {isMovie ? 'Movie' : 'Show'}
                  </span>
                </div>
              </div>

              <div className="p-2.5 relative z-20 bg-slate-900/90 border-t border-white/5">
                <p className="text-xs font-semibold text-slate-200 truncate leading-tight">{title}</p>
                <div className="flex items-center justify-between mt-1">
                  <span className="text-[11px] text-slate-500 font-medium">{year || '—'}</span>
                  <div className={`flex items-center gap-1 ${credit.vote_average > 0 ? 'bg-slate-950/50 shadow-inner' : 'bg-slate-950/30'} px-1.5 py-0.5 rounded-md border border-white/5`}>
                    <Star className={`w-2.5 h-2.5 ${credit.vote_average > 0 ? 'text-yellow-400 fill-yellow-400 drop-shadow-sm' : 'text-slate-500'}`} />
                    <span className={`text-[10px] ${credit.vote_average > 0 ? 'font-bold text-slate-200' : 'font-medium text-slate-400'}`}>
                      {credit.vote_average > 0 ? credit.vote_average.toFixed(1) : 'N/A'}
                    </span>
                  </div>
                </div>
                {credit.character && (
                  <p className="text-[11px] text-slate-600 truncate mt-0.5">as {credit.character}</p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {displayed.length === 0 && (
        <div className="text-center py-12 text-slate-500">No credits available.</div>
      )}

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
