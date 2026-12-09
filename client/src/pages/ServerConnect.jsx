import { useState } from 'react';
import axios from 'axios';
import { Server, ArrowRight, AlertCircle } from 'lucide-react';
import AtlasLogo from '../components/common/AtlasLogo';
import { normalizeServerUrl, setServerUrl, getServerUrl } from '../lib/serverUrl';

export default function ServerConnect({ onConnected }) {
  const [urlInput, setUrlInput] = useState(() => getServerUrl() || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const normalized = normalizeServerUrl(urlInput);
    if (!normalized) {
      setError('Please enter a valid server URL (e.g. https://atlas.example.com or http://192.168.1.50:3001).');
      return;
    }

    setLoading(true);
    try {
      const res = await axios.get(`${normalized}/api/auth/status`, { timeout: 10000 });
      if (res.data?.status !== 'success') {
        throw new Error('Unexpected response from server');
      }
      setServerUrl(normalized);
      onConnected?.(normalized);
    } catch (err) {
      const msg = err.response?.data?.message || err.message || 'Could not reach Atlas server';
      setError(`Unable to connect to ${normalized} (${msg}).`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#080f1a] flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="flex justify-center mb-8">
          <AtlasLogo className="h-11" />
        </div>

        <div className="bg-[#0d1829]/95 border border-[#1c2d46] rounded-2xl p-6 sm:p-8 shadow-2xl shadow-black/60 backdrop-blur-md">
          <div className="flex items-center gap-3 mb-5">
            <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shrink-0">
              <Server className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-white">Connect to Atlas</h1>
              <p className="text-xs text-slate-400">Enter your Atlas server address to continue</p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="atlas-server-url" className="block text-xs font-semibold text-slate-300 mb-1.5">
                Server URL
              </label>
              <input
                id="atlas-server-url"
                type="url"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://atlas.example.com"
                className="w-full bg-[#08101c] border border-[#1c2d46] rounded-xl px-4 py-3 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:ring-1 focus:ring-cyan-500/60 focus:border-cyan-500/60 font-mono"
                required
              />
              <p className="text-[11px] text-slate-500 mt-1.5">
                Supports HTTPS domains or local LAN IPs (e.g. <span className="font-mono text-slate-400">http://192.168.1.50:3001</span>).
              </p>
            </div>

            {error && (
              <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 font-bold rounded-xl shadow-lg flex items-center justify-center gap-2 transition-all hover:brightness-105 active:scale-[0.99] disabled:opacity-50 bg-gradient-to-r from-cyan-500 via-sky-500 to-blue-600 text-white shadow-cyan-500/20"
            >
              {loading ? (
                <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <>
                  Connect
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
