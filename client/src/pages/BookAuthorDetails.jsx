import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, User, Bookmark, Trash2, BookOpen } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../lib/api';
import { bookAuthorImageUrl } from '../lib/posterUrl';
import BookCard from '../components/books/BookCard';
import ManualSearchModal from '../components/ManualSearchModal';

export default function BookAuthorDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [author, setAuthor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [manualSearchBook, setManualSearchBook] = useState(null);

  const fetchAuthor = useCallback(async () => {
    try {
      const res = await api.get(`/library/books/authors/${id}`);
      if (res.data?.status === 'success') setAuthor(res.data.data);
    } catch {
      toast.error('Failed to load author');
      navigate('/books');
    } finally {
      setLoading(false);
    }
  }, [id, navigate]);

  useEffect(() => {
    fetchAuthor();
  }, [fetchAuthor]);

  const handleToggleMonitor = async () => {
    if (!author) return;
    try {
      const next = author.monitored ? 0 : 1;
      await api.put(`/library/books/authors/${author.id}`, { monitored: next });
      setAuthor((prev) => ({ ...prev, monitored: next }));
      toast.success(next ? 'Author monitored' : 'Author unmonitored');
    } catch {
      toast.error('Failed to update author');
    }
  };

  const handleDelete = async () => {
    if (!author) return;
    if (!window.confirm(`Remove "${author.name}" and all their books from your library?`)) return;
    try {
      await api.delete(`/library/books/authors/${author.id}`);
      toast.success('Author removed');
      navigate('/books?tab=authors');
    } catch {
      toast.error('Failed to remove author');
    }
  };

  if (loading) return null;
  if (!author) return null;

  return (
    <div className="space-y-5 sm:space-y-6 pb-24 sm:pb-6">
      <button onClick={() => navigate('/books?tab=authors')} className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-cyan-400 transition-colors">
        <ArrowLeft className="w-4 h-4" /> Back to Books
      </button>

      <div className="glass-panel rounded-2xl border border-white/10 p-4 sm:p-6 flex flex-col sm:flex-row gap-5 sm:gap-6">
        <div className="w-28 h-28 sm:w-40 sm:h-40 rounded-2xl bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center border border-white/10 mx-auto sm:mx-0">
          <User className="w-12 h-12 text-slate-600" />
          <img
            src={bookAuthorImageUrl(author)}
            alt={author.name}
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
            className="w-full h-full object-cover"
          />
        </div>

        <div className="flex-1 min-w-0 space-y-3 text-center sm:text-left">
          <div className="flex flex-wrap items-center justify-center sm:justify-between gap-3">
            <h1 className="text-2xl sm:text-3xl font-black text-slate-100 !mb-0">{author.name}</h1>
            <div className="flex items-center gap-2">
              <button
                onClick={handleToggleMonitor}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 ${
                  author.monitored ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' : 'bg-slate-800 text-slate-400 border-slate-700'
                }`}
              >
                <Bookmark className={`w-3.5 h-3.5 ${author.monitored ? 'fill-emerald-400' : ''}`} />
                {author.monitored ? 'Monitored' : 'Unmonitored'}
              </button>
              <button
                onClick={handleDelete}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" /> Remove
              </button>
            </div>
          </div>

          {author.bio && <p className="text-sm text-slate-400 leading-relaxed line-clamp-4">{author.bio}</p>}
          <p className="text-xs text-slate-500 font-medium">{(author.books || []).length} tracked works</p>
        </div>
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-bold text-slate-100 flex items-center gap-2">
          <BookOpen className="w-5 h-5 text-cyan-400" /> Works
        </h2>
        <div className="dashboard-poster-grid gap-3 sm:gap-4" style={{ '--poster-size': '180px' }}>
          {(author.books || []).map((book) => (
            <BookCard key={book.id} book={book} subtitleMode="none" onManualSearch={setManualSearchBook} />
          ))}
        </div>
      </div>

      {manualSearchBook && (
        <ManualSearchModal
          mediaId={manualSearchBook.id}
          mediaType="book"
          title={`${author.name} - ${manualSearchBook.title}`}
          onClose={() => setManualSearchBook(null)}
          onGrabbed={() => {
            setManualSearchBook(null);
            fetchAuthor();
          }}
        />
      )}
    </div>
  );
}
