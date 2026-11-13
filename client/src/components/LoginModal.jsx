import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Eye, EyeOff, Loader2, Lock, User, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export default function LoginModal({ initialMode = 'login', onClose }) {
  const [mode, setMode] = useState(initialMode);
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const closeButtonRef = useRef(null);
  const { login, register } = useAuth();
  const isLogin = mode === 'login';

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();
    const handleKeyDown = (event) => event.key === 'Escape' && onClose();
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const switchMode = () => {
    setMode(isLogin ? 'register' : 'login');
    setError('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (isLogin) await login(account, password);
      else {
        if (!acceptedTerms) throw new Error('Please confirm the account and legal terms.');
        await register(account, password, name, '', acceptedTerms);
      }
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title">
      <button type="button" aria-label="Close sign in" onClick={onClose} className="absolute inset-0 bg-slate-950/75 backdrop-blur-sm" />
      <section className="relative max-h-[92vh] w-full max-w-md overflow-y-auto rounded-3xl bg-white shadow-2xl">
        <header className="relative bg-gradient-to-r from-primary to-secondary px-7 py-7 text-white">
          <button ref={closeButtonRef} type="button" onClick={onClose} aria-label="Close" className="absolute right-4 top-4 rounded-xl bg-white/10 p-2 text-white/80 hover:bg-white/20 hover:text-white"><X size={20} /></button>
          <p className="text-xs font-bold uppercase tracking-[.2em] text-white/70">Vendora deployment portal</p>
          <h2 id="auth-modal-title" className="mt-2 font-heading text-3xl font-bold">{isLogin ? 'Welcome back' : 'Create an account'}</h2>
          <p className="mt-2 max-w-sm text-sm leading-6 text-white/80">{isLogin ? 'Sign in to manage machine quote lists and customer conversations.' : 'Register to save machines, prepare RFQs and continue support conversations.'}</p>
        </header>

        <form onSubmit={handleSubmit} className="space-y-5 p-7">
          {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
          {!isLogin && <label className="block"><span className="mb-2 block text-sm font-semibold text-dark-700">Full name</span><span className="relative block"><input autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} required placeholder="Enter your name" className="w-full rounded-xl border-dark-200 py-3 pl-11 pr-4" /><User size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-dark-400" /></span></label>}
          <label className="block"><span className="mb-2 block text-sm font-semibold text-dark-700">Account or email</span><span className="relative block"><input autoFocus autoComplete="username" value={account} onChange={(event) => setAccount(event.target.value)} required placeholder="Enter account or email" className="w-full rounded-xl border-dark-200 py-3 pl-11 pr-4" /><User size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-dark-400" /></span></label>
          <label className="block"><span className="mb-2 block text-sm font-semibold text-dark-700">Password</span><span className="relative block"><input type={showPassword ? 'text' : 'password'} autoComplete={isLogin ? 'current-password' : 'new-password'} value={password} onChange={(event) => setPassword(event.target.value)} required minLength={isLogin ? undefined : 12} placeholder="Enter password" className="w-full rounded-xl border-dark-200 py-3 pl-11 pr-11" /><Lock size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-dark-400" /><button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'} className="absolute right-4 top-1/2 -translate-y-1/2 text-dark-400 hover:text-dark-600">{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></span>{!isLogin && <span className="mt-2 block text-xs text-dark-500">Use at least 12 characters. A long, unique passphrase is recommended.</span>}</label>
          {!isLogin && <label className="flex items-start gap-3 text-xs leading-5 text-dark-600"><input type="checkbox" required checked={acceptedTerms} onChange={(event) => setAcceptedTerms(event.target.checked)} className="mt-1 rounded" /><span>I am 18 or older, authorized to act for this business, and agree to the <Link to="/terms" target="_blank" className="underline">Terms of Use</Link> and acknowledge the <Link to="/privacy" target="_blank" className="underline">Privacy Policy</Link>.</span></label>}
          <button type="submit" disabled={loading} className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-primary to-secondary py-3.5 font-semibold text-white shadow-lg shadow-primary/20 disabled:opacity-50">{loading ? <Loader2 size={20} className="animate-spin" /> : <>{isLogin ? 'Sign in' : 'Register'}<ArrowRight size={18} /></>}</button>
          <p className="text-center text-sm text-dark-500">{isLogin ? "Don't have an account?" : 'Already have an account?'}<button type="button" onClick={switchMode} className="ml-1 font-semibold text-primary hover:underline">{isLogin ? 'Register now' : 'Sign in'}</button></p>
        </form>
      </section>
    </div>
  );
}
