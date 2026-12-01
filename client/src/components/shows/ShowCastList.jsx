import { Link } from 'react-router-dom';
import { tmdbImgUrl } from '../../lib/posterUrl';

export default function ShowCastList({ credits, aggregateCredits }) {
  const rawCast = aggregateCredits?.cast?.length ? aggregateCredits.cast : (credits?.cast || []);
  const castList = rawCast.slice(0, 5);
  if (castList.length === 0) return null;

  return (
    <div className="pt-2">
      <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500 block mb-2.5">Cast</span>
      <div className="flex gap-6 overflow-x-auto p-1 -m-1 pb-2">
        {castList.map((person) => {
          const character = person.character || person.roles?.map(r => r.character).filter(Boolean).slice(0, 2).join(' / ');
          const key = person.credit_id || person.roles?.[0]?.credit_id || person.id;
          return (
          <Link
            key={key}
            to={`/person/${person.id}`}
            className="shrink-0 flex flex-col items-center gap-2 group"
          >
            <div className="relative w-24 h-24 rounded-full overflow-hidden bg-slate-700 ring-2 ring-white/10 group-hover:ring-purple-400/70 transition-all shadow-md flex items-center justify-center text-slate-500">
              <svg className="w-10 h-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                <circle cx="12" cy="7" r="4" />
              </svg>
              {person.profile_path && (
                <img
                  src={tmdbImgUrl(person.profile_path, 'w185')}
                  alt={person.name}
                  onError={(e) => {
                    const target = e.currentTarget;
                    const attempts = parseInt(target.dataset.retryCount || '0', 10);
                    if (attempts < 2) {
                      target.dataset.retryCount = String(attempts + 1);
                      setTimeout(() => {
                        const base = tmdbImgUrl(person.profile_path, 'w185');
                        if (base) target.src = base.includes('?') ? `${base}&r=${Date.now()}` : `${base}?r=${Date.now()}`;
                      }, 500);
                    } else {
                      target.style.display = 'none';
                    }
                  }}
                  className="absolute inset-0 w-full h-full object-cover group-hover:scale-110 transition-transform duration-300"
                />
              )}
            </div>
            <p className="text-xs font-semibold text-slate-300 group-hover:text-purple-400 text-center leading-tight whitespace-nowrap transition-colors">
              {person.name}
            </p>
            {character && (
              <p className="text-[11px] text-slate-500 text-center leading-tight truncate max-w-[96px]" title={character}>
                {character}
              </p>
            )}
          </Link>
          );
        })}
      </div>
    </div>
  );
}
