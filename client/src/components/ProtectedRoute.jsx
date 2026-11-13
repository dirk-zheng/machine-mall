import { useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useAuthModal } from '../context/AuthModalContext';
import { Loader2 } from 'lucide-react';

function SignInRequired() {
  const { openAuthModal } = useAuthModal();
  useEffect(() => { openAuthModal('login'); }, [openAuthModal]);
  return <div className="min-h-screen bg-slate-50 px-5 pt-40 text-center"><h1 className="font-heading text-3xl font-bold text-slate-900">Sign in required</h1><p className="mx-auto mt-3 max-w-lg text-slate-600">Sign in to access your private Vendora workspace.</p><button type="button" onClick={() => openAuthModal('login')} className="mt-6 rounded-full bg-primary px-6 py-3 font-semibold text-white">Open sign in</button></div>;
}

// 需要登录才能访问的组件
//渲染:渲染RequireAuth组件或页面内容
export function RequireAuth({ children }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-4">
          <Loader2 size={48} className="text-primary animate-spin" />
          <p className="text-dark-500">加载中...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <SignInRequired />;
  }

  return children;
}

// 需要管理员权限才能访问的组件
//渲染:渲染RequireAdmin组件或页面内容
export function RequireAdmin({ children }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-4">
          <Loader2 size={48} className="text-primary animate-spin" />
          <p className="text-dark-500">加载中...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <SignInRequired />;
  }

  if (user.role !== 'admin') {
    // 非管理员，重定向到首页
    return <Navigate to="/" replace />;
  }

  return children;
}

export function RequireStaff({ children }) {
  const { user, loading } = useAuth();

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center bg-slate-50"><Loader2 size={48} className="text-primary animate-spin" /></div>;
  }
  if (!user) return <SignInRequired />;
  if (!['seller', 'salesperson', 'admin'].includes(user.role)) return <Navigate to="/" replace />;
  return children;
}
