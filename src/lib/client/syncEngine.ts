import { localDB, LocalDocument, LocalOperation } from './db';

import { Block, DocumentState, compileDocumentState } from '@/lib/shared/editorState';

type SyncListener = (documentId: string) => void;

class ClientSyncEngine {
  private listeners = new Set<SyncListener>();
  private activeSyncing = new Set<string>(); // Keep track of document IDs currently syncing to prevent overlap
  private isOnlineStatus: boolean = typeof window !== 'undefined' ? window.navigator.onLine : true;

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.isOnlineStatus = true;
        this.syncAllPending();
      });
      window.addEventListener('offline', () => {
        this.isOnlineStatus = false;
      });
    }
  }

  subscribe(listener: SyncListener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(documentId: string) {
    this.listeners.forEach((l) => l(documentId));
  }

  isOnline(): boolean {
    return this.isOnlineStatus;
  }

  // Generate a client-side transaction ID
  private generateClientId(): string {
    if (typeof window !== 'undefined') {
      let cId = localStorage.getItem('editor_client_id');
      if (!cId) {
        cId = 'client_' + Math.random().toString(36).substring(2, 11);
        localStorage.setItem('editor_client_id', cId);
      }
      return cId;
    }
    return 'server';
  }

  // Create and queue a mutation locally
  async createOperation(
    documentId: string,
    userId: string,
    type: LocalOperation['type'],
    blockId: string | null,
    payloadData: any
  ): Promise<void> {
    const clientId = this.generateClientId();
    
    // Get current local cached state
    const cachedDoc = await localDB.getDocument(documentId);
    if (!cachedDoc) return;

    // Increment Lamport logical clock
    const nextLamport = cachedDoc.lastLamport + 1;

    const op: Omit<LocalOperation, 'id'> = {
      documentId,
      clientId,
      operationId: blockId || 'title_op_' + Date.now(),
      type,
      blockId,
      payload: JSON.stringify(payloadData),
      lamportTimestamp: nextLamport,
      userId,
      createdAt: Date.now(),
    };

    // 1. Queue operation locally in IndexedDB
    await localDB.addPendingOperation(op);

    // 2. Apply locally to update document cache immediately (Optimistic rendering)
    const currentState: DocumentState = JSON.parse(cachedDoc.content);
    const updatedState = compileDocumentState(currentState, [op]);

    const updatedDoc: LocalDocument = {
      id: documentId,
      title: updatedState.title,
      content: JSON.stringify(updatedState),
      lastLamport: nextLamport,
      updatedAt: Date.now(),
    };

    await localDB.saveDocument(updatedDoc);
    
    // 3. Notify UI
    this.notify(documentId);

    // 4. Try background synchronization (async)
    this.syncDocument(documentId).catch(console.error);
  }

  // Sync a single document
  async syncDocument(documentId: string): Promise<boolean> {
    if (!this.isOnlineStatus || this.activeSyncing.has(documentId)) {
      return false;
    }

    this.activeSyncing.add(documentId);
    try {
      // 1. Fetch pending local operations
      const pendingOps = await localDB.getPendingOperations(documentId);
      const lastSeenLamport = await localDB.getServerLamport(documentId);

      // 2. POST to sync API route
      const response = await fetch(`/api/docs/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId,
          lastSeenLamport,
          operations: pendingOps,
        }),
      });

      if (!response.ok) {
        throw new Error(`Sync API failed: ${response.statusText}`);
      }

      const data = await response.json();
      const { newServerOperations, serverLastLamport } = data;

      // 3. Resolve state: Apply new server operations to our local cache
      const cachedDoc = await localDB.getDocument(documentId);
      if (cachedDoc) {
        const currentState: DocumentState = JSON.parse(cachedDoc.content);
        
        // Merge server operations into current state
        const updatedState = compileDocumentState(currentState, newServerOperations);
        
        // Determine final local Lamport clock (highest of all applied changes)
        let finalLamport = Math.max(cachedDoc.lastLamport, serverLastLamport);
        for (const op of newServerOperations) {
          finalLamport = Math.max(finalLamport, op.lamportTimestamp);
        }

        const updatedDoc: LocalDocument = {
          id: documentId,
          title: updatedState.title,
          content: JSON.stringify(updatedState),
          lastLamport: finalLamport,
          updatedAt: Date.now(),
        };

        await localDB.saveDocument(updatedDoc);
      }

      // 4. Clean up IndexedDB queue
      if (pendingOps.length > 0) {
        const pendingIds = pendingOps.map((op) => op.id).filter((id): id is number => id !== undefined);
        await localDB.deletePendingOperations(pendingIds);
      }

      // 5. Update last seen server Lamport clock
      await localDB.setServerLamport(documentId, serverLastLamport);
      
      // 6. Notify UI of clean merge
      this.notify(documentId);
      return true;
    } catch (err) {
      console.error('Failed to synchronize document:', documentId, err);
      return false;
    } finally {
      this.activeSyncing.delete(documentId);
    }
  }

  // Trigger sync for all cached documents with pending operations
  async syncAllPending(): Promise<void> {
    if (!this.isOnlineStatus) return;
    const documents = await localDB.getAllDocuments();
    for (const doc of documents) {
      const pending = await localDB.getPendingOperations(doc.id);
      if (pending.length > 0) {
        await this.syncDocument(doc.id);
      }
    }
  }
}

export const syncEngine = new ClientSyncEngine();
