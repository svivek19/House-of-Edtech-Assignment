'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { 
  User, 
  Mail, 
  Lock, 
  ChevronRight, 
  Loader2, 
  Layers
} from 'lucide-react';
import { syncEngine } from '@/lib/client/syncEngine';

export default function LoginPage() {
  const router = useRouter();
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthLoading(true);

    const url = isLogin ? '/api/auth/login' : '/api/auth/register';
    const payload = isLogin ? { email, password } : { email, name, password };

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Authentication failed');
      }

      // Sync any pending offline changes
      syncEngine.syncAllPending();
      
      // Redirect to the main dashboard
      router.push('/');
    } catch (err: any) {
      setAuthError(err.message);
      setAuthLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-slate-950 px-4 py-12 relative overflow-hidden font-sans text-slate-100">
      {/* Abstract Glowing Orbs */}
      <div className="absolute top-1/4 left-1/4 h-[350px] w-[350px] rounded-full bg-violet-600/10 blur-[100px] pointer-events-none"></div>
      <div className="absolute bottom-1/4 right-1/4 h-[350px] w-[350px] rounded-full bg-indigo-600/10 blur-[100px] pointer-events-none"></div>

      {/* Auth Card Container */}
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/60 backdrop-blur-xl p-8 shadow-2xl z-10 animate-in fade-in duration-300">
        <div className="flex flex-col items-center gap-3.5 mb-8">
          <div className="rounded-2xl bg-violet-600/15 border border-violet-500/30 p-3">
            <Layers className="h-7 w-7 text-violet-400" />
          </div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-100">House of Edtech</h2>
          <p className="text-xs text-slate-500 tracking-wide uppercase font-bold text-center">
            Local-First Collaborative Editor
          </p>
        </div>

        <form onSubmit={handleAuthSubmit} className="flex flex-col gap-4">
          {!isLogin && (
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-400 tracking-wider mb-1.5">
                Full Name
              </label>
              <div className="relative">
                <User className="absolute left-3 top-3 h-4 w-4 text-slate-500" />
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Enter your name"
                  className="w-full rounded-lg border border-slate-800 bg-slate-950/80 py-2.5 pl-10 pr-4 text-sm text-slate-200 placeholder-slate-700 focus:border-violet-500 focus:outline-none focus:ring-0 transition"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-400 tracking-wider mb-1.5">
              Email Address
            </label>
            <div className="relative">
              <Mail className="absolute left-3 top-3 h-4 w-4 text-slate-500" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="w-full rounded-lg border border-slate-800 bg-slate-950/80 py-2.5 pl-10 pr-4 text-sm text-slate-200 placeholder-slate-700 focus:border-violet-500 focus:outline-none focus:ring-0 transition"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-400 tracking-wider mb-1.5">
              Password
            </label>
            <div className="relative">
              <Lock className="absolute left-3 top-3 h-4 w-4 text-slate-500" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min 6 characters"
                className="w-full rounded-lg border border-slate-800 bg-slate-950/80 py-2.5 pl-10 pr-4 text-sm text-slate-200 placeholder-slate-700 focus:border-violet-500 focus:outline-none focus:ring-0 transition"
              />
            </div>
          </div>

          {authError && <p className="text-xs text-red-400 font-semibold">{authError}</p>}

          <button
            type="submit"
            disabled={authLoading}
            className="w-full rounded-lg bg-violet-600 py-3 text-sm font-semibold hover:bg-violet-500 transition mt-2 flex items-center justify-center gap-2"
          >
            {authLoading ? (
              <Loader2 className="h-4 w-4 animate-spin text-white" />
            ) : (
              <>
                {isLogin ? 'Log In' : 'Sign Up'}
                <ChevronRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>

        <div className="mt-6 text-center text-xs text-slate-500">
          {isLogin ? "Don't have an account? " : 'Already have an account? '}
          <button
            onClick={() => {
              setIsLogin(!isLogin);
              setAuthError('');
            }}
            className="text-violet-400 hover:text-violet-300 font-semibold transition"
          >
            {isLogin ? 'Create one' : 'Log in here'}
          </button>
        </div>
      </div>
    </div>
  );
}
