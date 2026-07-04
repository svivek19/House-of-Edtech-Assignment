export interface LocalDocument {
  id: string;
  title: string;
  content: string; // JSON string of blocks: Array<Block>
  lastLamport: number;
  updatedAt: number;
}

export interface LocalOperation {
  id?: number; // Auto-incrementing key for local queue order
  documentId: string;
  clientId: string;
  operationId: string; // Unique block ID or operation identity
  type: 'INSERT_BLOCK' | 'UPDATE_BLOCK' | 'DELETE_BLOCK' | 'MOVE_BLOCK' | 'UPDATE_TITLE';
  blockId: string | null;
  payload: string; // JSON string containing mutation data
  lamportTimestamp: number;
  userId: string;
  createdAt: number;
}

const DB_NAME = 'DocEditorLocalDB';
const DB_VERSION = 1;

export class DocEditorDB {
  private db: IDBDatabase | null = null;

  async open(): Promise<IDBDatabase> {
    if (this.db) return this.db;

    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onerror = () => {
        reject(request.error);
      };

      request.onsuccess = () => {
        this.db = request.result;
        resolve(request.result);
      };

      request.onupgradeneeded = () => {
        const db = request.result;
        // Documents cache
        if (!db.objectStoreNames.contains('documents')) {
          db.createObjectStore('documents', { keyPath: 'id' });
        }
        // Pending queue for offline operations
        if (!db.objectStoreNames.contains('sync_queue')) {
          const queueStore = db.createObjectStore('sync_queue', { keyPath: 'id', autoIncrement: true });
          queueStore.createIndex('documentId', 'documentId', { unique: false });
        }
        // Highest processed server Lamport timestamp
        if (!db.objectStoreNames.contains('server_lamport')) {
          db.createObjectStore('server_lamport', { keyPath: 'documentId' });
        }
      };
    });
  }

  // --- Document Cache Operations ---
  async getDocument(id: string): Promise<LocalDocument | null> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('documents', 'readonly');
      const store = tx.objectStore('documents');
      const request = store.get(id);

      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  }

  async getAllDocuments(): Promise<LocalDocument[]> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('documents', 'readonly');
      const store = tx.objectStore('documents');
      const request = store.getAll();

      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  }

  async saveDocument(doc: LocalDocument): Promise<void> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('documents', 'readwrite');
      const store = tx.objectStore('documents');
      const request = store.put(doc);

      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  async deleteDocument(id: string): Promise<void> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['documents', 'sync_queue', 'server_lamport'], 'readwrite');
      
      tx.objectStore('documents').delete(id);
      tx.objectStore('server_lamport').delete(id);

      const queueStore = tx.objectStore('sync_queue');
      const index = queueStore.index('documentId');
      const request = index.openCursor(IDBKeyRange.only(id));
      request.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // --- Queue Operations ---
  async addPendingOperation(op: Omit<LocalOperation, 'id'>): Promise<number> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('sync_queue', 'readwrite');
      const store = tx.objectStore('sync_queue');
      const request = store.add(op);

      request.onsuccess = () => resolve(request.result as number);
      request.onerror = () => reject(request.error);
    });
  }

  async getPendingOperations(documentId: string): Promise<LocalOperation[]> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('sync_queue', 'readonly');
      const store = tx.objectStore('sync_queue');
      const index = store.index('documentId');
      const request = index.getAll(IDBKeyRange.only(documentId));

      request.onsuccess = () => {
        const ops = request.result as LocalOperation[];
        ops.sort((a, b) => (a.id || 0) - (b.id || 0));
        resolve(ops);
      };
      request.onerror = () => reject(request.error);
    });
  }

  async deletePendingOperations(ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('sync_queue', 'readwrite');
      const store = tx.objectStore('sync_queue');

      for (const id of ids) {
        store.delete(id);
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // --- Server Lamport Tracker ---
  async getServerLamport(documentId: string): Promise<number> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('server_lamport', 'readonly');
      const store = tx.objectStore('server_lamport');
      const request = store.get(documentId);

      request.onsuccess = () => {
        resolve(request.result ? request.result.lastSyncedLamport : 0);
      };
      request.onerror = () => reject(request.error);
    });
  }

  async setServerLamport(documentId: string, lastSyncedLamport: number): Promise<void> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('server_lamport', 'readwrite');
      const store = tx.objectStore('server_lamport');
      const request = store.put({ documentId, lastSyncedLamport });

      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }
}

export const localDB = new DocEditorDB();
