
import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Shield, Lock, User, ArrowRight, X, Smartphone, ShieldCheck, KeyRound } from 'lucide-react';
import api from '../lib/api';
import { isNativeApp, getServerUrl, clearServerUrl } from '../lib/serverUrl';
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
            const statusRes = await api.get(`/auth/jellyfin/quickconnect/status?secret=${res.data.data.Secret}`);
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
    <div className="min-h-screen bg-[#070b13] flex items-center justify-center p-4">
      {/* Background decoration */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/4 left-1/4 w-[500px] h-[500px] bg-cyan-500/5 rounded-full blur-[140px]"></div>
        <div className="absolute bottom-1/4 right-1/4 w-[600px] h-[600px] bg-blue-500/5 rounded-full blur-[140px]"></div>
      </div>

      <div className="w-full max-w-md relative z-10 animate-fade-in">
        <div className="glass-panel interactive-glow-card p-8 rounded-3xl shadow-2xl border border-slate-800/80 relative overflow-hidden bg-slate-900/40 backdrop-blur-2xl">
          <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-cyan-500 via-sky-500 to-blue-500"></div>
          
          <div className="text-center mb-8">
            <div className="group/logo flex items-center justify-center mb-5">
              <AtlasLogo
                variant="lockup"
                className="h-12 w-auto drop-shadow-[0_0_18px_rgba(56,189,248,0.35)] group-hover/logo:scale-105 transition-transform duration-300"
              />
            </div>
            <p className="text-slate-400 mt-2 text-sm font-medium">
              {totpRequired ? 'Complete two-factor authentication' : 'Sign in to access your media manager'}
            </p>
          </div>

          {totpRequired ? (
            <form onSubmit={handleTotpSubmit} className="space-y-6 animate-fade-in">
              <div className="flex flex-col items-center text-center space-y-2">
                <div className="w-12 h-12 rounded-2xl bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 flex items-center justify-center shadow-lg shadow-cyan-500/10">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <h3 className="text-base font-bold text-slate-100">Two-Factor Authentication</h3>
                <p className="text-xs text-slate-400 leading-relaxed max-w-xs">
                  Enter the 6-digit code from your authenticator app or an emergency backup recovery code.
                </p>
              </div>

              <div className="space-y-2">
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                    {totpCode.includes('-') || /[a-zA-Z]/.test(totpCode) ? (
                      <KeyRound className="w-5 h-5 text-amber-400 transition-colors" />
                    ) : (
                      <Smartphone className="w-5 h-5 text-cyan-400/80 transition-colors" />
                    )}
                  </div>
                  <input
                    type="text"
                    autoFocus
                    required
                    value={totpCode}
                    onChange={e => setTotpCode(e.target.value)}
                    placeholder="6-digit code or recovery code"
                    className="w-full bg-slate-950/60 border border-slate-800 rounded-xl px-11 py-3 text-center text-lg font-mono tracking-widest text-cyan-300 placeholder:text-sm placeholder:font-sans placeholder:tracking-normal placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-500/50 shadow-inner transition-all"
                  />
                </div>
                {totpError && (
                  <p className="text-xs text-rose-400 text-center font-medium animate-fade-in">
                    {totpError}
                  </p>
                )}
              </div>

              <div className="space-y-3">
                <button
                  type="submit"
                  disabled={loading || !totpCode.trim()}
                  className="w-full py-3 px-4 font-bold rounded-xl shadow-lg flex items-center justify-center gap-2 transition-all hover:scale-[1.01] hover:brightness-105 active:scale-[0.99] disabled:opacity-50 bg-gradient-to-r from-cyan-500 via-sky-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white shadow-cyan-500/20"
                >
                  {loading ? (
                    <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    <>
                      Verify & Sign In
                      <ArrowRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" />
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
                  className="w-full py-2.5 text-xs font-semibold text-slate-400 hover:text-slate-200 transition-colors"
                >
                  Cancel and return to sign in
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleAtlasLogin} className="space-y-6">
            <div className="flex flex-col gap-3">
              {authOptions.jellyfinConfigured && (
                <button
                  type="button"
                  onClick={handleJellyfinQCInit}
                  disabled={loading}
                  className="w-full py-3 px-4 font-bold rounded-xl shadow-lg flex items-center justify-center gap-2.5 transition-all hover:scale-[1.01] hover:brightness-105 active:scale-[0.99] disabled:opacity-50 group bg-gradient-to-r from-[#00a4dc] to-[#0085b2] text-white shadow-[#00a4dc]/20"
                >
                  {loadingMethod === 'jellyfin' ? (
                    <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    <>
                      <JellyfinLogo className="w-5 h-5 drop-shadow" />
                      Sign In with Jellyfin
                    </>
                  )}
                </button>
              )}

              {authOptions.plexConfigured && (
                <button
                  type="button"
                  onClick={handlePlexLogin}
                  disabled={loading}
                  className="w-full py-3 px-4 bg-[#e5a00d] hover:bg-[#cc8e0c] text-slate-900 font-bold rounded-xl shadow-lg shadow-orange-500/20 flex items-center justify-center gap-2.5 transition-all hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50"
                >
                  {loadingMethod === 'plex' ? (
                    <span className="w-5 h-5 border-2 border-slate-900/30 border-t-slate-900 rounded-full animate-spin" />
                  ) : (
                    <>
                      <PlexLogo className="w-5 h-5 drop-shadow" />
                      Sign In with Plex
                    </>
                  )}
                </button>
              )}

              {(authOptions.jellyfinConfigured || authOptions.plexConfigured) && (
                <div className="flex items-center gap-4 my-2">
                  <div className="h-px bg-slate-800 flex-1"></div>
                  <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">OR</span>
                  <div className="h-px bg-slate-800 flex-1"></div>
                </div>
              )}

              {!showAtlasLogin ? (
                <button
                  type="button"
                  onClick={() => setShowAtlasLogin(true)}
                  className="w-full py-3 px-4 font-bold rounded-xl shadow-lg flex items-center justify-center gap-2 transition-all hover:bg-slate-800 text-slate-300 border border-slate-700 bg-slate-900/50 hover:text-white"
                >
                  <Shield className="w-5 h-5" />
                  Sign In with Atlas Account
                </button>
              ) : (
                <div className="space-y-6 animate-fade-in">
                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">
                        Username
                      </label>
                      <div className="relative">
                        <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                          <User className="w-5 h-5 text-slate-500" />
                        </div>
                        <input
                          type="text"
                          required
                          autoFocus
                          autoComplete="username"
                          value={username}
                          onChange={e => setUsername(e.target.value)}
                          className="w-full bg-slate-950/40 border border-slate-800 rounded-xl pl-11 pr-4 py-3 text-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-500/50 transition-all placeholder:text-slate-650 shadow-inner text-sm"
                          placeholder="Enter username"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">
                        Password
                      </label>
                      <div className="relative">
                        <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                          <Lock className="w-5 h-5 text-slate-500" />
                        </div>
                        <PasswordInput
                          required
                          autoComplete="current-password"
                          value={password}
                          onChange={e => setPassword(e.target.value)}
                          className="w-full bg-slate-950/40 border border-slate-800 rounded-xl pl-11 pr-4 py-3 text-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-500/50 transition-all placeholder:text-slate-650 shadow-inner text-sm"
                          placeholder="••••••••"
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3 px-4 font-bold rounded-xl shadow-lg flex items-center justify-center gap-2 transition-all hover:scale-[1.01] hover:brightness-105 active:scale-[0.99] disabled:opacity-50 group bg-gradient-to-r from-cyan-500 via-sky-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white shadow-cyan-500/20"
                  >
                    {loadingMethod === 'atlas' ? (
                      <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                      <>
                        Sign In to Atlas
                        <ArrowRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" />
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          </form>
          )}

          {isNativeApp() && (
            <div className="mt-5 pt-4 border-t border-slate-800/80 flex items-center justify-between gap-2 text-xs text-slate-400">
              <span className="truncate font-mono">{getServerUrl()}</span>
              <button
                type="button"
                onClick={() => {
                  clearServerUrl();
                  window.location.reload();
                }}
                className="text-cyan-400 hover:text-cyan-300 font-semibold shrink-0 transition-colors"
              >
                Change Server
              </button>
            </div>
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
            className="bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden flex flex-col relative"
          >
            <button 
              onClick={closeQCModal}
              className="absolute top-4 right-4 text-slate-400 hover:text-white transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
            
            <div className="p-6 text-center">
              <div className="w-16 h-16 bg-[#00a4dc]/10 rounded-2xl flex items-center justify-center mx-auto mb-4 border border-[#00a4dc]/20">
                <Smartphone className="w-8 h-8 text-[#00a4dc]" />
              </div>
              <h2 className="text-xl font-bold text-white mb-2">Jellyfin Quick Connect</h2>
              <p className="text-slate-400 text-sm mb-6">
                Open Jellyfin on an already authorized device (like your phone or PC), go to <strong className="text-white">Quick Connect</strong> in the menu, and enter the code below:
              </p>
              
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 mb-6">
                {qcCode ? (
                  <div className="text-4xl font-black text-white tracking-[0.2em]">{qcCode}</div>
                ) : (
                  <div className="flex justify-center py-2">
                    <span className="w-8 h-8 border-2 border-[#00a4dc]/30 border-t-[#00a4dc] rounded-full animate-spin" />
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
