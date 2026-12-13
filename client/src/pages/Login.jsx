
import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Shield, Lock, User, ArrowRight, X, Smartphone, ShieldCheck, KeyRound } from 'lucide-react';
import api from '../lib/api';
import { isNativeApp } from '../lib/serverUrl';
import ServerConnect from './ServerConnect';
import { customAlert } from '../utils/alerts';
import PasswordInput from '../components/shared/PasswordInput';
import AtlasLogo from '../components/common/AtlasLogo';

function PlexLogo({ className = "w-5 h-5" }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} xmlns="http://www.w3.org/2000/svg">
      <path d="M3.5 3h5.2l5.8 9-5.8 9H3.5l5.8-9-5.8-9z" fill="currentColor" />
      <path d="M12.5 3h5.2l5.8 9-5.8 9h-5.2l5.8-9-5.8-9z" fill="currentColor" opacity="0.8" />
    </svg>
  );
}

function JellyfinLogo({ className = "w-5 h-5" }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} xmlns="http://www.w3.org/2000/svg">
      <path d="M12 2.25C9.07 2.25 3 14.53 3 17.88c0 2.21 4.03 4 9 4s9-1.79 9-4c0-3.35-6.07-15.63-9-15.63zm0 3.65c2.08 0 6.07 8.5 6.07 10.82 0 1.41-2.72 2.55-6.07 2.55s-6.07-1.14-6.07-2.55C5.93 14.4 9.92 5.9 12 5.9z" />
    </svg>
  );
}

export default function Login() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingMethod, setLoadingMethod] = useState(null); // 'atlas' | 'jellyfin' | 'plex'
  const [checking, setChecking] = useState(true);
  const [authOptions, setAuthOptions] = useState({ plexConfigured: false, jellyfinConfigured: false });
  
  // Jellyfin Quick Connect State
  const [qcModalOpen, setQcModalOpen] = useState(false);
  const [showAtlasLogin, setShowAtlasLogin] = useState(false);
  const [qcCode, setQcCode] = useState('');
  const [, setQcSecret] = useState('');

  // Two-Factor Authentication (2FA) State
  const [totpRequired, setTotpRequired] = useState(false);
  const [totpTempToken, setTotpTempToken] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [totpError, setTotpError] = useState('');
  
  const navigate = useNavigate();
  const pollIntervalRef = useRef(null);
  const qcPollIntervalRef = useRef(null);

  useEffect(() => {
    if (isNativeApp()) return;
    const token = (() => { try { return localStorage.getItem('atlas_token'); } catch { return null; } })();
    if (token) {
      navigate('/');
      return;
    }

    api.get('/auth/status').then(res => {
      if (res.data.status === 'success') {
        const { authEnabled, plexConfigured, jellyfinConfigured, needsSetup } = res.data.data;
        if (needsSetup) {
          navigate('/setup');
        } else if (!authEnabled) {
          navigate('/');
        } else {
          setAuthOptions({ plexConfigured, jellyfinConfigured });
          if (!plexConfigured && !jellyfinConfigured) {
            setShowAtlasLogin(true);
          }
        }
      }
    }).catch(() => {}).finally(() => setChecking(false));
    
    return () => {
      clearInterval(pollIntervalRef.current);
      clearInterval(qcPollIntervalRef.current);
    };
  }, [navigate]);

  if (isNativeApp()) {
    return (
      <ServerConnect
        onConnected={(role) => navigate(role === 'user' ? '/portal' : '/')}
      />
    );
  }

  if (checking) return null;

  const handleSuccessfulLogin = (res) => {
    if (res.data.data?.token) {
      try { localStorage.setItem('atlas_token', res.data.data.token); } catch { /* ignore */ }
      try { localStorage.setItem('atlas_user', JSON.stringify(res.data.data.user)); } catch { /* ignore */ }
    }
    customAlert('Login successful');
    if (res.data.data?.user?.role === 'user') {
      navigate('/portal');
    } else {
      navigate('/');
    }
  };

  const executeLogin = async (method) => {
    if (!username || !password) {
      customAlert('Username and password are required');
      return;
    }
    
    setLoading(true);
    setLoadingMethod(method);

    try {
      const endpoint = method === 'jellyfin' ? '/auth/jellyfin/login' : '/auth/login';
      const res = await api.post(endpoint, { username, password });
      
      if (res.data.status === 'success') {
        handleSuccessfulLogin(res);
      } else if (res.data.status === 'totp_required') {
        setTotpRequired(true);
        setTotpTempToken(res.data.data?.temp_token || '');
        setTotpCode('');
        setTotpError('');
      } else {
        customAlert(res.data.message || 'Login failed');
      }
    } catch (err) {
      if (err.response?.status === 401) {
        customAlert('Invalid username or password');
      } else {
        customAlert(err.response?.data?.message || 'Failed to connect to server');
      }
    } finally {
      setLoading(false);
      setLoadingMethod(null);
    }
  };

  const handleTotpSubmit = async (e) => {
    e.preventDefault();
    if (!totpCode.trim()) {
      setTotpError('Please enter your 6-digit code or recovery code');
      return;
    }

    setLoading(true);
    setTotpError('');
    try {
      const res = await api.post('/auth/2fa/verify-login', {
        temp_token: totpTempToken,
        totp_code: totpCode.trim()
      });
      if (res.data?.status === 'success') {
        handleSuccessfulLogin(res);
      } else {
        setTotpError(res.data?.message || 'Verification failed');
      }
    } catch (err) {
      setTotpError(err.response?.data?.message || 'Invalid 2FA code or expired session');
    } finally {
      setLoading(false);
    }
  };

  const handleAtlasLogin = (e) => {
    e.preventDefault();
    executeLogin('atlas');
  };

  const handlePlexLogin = async () => {
    setLoading(true);
    setLoadingMethod('plex');
    
    // Open popup immediately to bypass popup blockers, then update URL later
    const width = 600;
    const height = 700;
    const left = window.screenX + (window.outerWidth - width) / 2;
    const top = window.screenY + (window.outerHeight - height) / 2;
    const popup = window.open('', 'PlexAuth', `width=${width},height=${height},left=${left},top=${top}`);
    
    if (popup) {
      popup.document.body.innerHTML = '<div style="font-family: sans-serif; display: flex; justify-content: center; align-items: center; height: 100vh; background: #0f172a; color: #fff;">Loading Plex...</div>';
    }

    try {
      const pinRes = await api.post('/auth/plex/pin');
      if (pinRes.data.status !== 'success') throw new Error('Failed to get pin from backend');
      
      const pinData = pinRes.data.data;
      const clientId = pinData.clientId;
      
      const authUrl = `https://app.plex.tv/auth/#!?clientID=${clientId}&code=${pinData.code}&context[device][product]=Atlas`;
      
      if (popup) {
        popup.location.href = authUrl;
      } else {
        // If popup was blocked entirely, we can't proceed
        throw new Error('Popup was blocked by the browser');
      }
      
      let attempts = 0;
      const MAX_ATTEMPTS = 150; // 5 minutes
      
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = setInterval(async () => {
        attempts++;

        if (popup.closed) {
          clearInterval(pollIntervalRef.current);
          setLoading(false);
          setLoadingMethod(null);
          return;
        }
        
        if (attempts >= MAX_ATTEMPTS) {
          clearInterval(pollIntervalRef.current);
          if (popup && !popup.closed) popup.close();
          setLoading(false);
          setLoadingMethod(null);
          return;
        }
        
        try {
          const pollRes = await api.get(`/auth/plex/pin/${pinData.id}?clientId=${clientId}`);
          if (pollRes.data.status === 'success' && pollRes.data.data.authToken) {
            clearInterval(pollIntervalRef.current);
            if (popup && !popup.closed) popup.close();
            
            // Send token to Atlas
            const atlasRes = await api.post('/auth/plex/login', { authToken: pollRes.data.data.authToken });
            if (atlasRes.data.status === 'success') {
              handleSuccessfulLogin(atlasRes);
            } else {
              customAlert(atlasRes.data.message || 'Plex login failed on server');
              setLoading(false);
              setLoadingMethod(null);
            }
          }
        } catch (pollErr) {
          console.error('Plex polling error', pollErr);
        }
      }, 2000);
      
    } catch (err) {
      console.error(err);
      if (popup && !popup.closed) popup.close();
      customAlert('Failed to initialize Plex login');
      setLoading(false);
      setLoadingMethod(null);
    }
  };

  const handleJellyfinQCInit = async () => {
    try {
      setQcCode('');
      setQcSecret('');
      setQcModalOpen(true);
      
      const res = await api.get('/auth/jellyfin/quickconnect/initiate');
      if (res.data.status === 'success' && res.data.data) {
        setQcCode(res.data.data.Code);
        setQcSecret(res.data.data.Secret);
        
        // Start polling
        qcPollIntervalRef.current = setInterval(async () => {
          try {
            const statusRes = await api.post('/auth/jellyfin/quickconnect/status', { secret: res.data.data.Secret });
            if (statusRes.data.status === 'success' && statusRes.data.data?.Authenticated) {
              clearInterval(qcPollIntervalRef.current);
              
              // Proceed to login
              const loginRes = await api.post('/auth/jellyfin/quickconnect/login', { secret: res.data.data.Secret });
              if (loginRes.data.status === 'success') {
                setQcModalOpen(false);
                handleSuccessfulLogin(loginRes);
              } else {
                customAlert('Quick connect login failed on Atlas backend');
                setQcModalOpen(false);
              }
            }
          } catch (pollErr) {
            console.error('Jellyfin QC Poll error:', pollErr);
          }
        }, 3000);
      } else {
        customAlert('Failed to initialize Quick Connect');
        setQcModalOpen(false);
      }
    } catch (err) {
      console.error(err);
      customAlert('Failed to connect to Jellyfin server');
      setQcModalOpen(false);
    }
  };

  const closeQCModal = () => {
    clearInterval(qcPollIntervalRef.current);
    setQcModalOpen(false);
  };

  return (
    <div
      className="min-h-screen bg-[#0a1320] flex items-center justify-center p-4 relative overflow-hidden"
      style={{
        paddingTop: 'calc(1rem + env(safe-area-inset-top))',
        paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))',
      }}
    >
      {/* Subtle ambient glow */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[520px] h-[520px] bg-cyan-500/[0.05] rounded-full blur-[130px]" />
      </div>

      <div className="w-full max-w-[400px] relative z-10 animate-fade-in">
        <div className="rounded-2xl border border-[#1c2d46] bg-[#111927] p-6 sm:p-8 shadow-2xl shadow-black/40">
          <div className="text-center mb-7">
            <div className="flex items-center justify-center">
              <AtlasLogo variant="lockup" className="h-10 w-auto" />
            </div>
            <p className="text-slate-400 mt-3 text-xs sm:text-sm">
              {totpRequired ? 'Complete two-factor authentication' : 'Sign in to access your media manager'}
            </p>
          </div>

          {totpRequired ? (
            <form onSubmit={handleTotpSubmit} className="space-y-5 animate-fade-in">
              <div className="flex flex-col items-center text-center space-y-2">
                <div className="w-11 h-11 rounded-xl bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 flex items-center justify-center">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-semibold text-slate-100">Two-Factor Authentication</h3>
                <p className="text-xs text-slate-400 leading-relaxed max-w-xs">
                  Enter the 6-digit code from your authenticator app or an emergency backup recovery code.
                </p>
              </div>

              <div className="space-y-2">
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                    {totpCode.includes('-') || /[a-zA-Z]/.test(totpCode) ? (
                      <KeyRound className="w-4 h-4 text-amber-400 transition-colors" />
                    ) : (
                      <Smartphone className="w-4 h-4 text-cyan-400/80 transition-colors" />
                    )}
                  </div>
                  <input
                    type="text"
                    autoFocus
                    required
                    value={totpCode}
                    onChange={e => setTotpCode(e.target.value)}
                    placeholder="6-digit code or recovery code"
                    className="w-full h-11 bg-[#0b111a] border border-[#1c2d46] rounded-xl px-10 text-center text-base font-mono tracking-widest text-cyan-300 placeholder:text-xs placeholder:font-sans placeholder:tracking-normal placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-500/60 transition-colors"
                  />
                </div>
                {totpError && (
                  <p className="text-xs text-rose-400 text-center font-medium animate-fade-in">
                    {totpError}
                  </p>
                )}
              </div>

              <div className="space-y-2.5">
                <button
                  type="submit"
                  disabled={loading || !totpCode.trim()}
                  className="w-full h-11 px-4 font-semibold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors disabled:opacity-50 bg-cyan-500 hover:bg-cyan-400 text-slate-950 cursor-pointer"
                >
                  {loading ? (
                    <span className="w-4 h-4 border-2 border-slate-950/30 border-t-slate-950 rounded-full animate-spin" />
                  ) : (
                    <>
                      Verify & Sign In
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setTotpRequired(false);
                    setTotpTempToken('');
                    setTotpCode('');
                    setTotpError('');
                  }}
                  className="w-full py-2 text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
                >
                  Cancel and return to sign in
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleAtlasLogin} className="space-y-5">
              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={authOptions.jellyfinConfigured ? handleJellyfinQCInit : undefined}
                  disabled={loading || !authOptions.jellyfinConfigured}
                  title={authOptions.jellyfinConfigured ? 'Sign in with Jellyfin' : 'Configure Jellyfin in Settings to enable'}
                  className={`w-full px-4 font-semibold text-sm rounded-xl flex flex-col items-center justify-center transition-colors ${
                    authOptions.jellyfinConfigured
                      ? 'h-11 bg-[#00a4dc] hover:bg-[#13b5ec] text-white cursor-pointer disabled:opacity-50'
                      : 'py-2.5 bg-[#00a4dc]/15 text-white/60 border border-[#00a4dc]/25 cursor-not-allowed'
                  }`}
                >
                  {loadingMethod === 'jellyfin' ? (
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    <>
                      <span className="flex items-center justify-center gap-2.5">
                        <JellyfinLogo className="w-4 h-4" />
                        <span>Sign In with Jellyfin</span>
                      </span>
                      {!authOptions.jellyfinConfigured && (
                        <span className="text-[11px] font-normal text-slate-400 mt-0.5">
                          Not configured
                        </span>
                      )}
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={authOptions.plexConfigured ? handlePlexLogin : undefined}
                  disabled={loading || !authOptions.plexConfigured}
                  title={authOptions.plexConfigured ? 'Sign in with Plex' : 'Configure Plex in Settings to enable'}
                  className={`w-full px-4 font-semibold text-sm rounded-xl flex flex-col items-center justify-center transition-colors ${
                    authOptions.plexConfigured
                      ? 'h-11 bg-[#e5a00d] hover:bg-[#f0ae1e] text-slate-950 cursor-pointer disabled:opacity-50'
                      : 'py-2.5 bg-[#e5a00d]/15 text-amber-200/70 border border-[#e5a00d]/25 cursor-not-allowed'
                  }`}
                >
                  {loadingMethod === 'plex' ? (
                    <span className="w-4 h-4 border-2 border-slate-950/30 border-t-slate-950 rounded-full animate-spin" />
                  ) : (
                    <>
                      <span className="flex items-center justify-center gap-2.5">
                        <PlexLogo className="w-4 h-4" />
                        <span>Sign In with Plex</span>
                      </span>
                      {!authOptions.plexConfigured && (
                        <span className="text-[11px] font-normal text-slate-400 mt-0.5">
                          Not configured
                        </span>
                      )}
                    </>
                  )}
                </button>

                <div className="flex items-center gap-3 my-1.5">
                  <div className="h-px bg-[#1c2d46] flex-1" />
                  <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">or</span>
                  <div className="h-px bg-[#1c2d46] flex-1" />
                </div>

                {!showAtlasLogin ? (
                  <button
                    type="button"
                    onClick={() => setShowAtlasLogin(true)}
                    className="w-full h-11 px-4 font-medium text-sm rounded-xl flex items-center justify-center gap-2 transition-colors bg-[#0b111a] hover:bg-[#152236] text-slate-200 border border-[#1c2d46] hover:border-slate-600 cursor-pointer"
                  >
                    <Shield className="w-4 h-4 text-cyan-400" />
                    Sign In with Atlas Account
                  </button>
                ) : (
                  <div className="space-y-4 animate-fade-in">
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Username
                      </label>
                      <div className="relative">
                        <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                          <User className="w-4 h-4 text-slate-500" />
                        </div>
                        <input
                          type="text"
                          required
                          autoFocus
                          autoComplete="username"
                          value={username}
                          onChange={e => setUsername(e.target.value)}
                          className="w-full h-11 bg-[#0b111a] border border-[#1c2d46] rounded-xl pl-10 pr-4 text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-500/60 transition-colors placeholder:text-slate-600 text-sm"
                          placeholder="Enter username"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Password
                      </label>
                      <div className="relative">
                        <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                          <Lock className="w-4 h-4 text-slate-500" />
                        </div>
                        <PasswordInput
                          required
                          autoComplete="current-password"
                          value={password}
                          onChange={e => setPassword(e.target.value)}
                          className="w-full h-11 bg-[#0b111a] border border-[#1c2d46] rounded-xl pl-10 pr-4 text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-500/60 transition-colors placeholder:text-slate-600 text-sm"
                          placeholder="••••••••"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full h-11 px-4 font-semibold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors disabled:opacity-50 bg-cyan-500 hover:bg-cyan-400 text-slate-950 cursor-pointer mt-1"
                    >
                      {loadingMethod === 'atlas' ? (
                        <span className="w-4 h-4 border-2 border-slate-950/30 border-t-slate-950 rounded-full animate-spin" />
                      ) : (
                        <>
                          Sign In to Atlas
                          <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Quick Connect Modal */}
      {qcModalOpen && (
        <div
          onClick={closeQCModal}
          onKeyDown={(e) => { if (e.key === 'Escape') closeQCModal(); }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111927] border border-[#1c2d46] rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden flex flex-col relative"
          >
            <button
              onClick={closeQCModal}
              className="absolute top-4 right-4 text-slate-400 hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="p-6 text-center">
              <div className="w-12 h-12 bg-[#00a4dc]/10 rounded-xl flex items-center justify-center mx-auto mb-4 border border-[#00a4dc]/20">
                <Smartphone className="w-6 h-6 text-[#00a4dc]" />
              </div>
              <h2 className="text-lg font-bold text-white mb-2">Jellyfin Quick Connect</h2>
              <p className="text-slate-400 text-xs leading-relaxed mb-5">
                Open Jellyfin on an already authorized device, go to <strong className="text-white">Quick Connect</strong> in the menu, and enter the code below:
              </p>

              <div className="bg-[#0b111a] border border-[#1c2d46] rounded-xl p-4 mb-5">
                {qcCode ? (
                  <div className="text-3xl font-black text-white tracking-[0.2em] font-mono">{qcCode}</div>
                ) : (
                  <div className="flex justify-center py-2">
                    <span className="w-7 h-7 border-2 border-[#00a4dc]/30 border-t-[#00a4dc] rounded-full animate-spin" />
                  </div>
                )}
              </div>

              <p className="text-xs text-slate-500">
                Waiting for authorization...
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
