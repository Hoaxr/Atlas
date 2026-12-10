import { useState } from 'react';
import axios from 'axios';
import { Eye, EyeOff, AlertCircle, ShieldCheck, ArrowLeft } from 'lucide-react';
import atlasIcon from '../assets/atlas-icon.png';
import { normalizeServerUrl, setServerUrl, getServerUrl } from '../lib/serverUrl';

export default function ServerConnect({ onConnected }) {
  const [urlInput, setUrlInput] = useState(() => getServerUrl() || '');
  const [serverUrlNormalized, setServerUrlNormalized] = useState(() => getServerUrl() || '');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // 2FA state
  const [totpRequired, setTotpRequired] = useState(false);
  const [totpTempToken, setTotpTempToken] = useState('');
  const [totpCode, setTotpCode] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const completeLogin = (serverOrigin, resData) => {
    setServerUrl(serverOrigin);
    if (resData?.token) {
      try { localStorage.setItem('atlas_token', resData.token); } catch { /* ignore */ }
      try { localStorage.setItem('atlas_user', JSON.stringify(resData.user)); } catch { /* ignore */ }
    }
    onConnected?.(resData?.user?.role);
  };

  const handleSignIn = async (e) => {
    e.preventDefault();
    setError('');

    const normalized = normalizeServerUrl(urlInput);
    if (!normalized) {
      setError('Enter a valid server URL (e.g. https://atlas.example.com).');
      return;
    }
    if (!username.trim() || !password) {
      setError('Username and password are required.');
      return;
    }

    setLoading(true);
    try {
      const res = await axios.post(
        `${normalized}/api/auth/login`,
        { username: username.trim(), password },
        { timeout: 12000 }
      );

      if (res.data?.status === 'success') {
        completeLogin(normalized, res.data.data);
      } else if (res.data?.status === 'totp_required') {
        setServerUrl(normalized);
        setServerUrlNormalized(normalized);
        setTotpTempToken(res.data.data?.temp_token || '');
        setTotpCode('');
        setTotpRequired(true);
      } else {
        setError(res.data?.message || 'Sign in failed.');
      }
    } catch (err) {
      if (err.response?.status === 401) {
        setError('Invalid username or password.');
      } else {
        const msg = err.response?.data?.message || err.message || 'Unable to reach server';
        setError(`Could not connect to ${normalized} (${msg}).`);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleTotpSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!totpCode.trim()) {
      setError('Enter your 6-digit verification code.');
      return;
    }

    setLoading(true);
    try {
      const res = await axios.post(
        `${serverUrlNormalized}/api/auth/2fa/verify-login`,
        { temp_token: totpTempToken, totp_code: totpCode.trim() },
        { timeout: 12000 }
      );
      if (res.data?.status === 'success') {
        completeLogin(serverUrlNormalized, res.data.data);
      } else {
        setError(res.data?.message || 'Verification failed.');
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Invalid 2FA code or expired session.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="min-h-screen bg-[#060b14] flex flex-col items-center justify-center px-5 py-8"
      style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className="w-full max-w-[390px]">
        {/* Apple-style App Header */}
        <div className="flex flex-col items-center text-center mb-8">
          <div className="relative mb-4">
            <div className="absolute inset-0 bg-cyan-500/20 blur-2xl rounded-full scale-125" />
            <div className="relative w-20 h-20 rounded-[22px] bg-[#0b1526] border border-white/10 shadow-2xl shadow-black/60 flex items-center justify-center overflow-hidden">
              <img src={atlasIcon} alt="Atlas" className="w-14 h-14 object-contain" />
            </div>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Atlas</h1>
          <p className="text-sm text-slate-400 mt-1">
            {totpRequired ? 'Two-Factor Authentication' : 'Sign in to your server'}
          </p>
        </div>

        {totpRequired ? (
          <form onSubmit={handleTotpSubmit} className="space-y-4">
            <div className="bg-[#0d1829]/90 border border-white/10 rounded-2xl p-5 shadow-xl shadow-black/40 space-y-4">
              <div className="flex items-center gap-3 text-slate-300 text-xs">
                <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/25 flex items-center justify-center text-cyan-400 shrink-0">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <span>Enter the 6-digit code from your authenticator app or a recovery code.</span>
              </div>

              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="000000"
                className="w-full bg-[#070e1a] border border-white/10 rounded-xl px-4 py-3.5 text-center text-xl tracking-[0.35em] font-mono text-white placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/60 focus:ring-1 focus:ring-cyan-400/40"
                required
              />
            </div>

            {error && (
              <div className="flex items-start gap-2 px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 rounded-2xl font-semibold text-sm text-white bg-gradient-to-b from-sky-400 to-blue-600 shadow-lg shadow-sky-500/20 active:scale-[0.99] transition-all disabled:opacity-50 flex items-center justify-center"
            >
              {loading ? (
                <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                'Verify & Sign In'
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setTotpRequired(false);
                setTotpCode('');
                setError('');
              }}
              className="w-full py-2.5 text-xs font-medium text-slate-400 hover:text-white flex items-center justify-center gap-1.5 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Sign In
            </button>
          </form>
        ) : (
          <form onSubmit={handleSignIn} className="space-y-4">
            {/* iOS-style grouped inset form */}
            <div className="bg-[#0d1829]/90 border border-white/10 rounded-2xl overflow-hidden shadow-xl shadow-black/40 divide-y divide-white/[0.07]">
              <div className="flex items-center px-4 py-3 gap-3">
                <label htmlFor="ios-server-url" className="w-20 shrink-0 text-xs font-medium text-slate-400">
                  Server
                </label>
                <input
                  id="ios-server-url"
                  type="url"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://atlas.example.com"
                  className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-slate-600 focus:outline-none font-mono"
                  required
                />
              </div>

              <div className="flex items-center px-4 py-3 gap-3">
                <label htmlFor="ios-username" className="w-20 shrink-0 text-xs font-medium text-slate-400">
                  Username
                </label>
                <input
                  id="ios-username"
                  type="text"
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoComplete="username"
                  spellCheck={false}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Username"
                  className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-slate-600 focus:outline-none"
                  required
                />
              </div>

              <div className="flex items-center px-4 py-3 gap-3">
                <label htmlFor="ios-password" className="w-20 shrink-0 text-xs font-medium text-slate-400">
                  Password
                </label>
                <input
                  id="ios-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Required"
                  className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-slate-600 focus:outline-none"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="text-slate-500 hover:text-slate-300 p-1 transition-colors shrink-0"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div className="flex items-start gap-2 px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 rounded-2xl font-semibold text-sm text-white bg-gradient-to-b from-sky-400 to-blue-600 shadow-lg shadow-sky-500/20 active:scale-[0.99] transition-all disabled:opacity-50 flex items-center justify-center"
            >
              {loading ? (
                <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                'Sign In'
              )}
            </button>

            <p className="text-center text-[11px] text-slate-500 pt-1">
              Supports HTTPS domains or local LAN IPs (e.g. <span className="font-mono text-slate-400">http://192.168.1.50:3001</span>)
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
