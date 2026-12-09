import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, User, Bookmark, Trash2, BookOpen, ChevronLeft, ChevronRight } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../lib/api';
import DeleteMediaModal from '../components/shared/DeleteMediaModal';
import { bookAuthorImageUrl } from '../lib/posterUrl';
import BookCard from '../components/books/BookCard';
import ManualSearchModal from '../components/ManualSearchModal';

export default function BookAuthorDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [author, setAuthor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [manualSearchBook, setManualSearchBook] = useState(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [siblingIds, setSiblingIds] = useState([]);

  useEffect(() => {
    api.get('/library/books/authors')
      .then((res) => {
        if (res.data?.status === 'success' && Array.isArray(res.data.data)) {
          setSiblingIds(res.data.data.map((a) => a.id));
        }
      })
      .catch(() => {});
  }, []);

  const currentAuthorIdx = siblingIds.indexOf(Number(id));
  const prevAuthorId = currentAuthorIdx > 0 ? siblingIds[currentAuthorIdx - 1] : null;
  const nextAuthorId = currentAuthorIdx >= 0 && currentAuthorIdx < siblingIds.length - 1 ? siblingIds[currentAuthorIdx + 1] : null;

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
    if (!author || deleting) return;
    setDeleting(true);
    try {
      await api.delete(`/library/books/authors/${author.id}`);
      toast.success('Author removed');
      navigate('/books?tab=authors');
    } catch {
      toast.error('Failed to remove author');
    } finally {
      setDeleting(false);
      setDeleteModalOpen(false);
    }
  };

  if (loading) return null;
  if (!author) return null;

  return (
    <div className="space-y-5 sm:space-y-6 pb-24 sm:pb-6">
      <div className="flex items-center justify-between gap-2">
        <button
          onClick={() => navigate('/books?tab=authors')}
          className="inline-flex items-center gap-2 px-3.5 py-1.5 bg-slate-900/80 hover:bg-slate-800 text-slate-200 rounded-lg border border-slate-800 hover:border-slate-700 transition-colors text-sm font-medium shrink-0 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Books
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => prevAuthorId && navigate(`/books/authors/${prevAuthorId}`)}
            disabled={!prevAuthorId}
            className="p-2 bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white rounded-lg border border-slate-800 hover:border-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
            title="Previous author"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            onClick={() => nextAuthorId && navigate(`/books/authors/${nextAuthorId}`)}
            disabled={!nextAuthorId}
            className="p-2 bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white rounded-lg border border-slate-800 hover:border-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
            title="Next author"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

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
                onClick={() => setDeleteModalOpen(true)}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 flex items-center gap-1.5 cursor-pointer"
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

      <DeleteMediaModal
        open={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        onConfirm={handleDelete}
        title={`Delete ${author.name}`}
        itemName={author.name}
        description="This will remove this author and all their tracked books from your library."
        showDeleteFiles={false}
        confirmLabel="Delete Author"
        deleting={deleting}
      />
    </div>
  );
}
