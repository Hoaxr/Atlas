
import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, User, ArrowRight, LogIn, X, Smartphone, ShieldCheck, KeyRound } from 'lucide-react';
import api from '../lib/api';
import { isNativeApp } from '../lib/serverUrl';
import ServerConnect from './ServerConnect';
import { customAlert } from '../utils/alerts';
import PasswordInput from '../components/shared/PasswordInput';
import AtlasLogo from '../components/common/AtlasLogo';
import loginBg from '../assets/login-bg.jpg';

export default function Login() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingMethod, setLoadingMethod] = useState(null); // 'atlas' | 'jellyfin' | 'plex'
  const [checking, setChecking] = useState(true);
  const [authOptions, setAuthOptions] = useState({ plexConfigured: false, jellyfinConfigured: false });
  
  // Jellyfin Quick Connect State
  const [qcModalOpen, setQcModalOpen] = useState(false);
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
      className="min-h-[100dvh] bg-[#060d18] flex flex-col items-center justify-center px-4 pb-36 sm:pb-32 relative overflow-x-hidden overflow-y-auto"
      style={{
        paddingTop: 'calc(1rem + env(safe-area-inset-top))',
      }}
    >
      {/* Home theater room background (wall + console table at bottom-center) */}
      <div
        className="absolute inset-0 bg-cover bg-bottom bg-no-repeat pointer-events-none"
        style={{ backgroundImage: `url(${loginBg})` }}
        aria-hidden="true"
      />
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 50% 45%, rgba(4, 10, 20, 0.04) 0%, rgba(4, 9, 18, 0.2) 65%, rgba(2, 5, 10, 0.45) 100%)',
        }}
        aria-hidden="true"
      />

      {/* Wall-mounted OLED TV Frame */}
      <div className="w-full max-w-[360px] sm:max-w-[420px] md:max-w-[740px] relative z-10 animate-fade-in">
        {/* Ambilight cyan wall wash behind the TV */}
        <div
          className="pointer-events-none absolute -inset-6 sm:-inset-8 bg-cyan-500/20 rounded-[36px] blur-3xl opacity-80"
          aria-hidden="true"
        />

        {/* Thin metallic OLED TV Bezel */}
        <div className="relative rounded-[22px] p-[4px] bg-gradient-to-b from-slate-400/45 via-slate-800/90 to-slate-950 shadow-[0_32px_90px_rgba(0,0,0,0.92),0_0_70px_rgba(6,182,212,0.2)]">
          {/* Inner OLED Display */}
          <div className="rounded-[18px] bg-[#060f1d]/80 backdrop-blur-xl relative overflow-hidden grid grid-cols-1 md:grid-cols-12">
            {/* Subtle OLED glass reflection sheen */}
            <div
              className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/[0.045] via-transparent to-transparent z-20"
              aria-hidden="true"
            />

            {/* Left TV Screen Panel: Atlas Branding */}
            <div className="md:col-span-5 relative px-5 pt-5 pb-4 md:p-8 flex flex-col items-center justify-center text-center border-b md:border-b-0 md:border-r border-white/10 overflow-hidden">
              <div
                className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_35%,rgba(6,182,212,0.18),transparent_70%)]"
                aria-hidden="true"
              />
              <div className="relative z-10 flex flex-col items-center w-full">
                <AtlasLogo
                  variant="lockup"
                  className="h-8 md:h-11 w-auto drop-shadow-[0_0_24px_rgba(6,182,212,0.45)]"
                />
                <div className="flex items-center gap-2.5 mt-2 md:mt-2.5 w-full max-w-[230px]">
                  <div className="h-px flex-1 bg-gradient-to-r from-transparent to-slate-500/45" />
                  <span className="text-[9px] sm:text-[10px] font-medium tracking-[0.2em] text-slate-400 uppercase whitespace-nowrap">
                    Your media. All in one place.
                  </span>
                  <div className="h-px flex-1 bg-gradient-to-l from-transparent to-slate-500/45" />
                </div>

                <div className="mt-3 md:mt-7">
                  <h2 className="text-lg sm:text-2xl font-bold tracking-tight text-white">
                    {totpRequired ? 'Two-Factor Auth' : 'Welcome back'}
                  </h2>
                  <p className="text-slate-400 mt-0.5 md:mt-1 text-xs sm:text-sm">
                    {totpRequired ? 'Complete two-factor authentication' : 'Sign in to access your media manager'}
                  </p>
                </div>
              </div>
            </div>

            {/* Right TV Screen Panel: Sign In Form */}
            <div className="md:col-span-7 p-5 sm:p-6 md:p-8 relative z-10 flex flex-col justify-center">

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
            <form onSubmit={handleAtlasLogin} className="space-y-4 relative z-10">
              <div className="space-y-4">
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300 mb-1.5">
                    <User className="w-3.5 h-3.5 text-slate-400" />
                    Username
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none z-10">
                      <User className="w-4 h-4 text-slate-500" />
                    </div>
                    <input
                      type="text"
                      required
                      autoFocus
                      autoComplete="username"
                      value={username}
                      onChange={e => setUsername(e.target.value)}
                      className="w-full h-11 bg-[#09111d]/80 border border-white/10 rounded-xl pl-10 pr-4 text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500/25 focus:border-cyan-400/60 transition-colors placeholder:text-slate-500 text-sm"
                      placeholder="Enter your username"
                    />
                  </div>
                </div>

                <div>
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300 mb-1.5">
                    <Lock className="w-3.5 h-3.5 text-slate-400" />
                    Password
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none z-10">
                      <Lock className="w-4 h-4 text-slate-500" />
                    </div>
                    <PasswordInput
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      className="w-full h-11 bg-[#09111d]/80 border border-white/10 rounded-xl pl-10 pr-4 text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500/25 focus:border-cyan-400/60 transition-colors placeholder:text-slate-500 text-sm"
                      placeholder="Enter your password"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 px-4 font-semibold text-sm rounded-xl flex items-center justify-center gap-2 transition-all disabled:opacity-50 bg-gradient-to-r from-cyan-500 via-sky-400 to-cyan-400 hover:from-cyan-400 hover:via-sky-300 hover:to-cyan-300 text-white cursor-pointer shadow-lg shadow-cyan-500/30"
                >
                  {loadingMethod === 'atlas' ? (
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    <>
                      <LogIn className="w-4 h-4" />
                      Sign In
                    </>
                  )}
                </button>
              </div>

              <div className="flex items-center gap-3 pt-1">
                <div className="h-px bg-white/10 flex-1" />
                <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">or continue with</span>
                <div className="h-px bg-white/10 flex-1" />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={authOptions.jellyfinConfigured ? handleJellyfinQCInit : undefined}
                  disabled={loading || !authOptions.jellyfinConfigured}
                  title={authOptions.jellyfinConfigured ? 'Sign in with Jellyfin' : 'Configure Jellyfin in Settings to enable'}
                  className={`relative overflow-hidden h-14 px-3.5 rounded-xl flex items-center justify-between text-left border transition-all group ${
                    authOptions.jellyfinConfigured
                      ? 'bg-gradient-to-br from-[#00a4dc]/20 via-[#0c1d30] to-[#aa5cc3]/15 border-[#00a4dc]/40 hover:border-[#00a4dc]/70 hover:from-[#00a4dc]/30 text-white cursor-pointer shadow-lg shadow-[#00a4dc]/10 disabled:opacity-50'
                      : 'bg-[#0b111a]/80 border-[#1c2d46]/80 text-slate-400 cursor-not-allowed opacity-75'
                  }`}
                >
                  <img
                    src="/icons/jellyfin.svg"
                    alt=""
                    aria-hidden="true"
                    className={`pointer-events-none select-none absolute -right-2 -bottom-2.5 w-14 h-14 object-contain -rotate-12 transition-transform duration-300 ${
                      authOptions.jellyfinConfigured
                        ? 'opacity-25 group-hover:opacity-35 group-hover:scale-105'
                        : 'opacity-10 grayscale'
                    }`}
                  />
                  {loadingMethod === 'jellyfin' ? (
                    <span className="w-4 h-4 border-2 border-cyan-400/30 border-t-cyan-400 rounded-full animate-spin relative z-10" />
                  ) : (
                    <div className="relative z-10 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <img src="/icons/jellyfin.svg" alt="" className="w-4 h-4 object-contain shrink-0" aria-hidden="true" />
                        <span className="text-xs font-bold tracking-tight truncate">Jellyfin</span>
                      </div>
                      <span className={`block text-[10px] mt-0.5 truncate ${
                        authOptions.jellyfinConfigured ? 'text-sky-300/80' : 'text-slate-500'
                      }`}>
                        {authOptions.jellyfinConfigured ? 'Quick Connect' : 'Not configured'}
                      </span>
                    </div>
                  )}
                </button>

                <button
                  type="button"
                  onClick={authOptions.plexConfigured ? handlePlexLogin : undefined}
                  disabled={loading || !authOptions.plexConfigured}
                  title={authOptions.plexConfigured ? 'Sign in with Plex' : 'Configure Plex in Settings to enable'}
                  className={`relative overflow-hidden h-14 px-3.5 rounded-xl flex items-center justify-between text-left border transition-all group ${
                    authOptions.plexConfigured
                      ? 'bg-gradient-to-br from-[#e5a00d]/20 via-[#1b170d] to-amber-700/15 border-[#e5a00d]/40 hover:border-[#e5a00d]/70 hover:from-[#e5a00d]/30 text-white cursor-pointer shadow-lg shadow-[#e5a00d]/10 disabled:opacity-50'
                      : 'bg-[#0b111a]/80 border-[#1c2d46]/80 text-slate-400 cursor-not-allowed opacity-75'
                  }`}
                >
                  <img
                    src="/icons/plex.svg"
                    alt=""
                    aria-hidden="true"
                    className={`pointer-events-none select-none absolute -right-2 -bottom-2.5 w-14 h-14 object-contain -rotate-12 rounded-lg transition-transform duration-300 ${
                      authOptions.plexConfigured
                        ? 'opacity-25 group-hover:opacity-35 group-hover:scale-105'
                        : 'opacity-10 grayscale'
                    }`}
                  />
                  {loadingMethod === 'plex' ? (
                    <span className="w-4 h-4 border-2 border-amber-400/30 border-t-amber-400 rounded-full animate-spin relative z-10" />
                  ) : (
                    <div className="relative z-10 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <img src="/icons/plex.svg" alt="" className="w-4 h-4 object-contain rounded-sm shrink-0" aria-hidden="true" />
                        <span className="text-xs font-bold tracking-tight truncate">Plex</span>
                      </div>
                      <span className={`block text-[10px] mt-0.5 truncate ${
                        authOptions.plexConfigured ? 'text-amber-300/80' : 'text-slate-500'
                      }`}>
                        {authOptions.plexConfigured ? 'Plex Account' : 'Not configured'}
                      </span>
                    </div>
                  )}
                </button>
              </div>
            </form>
          )}
            </div>
          </div>

          {/* TV Bottom Bezel Standby LED */}
          <div className="h-2.5 flex items-center justify-center">
            <span className="w-7 h-[3px] rounded-full bg-cyan-400/90 shadow-[0_0_10px_rgba(34,211,238,0.95)]" />
          </div>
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
