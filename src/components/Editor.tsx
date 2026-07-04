'use client';

import React, { useState, useEffect, useRef } from 'react';
import { localDB, LocalDocument } from '@/lib/client/db';
import { syncEngine } from '@/lib/client/syncEngine';
import { Block, DocumentState, getSortedBlocks } from '@/lib/shared/editorState';
import { 
  ArrowUp, 
  ArrowDown, 
  Trash2, 
  Plus, 
  FileText, 
  Wifi, 
  WifiOff, 
  Loader2, 
  UserPlus, 
  Clock, 
  LogOut, 
  ChevronRight,
  Shield,
  FileCheck
} from 'lucide-react';

interface EditorProps {
  documentId: string;
  userId: string;
  userName: string;
  userEmail: string;
  onBackToDashboard: () => void;
}

export default function Editor({
  documentId,
  userId,
  userName,
  userEmail,
  onBackToDashboard,
}: EditorProps) {
  const [docState, setDocState] = useState<DocumentState | null>(null);
  const [role, setRole] = useState<'OWNER' | 'EDITOR' | 'VIEWER'>('EDITOR');
  const [isOnline, setIsOnline] = useState(syncEngine.isOnline());
  const [syncStatus, setSyncStatus] = useState<'synced' | 'syncing' | 'offline'>('synced');
  const [loading, setLoading] = useState(true);
  const [collaborators, setCollaborators] = useState<any[]>([]);

  // Share Modal State
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareEmail, setShareEmail] = useState('');
  const [shareRole, setShareRole] = useState<'EDITOR' | 'VIEWER'>('EDITOR');
  const [shareError, setShareError] = useState('');
  const [shareSuccess, setShareSuccess] = useState('');

  // Version Timeline Sidebar State
  const [showVersions, setShowVersions] = useState(false);
  const [versions, setVersions] = useState<any[]>([]);
  const [versionLoading, setVersionLoading] = useState(false);

  // Keep a local copy of block content during rapid typing to prevent re-render lags
  const [typedContents, setTypedContents] = useState<Record<string, string>>({});
  const typingTimeoutRef = useRef<Record<string, NodeJS.Timeout>>({});
  const blockRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  // 1. Fetch document and setup sync logic
  useEffect(() => {
    let active = true;

    async function loadDocument() {
      // Fetch collaborator role from server first if possible
      try {
        const roleRes = await fetch(`/api/docs/role?documentId=${documentId}`);
        if (roleRes.ok) {
          const roleData = await roleRes.json();
          if (active) setRole(roleData.role);
        }
      } catch (e) {
        console.error('Could not fetch online role, defaulting to EDITOR/IndexedDB cached role', e);
      }

      // Load from IndexedDB local cache (Local-First!)
      let cached = await localDB.getDocument(documentId);
      if (!cached) {
        // Document not cached locally yet
        const placeholderState: DocumentState = {
          title: 'Untitled Document',
          titleUpdatedAt: 0,
          blocks: {},
          tombstones: {},
        };
        cached = {
          id: documentId,
          title: 'Untitled Document',
          content: JSON.stringify(placeholderState),
          lastLamport: 0,
          updatedAt: Date.now(),
        };
        await localDB.saveDocument(cached);
      }

      if (active) {
        const parsedState = JSON.parse(cached.content) as DocumentState;
        setDocState(parsedState);

        // Pre-fill block inputs local state
        const initialTyped: Record<string, string> = {};
        Object.entries(parsedState.blocks).forEach(([bid, b]) => {
          initialTyped[bid] = b.content;
        });
        setTypedContents(initialTyped);
        setLoading(false);
      }

      // Trigger background sync
      setSyncStatus('syncing');
      const success = await syncEngine.syncDocument(documentId);
      if (active) {
        setSyncStatus(syncEngine.isOnline() ? 'synced' : 'offline');
        fetchCollaborators();
      }
    }

    loadDocument();

    // Subscribe to changes from the syncEngine (triggered on manual edits or background fetches)
    const unsubscribe = syncEngine.subscribe((updatedId) => {
      if (updatedId === documentId && active) {
        localDB.getDocument(documentId).then((cached) => {
          if (cached && active) {
            const parsed = JSON.parse(cached.content) as DocumentState;
            setDocState(parsed);
            // Re-sync local inputs with compiled state, but don't overwrite if client is currently typing on that block
            setTypedContents((prev) => {
              const updated = { ...prev };
              Object.entries(parsed.blocks).forEach(([bid, b]) => {
                if (!typingTimeoutRef.current[bid]) {
                  updated[bid] = b.content;
                }
              });
              return updated;
            });
            setSyncStatus(syncEngine.isOnline() ? 'synced' : 'offline');
          }
        });
      }
    });

    const handleOnline = () => {
      setIsOnline(true);
      setSyncStatus('syncing');
      syncEngine.syncDocument(documentId).then(() => {
        setSyncStatus('synced');
        fetchCollaborators();
      });
    };

    const handleOffline = () => {
      setIsOnline(false);
      setSyncStatus('offline');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      // Clean up typing timeouts
      Object.values(typingTimeoutRef.current).forEach(clearTimeout);
    };
  }, [documentId]);

  const fetchCollaborators = async () => {
    try {
      const res = await fetch(`/api/docs/collaborators?documentId=${documentId}`);
      if (res.ok) {
        const data = await res.json();
        setCollaborators(data.collaborators);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const fetchVersions = async () => {
    setVersionLoading(true);
    try {
      const res = await fetch(`/api/docs/versions?documentId=${documentId}`);
      if (res.ok) {
        const data = await res.json();
        setVersions(data.snapshots);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setVersionLoading(false);
    }
  };

  // Trigger Version History sidebar
  const toggleVersions = () => {
    const next = !showVersions;
    setShowVersions(next);
    if (next) {
      fetchVersions();
    }
  };

  // Helper to dynamically adjust textarea height
  const adjustTextAreaHeight = (textarea: HTMLTextAreaElement | null) => {
    if (!textarea) return;
    textarea.style.height = '0px';
    textarea.style.height = `${textarea.scrollHeight}px`;
  };

  // 2. Editor Actions (Only allowed if EDITOR or OWNER)
  const isReadOnly = role === 'VIEWER';

  // Edit Title
  const handleTitleChange = async (newTitle: string) => {
    if (isReadOnly || !docState) return;

    // Optimistically update React State
    setDocState((prev) => {
      if (!prev) return null;
      return { ...prev, title: newTitle };
    });

    // Record local sync mutation operation
    await syncEngine.createOperation(documentId, userId, 'UPDATE_TITLE', null, { title: newTitle });
  };

  // Debounced typing handler for Block updates to prevent database locks & interface lags
  const handleBlockContentChange = (blockId: string, content: string) => {
    if (isReadOnly || !docState) return;

    // 1. Instantly update character states locally (no delay)
    setTypedContents((prev) => ({ ...prev, [blockId]: content }));

    // 2. Clear previous debounces
    if (typingTimeoutRef.current[blockId]) {
      clearTimeout(typingTimeoutRef.current[blockId]);
    }

    // 3. Debounce operations save by 500ms
    setSyncStatus('syncing');
    typingTimeoutRef.current[blockId] = setTimeout(async () => {
      delete typingTimeoutRef.current[blockId];
      await syncEngine.createOperation(documentId, userId, 'UPDATE_BLOCK', blockId, { blockId, content });
      setSyncStatus(syncEngine.isOnline() ? 'synced' : 'offline');
    }, 500);
  };

  // Insert a new block below another block
  const handleInsertBlock = async (afterBlockId: string | null, type: Block['type'] = 'paragraph') => {
    if (isReadOnly || !docState) return;

    const sorted = getSortedBlocks(docState);
    const newBlockId = 'block_' + Math.random().toString(36).substring(2, 11);

    let newOrder = 0;
    if (afterBlockId === null) {
      // Insert at the absolute top
      newOrder = sorted.length > 0 ? sorted[0].order - 1 : 0;
    } else {
      const idx = sorted.findIndex((b) => b.id === afterBlockId);
      if (idx === -1) {
        newOrder = sorted.length > 0 ? sorted[sorted.length - 1].order + 1 : 0;
      } else if (idx === sorted.length - 1) {
        // Inserting at the end
        newOrder = sorted[idx].order + 1;
      } else {
        // Fractional indexing: insert between this block and the next block
        newOrder = (sorted[idx].order + sorted[idx + 1].order) / 2;
      }
    }

    // Create block payload
    const payload = {
      blockId: newBlockId,
      type,
      content: '',
      order: newOrder,
    };

    // Initialize local input content tracker
    setTypedContents((prev) => ({ ...prev, [newBlockId]: '' }));

    // Save operation immediately
    await syncEngine.createOperation(documentId, userId, 'INSERT_BLOCK', newBlockId, payload);

    // Focus newly created block on next render
    setTimeout(() => {
      const textarea = blockRefs.current[newBlockId];
      if (textarea) {
        textarea.focus();
        adjustTextAreaHeight(textarea);
      }
    }, 50);
  };

  // Delete Block
  const handleDeleteBlock = async (blockId: string) => {
    if (isReadOnly || !docState) return;

    // Check if it's the last block (keep at least one)
    const sorted = getSortedBlocks(docState);
    if (sorted.length <= 1) {
      // Just clear content instead of deleting last block
      handleBlockContentChange(blockId, '');
      return;
    }

    // Delete typing reference
    if (typingTimeoutRef.current[blockId]) {
      clearTimeout(typingTimeoutRef.current[blockId]);
      delete typingTimeoutRef.current[blockId];
    }
    setTypedContents((prev) => {
      const copy = { ...prev };
      delete copy[blockId];
      return copy;
    });

    // Save delete operation immediately
    await syncEngine.createOperation(documentId, userId, 'DELETE_BLOCK', blockId, { blockId });

    // Focus previous block
    const idx = sorted.findIndex((b) => b.id === blockId);
    const focusIdx = idx > 0 ? idx - 1 : 1;
    const focusTarget = sorted[focusIdx];
    if (focusTarget) {
      setTimeout(() => {
        blockRefs.current[focusTarget.id]?.focus();
      }, 50);
    }
  };

  // Move Block Up / Down
  const handleMoveBlock = async (blockId: string, direction: 'up' | 'down') => {
    if (isReadOnly || !docState) return;

    const sorted = getSortedBlocks(docState);
    const idx = sorted.findIndex((b) => b.id === blockId);
    if (idx === -1) return;

    if (direction === 'up' && idx === 0) return; // Already at the top
    if (direction === 'down' && idx === sorted.length - 1) return; // Already at bottom

    let newOrder = 0;
    if (direction === 'up') {
      const targetIdx = idx - 1;
      if (targetIdx === 0) {
        // Move to top: new order is less than current top
        newOrder = sorted[0].order - 1;
      } else {
        // Insert between targetIdx-1 and targetIdx
        newOrder = (sorted[targetIdx - 1].order + sorted[targetIdx].order) / 2;
      }
    } else {
      const targetIdx = idx + 1;
      if (targetIdx === sorted.length - 1) {
        // Move to bottom: new order is greater than current bottom
        newOrder = sorted[sorted.length - 1].order + 1;
      } else {
        // Insert between targetIdx and targetIdx+1
        newOrder = (sorted[targetIdx].order + sorted[targetIdx + 1].order) / 2;
      }
    }

    // Trigger MOVE_BLOCK operation
    await syncEngine.createOperation(documentId, userId, 'MOVE_BLOCK', blockId, { blockId, order: newOrder });
  };

  // Change block layout type
  const handleChangeBlockType = async (blockId: string, type: Block['type']) => {
    if (isReadOnly || !docState) return;

    const block = docState.blocks[blockId];
    if (!block) return;

    const payload = {
      blockId,
      type,
      content: typedContents[blockId] || '',
      order: block.order,
    };

    await syncEngine.createOperation(documentId, userId, 'INSERT_BLOCK', blockId, payload);
  };

  // Keyboard navigation & events
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>, blockId: string) => {
    if (isReadOnly || !docState) return;

    const sorted = getSortedBlocks(docState);
    const idx = sorted.findIndex((b) => b.id === blockId);

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      // Insert new block below this block
      handleInsertBlock(blockId, 'paragraph');
    } else if (e.key === 'Backspace' && typedContents[blockId] === '') {
      e.preventDefault();
      // Delete block if it's empty
      handleDeleteBlock(blockId);
    } else if (e.key === 'ArrowUp') {
      if (idx > 0) {
        e.preventDefault();
        blockRefs.current[sorted[idx - 1].id]?.focus();
      }
    } else if (e.key === 'ArrowDown') {
      if (idx < sorted.length - 1) {
        e.preventDefault();
        blockRefs.current[sorted[idx + 1].id]?.focus();
      }
    }
  };

  // 3. Document Sharing Collaborators
  const handleAddCollaborator = async (e: React.FormEvent) => {
    e.preventDefault();
    setShareError('');
    setShareSuccess('');

    if (!shareEmail.trim()) {
      setShareError('Email address is required');
      return;
    }

    try {
      const res = await fetch('/api/docs/collaborators', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId,
          email: shareEmail.trim(),
          role: shareRole,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to add collaborator');
      }

      setShareSuccess(`Successfully shared with ${shareEmail}`);
      setShareEmail('');
      fetchCollaborators();
    } catch (err: any) {
      setShareError(err.message);
    }
  };

  // 4. Time Travel / Snapshot versioning
  const handleCreateSnapshot = async () => {
    if (isReadOnly || !docState) return;
    
    const snapshotName = prompt('Enter a name for this snapshot (e.g., "Draft v1", "Review version"):');
    if (snapshotName === null) return; // cancelled

    try {
      const res = await fetch('/api/docs/versions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId,
          name: snapshotName || `Version at ${new Date().toLocaleTimeString()}`,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to create snapshot');
      }

      alert('Document version snapshot saved successfully!');
      if (showVersions) {
        fetchVersions();
      }
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleRestoreVersion = async (version: any) => {
    if (role !== 'OWNER' && role !== 'EDITOR') {
      alert('Only Owners and Editors can restore historical versions');
      return;
    }

    const confirmRestore = confirm(
      `Are you sure you want to restore the document to "${version.name}"? This will overwrite the current content for all users.`
    );
    if (!confirmRestore) return;

    try {
      const res = await fetch(`/api/docs/versions/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId,
          versionSnapshotId: version.id,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to restore snapshot');
      }

      alert('Document successfully restored!');
      // Force trigger synchronization to pull in restored state
      await syncEngine.syncDocument(documentId);
    } catch (err: any) {
      alert(err.message);
    }
  };

  // Render components loading
  if (loading) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-slate-950 text-slate-100">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-10 w-10 animate-spin text-violet-500" />
          <span className="text-sm font-medium text-slate-400">Loading local cached database...</span>
        </div>
      </div>
    );
  }

  const sortedBlocks = docState ? getSortedBlocks(docState) : [];

  return (
    <div className="flex h-screen w-full overflow-hidden bg-slate-950 font-sans text-slate-100">
      {/* Editor Body */}
      <div className="flex flex-1 flex-col overflow-hidden relative">
        {/* Header bar */}
        <header className="flex h-16 w-full items-center justify-between border-b border-slate-800 bg-slate-900/60 backdrop-blur-md px-6 z-20">
          <div className="flex items-center gap-4">
            <button
              onClick={onBackToDashboard}
              className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-1.5 text-xs font-semibold text-slate-300 hover:bg-slate-700 transition"
            >
              <LogOut className="h-3.5 w-3.5 rotate-180" />
              Back
            </button>
            
            <div className="h-4 w-px bg-slate-700"></div>

            <div className="flex items-center gap-2 text-slate-400">
              <Shield className="h-4 w-4 text-violet-400" />
              <span className="text-xs uppercase tracking-wider font-semibold">
                Role: <span className="text-slate-200 font-bold">{role}</span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-4">
            {/* Sync Badge */}
            <div className="flex items-center gap-2 rounded-full bg-slate-800 border border-slate-700/60 px-3 py-1 text-xs">
              {syncStatus === 'offline' ? (
                <>
                  <WifiOff className="h-3.5 w-3.5 text-orange-400 animate-pulse" />
                  <span className="text-orange-300 font-medium">Offline (Sync Pending)</span>
                </>
              ) : syncStatus === 'syncing' ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 text-violet-400 animate-spin" />
                  <span className="text-violet-300 font-medium">Synchronizing...</span>
                </>
              ) : (
                <>
                  <Wifi className="h-3.5 w-3.5 text-green-400" />
                  <span className="text-green-300 font-medium">Synced</span>
                </>
              )}
            </div>

            {/* Action buttons */}
            <button
              onClick={() => setShowShareModal(true)}
              className="flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold hover:bg-violet-500 transition"
            >
              <UserPlus className="h-4 w-4" />
              Share
            </button>

            <button
              onClick={toggleVersions}
              className={`flex items-center gap-2 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-semibold hover:bg-slate-800 transition ${
                showVersions ? 'bg-slate-800 border-violet-500 text-violet-300' : 'bg-slate-900 text-slate-300'
              }`}
            >
              <Clock className="h-4 w-4" />
              History
            </button>
            
            {!isReadOnly && (
              <button
                onClick={handleCreateSnapshot}
                className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs font-semibold hover:bg-slate-900 transition text-slate-300"
              >
                <FileCheck className="h-4 w-4 text-emerald-400" />
                Snapshot
              </button>
            )}
          </div>
        </header>

        {/* Text workspace panel */}
        <div className="flex-1 overflow-y-auto px-6 py-12 flex justify-center">
          <div className="w-full max-w-3xl flex flex-col gap-6">
            {/* Title field */}
            <input
              type="text"
              value={docState?.title || ''}
              disabled={isReadOnly}
              onChange={(e) => handleTitleChange(e.target.value)}
              placeholder="Untitled Document"
              className="w-full border-none bg-transparent text-4xl font-extrabold focus:outline-none focus:ring-0 placeholder-slate-700 text-slate-100 disabled:opacity-80"
            />

            <div className="h-px w-full bg-slate-800/70 my-2"></div>

            {/* Blocks container */}
            <div className="flex flex-col gap-3 min-h-[500px]">
              {sortedBlocks.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-48 border border-dashed border-slate-800 rounded-xl text-slate-500 text-sm gap-2">
                  <span>This document is completely empty.</span>
                  {!isReadOnly && (
                    <button
                      onClick={() => handleInsertBlock(null, 'paragraph')}
                      className="flex items-center gap-1.5 text-violet-400 hover:text-violet-300 transition font-semibold"
                    >
                      <Plus className="h-4 w-4" /> Add your first block
                    </button>
                  )}
                </div>
              ) : (
                sortedBlocks.map((block) => {
                  const contentValue = typedContents[block.id] !== undefined ? typedContents[block.id] : block.content;

                  return (
                    <div 
                      key={block.id} 
                      className="group flex items-start gap-3 relative rounded-lg hover:bg-slate-900/30 p-1.5 transition duration-150"
                    >
                      {/* Left actions handle (visible on hover, hidden if Viewer) */}
                      {!isReadOnly && (
                        <div className="absolute -left-12 top-2.5 opacity-0 group-hover:opacity-100 transition-opacity duration-150 flex items-center gap-1.5">
                          <button
                            onClick={() => handleMoveBlock(block.id, 'up')}
                            className="p-1 text-slate-500 hover:text-slate-300 rounded hover:bg-slate-800 transition"
                            title="Move Block Up"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <button
                            onClick={() => handleMoveBlock(block.id, 'down')}
                            className="p-1 text-slate-500 hover:text-slate-300 rounded hover:bg-slate-800 transition"
                            title="Move Block Down"
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                          <button
                            onClick={() => handleDeleteBlock(block.id)}
                            className="p-1 text-slate-500 hover:text-red-400 rounded hover:bg-slate-800 transition"
                            title="Delete Block"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      )}

                      {/* Layout Type indicator / changer */}
                      <div className="flex items-center h-8">
                        {!isReadOnly ? (
                          <select
                            value={block.type}
                            onChange={(e) => handleChangeBlockType(block.id, e.target.value as any)}
                            className="text-[10px] font-bold bg-slate-900 border border-slate-700 text-slate-400 rounded px-1.5 py-0.5 focus:outline-none focus:border-violet-500 tracking-wider cursor-pointer uppercase transition hover:text-slate-200"
                          >
                            <option value="paragraph">P</option>
                            <option value="heading1">H1</option>
                            <option value="heading2">H2</option>
                            <option value="list">LIST</option>
                            <option value="code">CODE</option>
                          </select>
                        ) : (
                          <span className="text-[10px] font-bold text-slate-600 tracking-wider select-none uppercase px-1">
                            {block.type === 'paragraph' ? 'P' : block.type === 'list' ? 'LI' : block.type}
                          </span>
                        )}
                      </div>

                      {/* Text Input area based on Layout Type */}
                      <div className="flex-1 flex items-start min-h-[32px]">
                        {block.type === 'list' && (
                          <div className="h-8 flex items-center pr-2.5">
                            <span className="h-1.5 w-1.5 rounded-full bg-violet-400"></span>
                          </div>
                        )}

                        <textarea
                          ref={(el) => {
                            blockRefs.current[block.id] = el;
                            adjustTextAreaHeight(el);
                          }}
                          value={contentValue}
                          disabled={isReadOnly}
                          onKeyDown={(e) => handleKeyDown(e, block.id)}
                          onChange={(e) => {
                            handleBlockContentChange(block.id, e.target.value);
                            adjustTextAreaHeight(e.target);
                          }}
                          rows={1}
                          placeholder={
                            block.type === 'heading1' 
                              ? 'Heading 1' 
                              : block.type === 'heading2' 
                              ? 'Heading 2' 
                              : block.type === 'code'
                              ? 'Write code here...'
                              : 'Type something...'
                          }
                          className={`w-full bg-transparent border-none resize-none focus:outline-none focus:ring-0 p-0 text-slate-200 placeholder-slate-800 leading-relaxed disabled:opacity-90 ${
                            block.type === 'heading1'
                              ? 'text-2xl font-bold py-0.5 text-slate-100'
                              : block.type === 'heading2'
                              ? 'text-xl font-semibold py-0.5 text-slate-200'
                              : block.type === 'code'
                              ? 'font-mono text-xs bg-slate-900 border border-slate-800/80 rounded-lg p-3 text-emerald-400 overflow-x-auto min-h-[64px]'
                              : 'text-base font-normal py-0.5'
                          }`}
                        />
                      </div>
                      
                      {/* Plus button to add next block (visible on hover, hidden if Viewer) */}
                      {!isReadOnly && (
                        <button
                          onClick={() => handleInsertBlock(block.id, 'paragraph')}
                          className="opacity-0 group-hover:opacity-100 p-1 text-slate-600 hover:text-violet-400 rounded-full hover:bg-slate-800 transition absolute -right-8 top-1.5"
                          title="Add Block Below"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Sharing Collaborators Modal */}
      {showShareModal && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl animate-in fade-in zoom-in duration-200">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-100">Document Sharing</h3>
              <button 
                onClick={() => {
                  setShowShareModal(false);
                  setShareError('');
                  setShareSuccess('');
                }}
                className="text-slate-400 hover:text-slate-100 text-sm"
              >
                Close
              </button>
            </div>

            <form onSubmit={handleAddCollaborator} className="flex flex-col gap-3.5">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-400 tracking-wider mb-1.5">
                  User Email Address
                </label>
                <input
                  type="email"
                  value={shareEmail}
                  onChange={(e) => setShareEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-slate-200 placeholder-slate-700 focus:border-violet-500 focus:outline-none transition"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-400 tracking-wider mb-1.5">
                  Assigned Permission Role
                </label>
                <div className="flex gap-4">
                  <label className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
                    <input
                      type="radio"
                      name="shareRole"
                      checked={shareRole === 'EDITOR'}
                      onChange={() => setShareRole('EDITOR')}
                      className="accent-violet-500"
                    />
                    Editor (Read & Write)
                  </label>
                  <label className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
                    <input
                      type="radio"
                      name="shareRole"
                      checked={shareRole === 'VIEWER'}
                      onChange={() => setShareRole('VIEWER')}
                      className="accent-violet-500"
                    />
                    Viewer (Read Only)
                  </label>
                </div>
              </div>

              {shareError && <p className="text-xs text-red-400 font-semibold">{shareError}</p>}
              {shareSuccess && <p className="text-xs text-green-400 font-semibold">{shareSuccess}</p>}

              <button
                type="submit"
                className="w-full rounded-lg bg-violet-600 py-2.5 text-sm font-semibold hover:bg-violet-500 transition mt-2"
              >
                Grant Document Access
              </button>
            </form>

            <div className="h-px w-full bg-slate-800 my-6"></div>

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">Active Collaborators</h4>
              <div className="flex flex-col gap-2 max-h-48 overflow-y-auto pr-1">
                {collaborators.map((c) => (
                  <div key={c.id} className="flex items-center justify-between rounded-lg bg-slate-950/60 p-3.5 border border-slate-800/40">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-sm font-bold text-slate-200">{c.user.name}</span>
                      <span className="text-xs text-slate-500">{c.user.email}</span>
                    </div>
                    <span className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded tracking-wide ${
                      c.role === 'OWNER' ? 'bg-violet-950/80 text-violet-300 border border-violet-800' :
                      c.role === 'EDITOR' ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-800' :
                      'bg-slate-800 text-slate-400'
                    }`}>
                      {c.role}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Historical Versions Sidebar */}
      {showVersions && (
        <div className="w-80 border-l border-slate-800 bg-slate-900/90 backdrop-blur-md p-6 flex flex-col h-full z-10 animate-in slide-in-from-right duration-200">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-2">
              <Clock className="h-5 w-5 text-violet-400" />
              <h3 className="font-bold text-slate-100">Version History</h3>
            </div>
            <button 
              onClick={() => setShowVersions(false)}
              className="text-slate-500 hover:text-slate-200 text-xs font-semibold"
            >
              Close
            </button>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed mb-4">
            Click any version snapshot below to view timestamps and restore the state back in time.
          </p>

          <div className="flex-1 overflow-y-auto pr-1 flex flex-col gap-3">
            {versionLoading ? (
              <div className="flex flex-col items-center justify-center py-12 gap-3 text-slate-500">
                <Loader2 className="h-6 w-6 animate-spin text-violet-500" />
                <span className="text-xs">Fetching version logs...</span>
              </div>
            ) : versions.length === 0 ? (
              <div className="text-center py-12 border border-dashed border-slate-800 rounded-xl text-slate-500 text-xs">
                No snapshots captured yet.
              </div>
            ) : (
              versions.map((ver) => (
                <div 
                  key={ver.id}
                  className="rounded-lg border border-slate-800 bg-slate-950 hover:border-violet-500/50 p-4 transition group flex flex-col gap-2"
                >
                  <div className="flex items-start justify-between">
                    <span className="font-semibold text-sm text-slate-200 group-hover:text-violet-300 transition break-all pr-1">
                      {ver.name}
                    </span>
                    <span className="text-[10px] font-bold text-violet-400 uppercase select-none tracking-wide bg-violet-950/30 px-1.5 py-0.5 rounded">
                      v{ver.versionNumber}
                    </span>
                  </div>

                  <div className="flex flex-col gap-0.5 text-[10px] text-slate-500">
                    <span>Created by: {ver.createdBy.name}</span>
                    <span>Date: {new Date(ver.createdAt).toLocaleString()}</span>
                  </div>

                  <button
                    onClick={() => handleRestoreVersion(ver)}
                    className="w-full text-center py-1.5 rounded bg-violet-600/20 hover:bg-violet-600 text-violet-300 hover:text-white transition text-xs font-semibold mt-1"
                  >
                    Restore Snapshot
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
