'use client';

import React, { useState, useEffect } from 'react';
import { localDB, LocalDocument } from '@/lib/client/db';
import { syncEngine } from '@/lib/client/syncEngine';
import Editor from '@/components/Editor';
import { 
  FileText, 
  Plus, 
  Wifi, 
  WifiOff, 
  LogOut, 
  User, 
  Mail, 
  Lock, 
  ChevronRight, 
  Loader2, 
  Layers,
  FileCheck
} from 'lucide-react';

export default function Page() {
  const [user, setUser] = useState<any>(null);
  const [loadingUser, setLoadingUser] = useState(true);
  
  // Auth Form State
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  // Dashboard State
  const [documents, setDocuments] = useState<any[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [activeDocumentId, setActiveDocumentId] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(syncEngine.isOnline());

  // Check auth session on mount
  useEffect(() => {
    async function checkSession() {
      try {
        const res = await fetch('/api/auth/me');
        if (res.ok) {
          const data = await res.json();
          setUser(data.user);
          // Sync any outstanding offline operations immediately upon login
          syncEngine.syncAllPending();
        }
      } catch (err) {
        console.error('Session check failed', err);
      } finally {
        setLoadingUser(false);
      }
    }
    checkSession();

    // Monitor connectivity status globally
    const handleOnline = () => {
      setIsOnline(true);
      syncEngine.syncAllPending();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Fetch documents list from server (online) and load from local DB (offline fallback)
  const fetchDocuments = async () => {
    if (!user) return;
    setLoadingDocs(true);
    try {
      if (syncEngine.isOnline()) {
        const res = await fetch('/api/docs');
        if (res.ok) {
          const data = await res.json();
          setDocuments(data.documents);
          
          // Seed IndexedDB cache with the documents we fetched
          for (const doc of data.documents) {
            const cached = await localDB.getDocument(doc.id);
            if (!cached) {
              await localDB.saveDocument({
                id: doc.id,
                title: doc.title,
                content: JSON.stringify({
                  title: doc.title,
                  titleUpdatedAt: 0,
                  blocks: {},
                  tombstones: {},
                }),
                lastLamport: 0,
                updatedAt: Date.now(),
              });
            }
          }
          setLoadingDocs(false);
          return;
        }
      }
    } catch (e) {
      console.error('Online documents fetch failed, using local db cache', e);
    }

    // Fallback: load documents from client-side local database
    const cachedDocs = await localDB.getAllDocuments();
    const formatted = cachedDocs.map((doc) => ({
      id: doc.id,
      title: doc.title,
      role: 'LOCAL_CACHE',
      updatedAt: new Date(doc.updatedAt).toISOString(),
    }));
    setDocuments(formatted);
    setLoadingDocs(false);
  };

  useEffect(() => {
    if (user) {
      fetchDocuments();
    }
  }, [user]);

  // Auth Actions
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

      setUser(data.user);
      // Run pending sync queue
      syncEngine.syncAllPending();
    } catch (err: any) {
      setAuthError(err.message);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      setUser(null);
      setDocuments([]);
      setActiveDocumentId(null);
    } catch (err) {
      console.error(err);
    }
  };

  // Local-First creation: zero network requests block the editor load!
  const handleCreateDocument = async () => {
    if (!user) return;
    
    // 1. Generate client-side UUID
    const newDocId = 'doc_' + Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
    
    // 2. Pre-populate default block layout
    const initialBlockId = 'block_' + Math.random().toString(36).substring(2, 11);
    const defaultState: DocumentState = {
      title: 'Untitled Document',
      titleUpdatedAt: 0,
      blocks: {
        [initialBlockId]: {
          id: initialBlockId,
          type: 'paragraph',
          content: '',
          order: 0,
          updatedAt: 0,
        },
      },
      tombstones: {},
    };

    const newLocalDoc: LocalDocument = {
      id: newDocId,
      title: 'Untitled Document',
      content: JSON.stringify(defaultState),
      lastLamport: 0,
      updatedAt: Date.now(),
    };

    // 3. Save directly to client IndexedDB (Instant load!)
    await localDB.saveDocument(newLocalDoc);

    // 4. Create and queue initial mutations for the title and the first block
    // These will sync automatically when background network resolves
    await syncEngine.createOperation(newDocId, user.id, 'UPDATE_TITLE', null, { title: 'Untitled Document' });
    await syncEngine.createOperation(newDocId, user.id, 'INSERT_BLOCK', initialBlockId, {
      blockId: initialBlockId,
      type: 'paragraph',
      content: '',
      order: 0,
    });

    // 5. Open the editor immediately with zero latency
    setActiveDocumentId(newDocId);
  };

  const handleDeleteDocument = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm('Are you sure you want to delete this document from your local cache?')) return;
    await localDB.deleteDocument(id);
    fetchDocuments();
  };

  // Render Loader
  if (loadingUser) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-slate-950 text-slate-100">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-10 w-10 animate-spin text-violet-500" />
          <span className="text-sm font-medium text-slate-400">Restoring auth credentials...</span>
        </div>
      </div>
    );
  }

  // Render Editor Workspace if active
  if (activeDocumentId && user) {
    return (
      <Editor
        documentId={activeDocumentId}
        userId={user.id}
        userName={user.name}
        userEmail={user.email}
        onBackToDashboard={() => {
          setActiveDocumentId(null);
          fetchDocuments();
        }}
      />
    );
  }

  // Render Guest Screen (Auth Forms)
  if (!user) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-slate-950 px-4 py-12 relative overflow-hidden font-sans">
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

  // Render Authenticated Dashboard
  return (
    <div className="min-h-screen w-full bg-slate-950 font-sans text-slate-100 relative overflow-hidden flex flex-col">
      {/* Abstract Glowing background blobs */}
      <div className="absolute top-1/4 left-1/4 h-[400px] w-[400px] rounded-full bg-violet-600/5 blur-[120px] pointer-events-none"></div>
      <div className="absolute bottom-1/4 right-1/4 h-[400px] w-[400px] rounded-full bg-indigo-600/5 blur-[120px] pointer-events-none"></div>

      {/* Main Top Header */}
      <header className="w-full border-b border-slate-900 bg-slate-900/40 backdrop-blur-md h-16 flex items-center justify-between px-8 z-10">
        <div className="flex items-center gap-3">
          <Layers className="h-5 w-5 text-violet-400" />
          <h1 className="text-md font-bold tracking-tight text-slate-100">House of Edtech</h1>
        </div>

        <div className="flex items-center gap-6">
          {/* Connection status */}
          <div className="flex items-center gap-2 rounded-full border border-slate-800 bg-slate-950/80 px-3 py-1 text-xs">
            {isOnline ? (
              <>
                <Wifi className="h-3.5 w-3.5 text-green-400" />
                <span className="text-green-300 font-medium">Online</span>
              </>
            ) : (
              <>
                <WifiOff className="h-3.5 w-3.5 text-orange-400 animate-pulse" />
                <span className="text-orange-300 font-medium">Offline Mode</span>
              </>
            )}
          </div>

          <div className="h-4 w-px bg-slate-800"></div>

          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-400">
              Welcome, <span className="text-slate-200 font-bold">{user.name}</span>
            </span>
            <button
              onClick={handleLogout}
              className="p-2 rounded-lg border border-slate-800 bg-slate-900/60 hover:bg-slate-800 text-slate-400 hover:text-slate-200 transition"
              title="Log out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Dashboard Content Container */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-6 py-12 flex flex-col gap-8 z-10">
        <div className="flex items-center justify-between">
          <div className="flex flex-col gap-1">
            <h2 className="text-2xl font-bold tracking-tight">Your Document Hub</h2>
            <p className="text-xs text-slate-500">
              Create and edit documents locally. They sync automatically when connection resolves.
            </p>
          </div>

          <button
            onClick={handleCreateDocument}
            className="flex items-center gap-2 rounded-lg bg-violet-600 hover:bg-violet-500 transition px-5 py-2.5 text-xs font-semibold shadow-lg shadow-violet-600/10"
          >
            <Plus className="h-4 w-4" />
            New Document
          </button>
        </div>

        {/* Documents Listing Table */}
        <div className="rounded-xl border border-slate-800/80 bg-slate-900/20 backdrop-blur-md overflow-hidden">
          <div className="flex border-b border-slate-800/60 bg-slate-900/40 px-6 py-3 text-xs font-bold uppercase tracking-wider text-slate-500">
            <div className="flex-1">Title</div>
            <div className="w-40 text-center">Your Role</div>
            <div className="w-48 text-center">Last Modified</div>
            <div className="w-20 text-right">Actions</div>
          </div>

          {loadingDocs ? (
            <div className="flex items-center justify-center py-20 gap-3 text-slate-400">
              <Loader2 className="h-5 w-5 animate-spin text-violet-500" />
              <span className="text-xs font-medium">Resolving document databases...</span>
            </div>
          ) : documents.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 gap-4 text-center border-t border-slate-900">
              <FileText className="h-10 w-10 text-slate-700" />
              <div className="flex flex-col gap-1 max-w-sm">
                <span className="text-sm font-semibold text-slate-400">No documents found</span>
                <span className="text-xs text-slate-600 leading-normal">
                  Create a new document to get started. It works instantly, even while offline!
                </span>
              </div>
            </div>
          ) : (
            <div className="flex flex-col divide-y divide-slate-900/60">
              {documents.map((doc) => (
                <div
                  key={doc.id}
                  onClick={() => setActiveDocumentId(doc.id)}
                  className="flex items-center px-6 py-4 text-slate-300 hover:bg-slate-900/30 hover:text-slate-100 transition duration-150 cursor-pointer group"
                >
                  {/* Title */}
                  <div className="flex-1 flex items-center gap-3">
                    <FileText className="h-4.5 w-4.5 text-violet-400 group-hover:text-violet-300 transition" />
                    <span className="font-bold text-sm text-slate-200 group-hover:text-slate-100 transition">
                      {doc.title}
                    </span>
                  </div>

                  {/* Role */}
                  <div className="w-40 text-center flex items-center justify-center">
                    <span className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded tracking-wide border ${
                      doc.role === 'OWNER' ? 'bg-violet-950/40 text-violet-300 border-violet-900/60' :
                      doc.role === 'EDITOR' ? 'bg-emerald-950/40 text-emerald-300 border-emerald-900/60' :
                      doc.role === 'VIEWER' ? 'bg-slate-900 text-slate-400 border-slate-800' :
                      'bg-slate-950 text-indigo-400 border-indigo-900/40' // LOCAL_CACHE
                    }`}>
                      {doc.role}
                    </span>
                  </div>

                  {/* Last Modified */}
                  <div className="w-48 text-center text-xs text-slate-500 font-medium">
                    {new Date(doc.updatedAt).toLocaleString()}
                  </div>

                  {/* Actions */}
                  <div className="w-20 text-right">
                    <button
                      onClick={(e) => handleDeleteDocument(doc.id, e)}
                      className="p-1.5 rounded hover:bg-slate-800 text-slate-600 hover:text-red-400 transition"
                      title="Remove document from local cache"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

// Inline custom helper for Trash2 icon since we didn't export it separately in Lucide imports
function Trash2({ className }: { className?: string }) {
  return (
    <svg 
      xmlns="http://www.w3.org/2000/svg" 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke="currentColor" 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round" 
      className={className}
    >
      <path d="M3 6h18"/>
      <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/>
      <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>
      <line x1="10" x2="10" y1="11" y2="17"/>
      <line x1="14" x2="14" y1="11" y2="17"/>
    </svg>
  );
}

interface DocumentState {
  title: string;
  titleUpdatedAt: number;
  blocks: Record<string, any>;
  tombstones: Record<string, number>;
}
