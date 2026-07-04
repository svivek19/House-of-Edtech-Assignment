export interface Block {
  id: string;
  type: 'paragraph' | 'heading1' | 'heading2' | 'list' | 'code';
  content: string;
  order: number;
  updatedAt: number; // Lamport timestamp of last change
}

export interface DocumentState {
  title: string;
  titleUpdatedAt: number;
  blocks: Record<string, Block>;
  tombstones: Record<string, number>; // blockId -> deletedAt Lamport timestamp
}

// Deterministically compile document state from a base state and a list of operations
export function compileDocumentState(
  baseState: DocumentState | null,
  operations: any[]
): DocumentState {
  const state: DocumentState = baseState
    ? JSON.parse(JSON.stringify(baseState))
    : { title: 'Untitled Document', titleUpdatedAt: 0, blocks: {}, tombstones: {} };

  // Sort operations deterministically:
  // 1. Lamport timestamp (ascending)
  // 2. Client ID (alphabetical tie-breaker)
  // 3. Queue ID (or receipt time fallback)
  const sortedOps = [...operations].sort((a, b) => {
    if (a.lamportTimestamp !== b.lamportTimestamp) {
      return a.lamportTimestamp - b.lamportTimestamp;
    }
    if (a.clientId !== b.clientId) {
      return a.clientId < b.clientId ? -1 : 1;
    }
    const aId = typeof a.id === 'number' ? a.id : 0;
    const bId = typeof b.id === 'number' ? b.id : 0;
    return aId - bId;
  });

  for (const op of sortedOps) {
    const payload = typeof op.payload === 'string' ? JSON.parse(op.payload) : op.payload;
    const opLamport = op.lamportTimestamp;

    if (op.type === 'UPDATE_TITLE') {
      if (opLamport > state.titleUpdatedAt) {
        state.title = payload.title;
        state.titleUpdatedAt = opLamport;
      }
    } else if (op.type === 'INSERT_BLOCK') {
      const { blockId, type, content, order } = payload;
      const deletedAt = state.tombstones[blockId];
      if (deletedAt !== undefined && deletedAt >= opLamport) {
        continue;
      }

      if (!state.blocks[blockId]) {
        state.blocks[blockId] = {
          id: blockId,
          type: type || 'paragraph',
          content: content || '',
          order: order || 0,
          updatedAt: opLamport,
        };
      } else {
        const existing = state.blocks[blockId];
        if (opLamport > existing.updatedAt) {
          existing.type = type || existing.type;
          existing.order = order !== undefined ? order : existing.order;
          existing.updatedAt = opLamport;
        }
      }
    } else if (op.type === 'UPDATE_BLOCK') {
      const { blockId, content } = payload;
      const deletedAt = state.tombstones[blockId];
      if (deletedAt !== undefined && deletedAt >= opLamport) {
        continue;
      }

      const block = state.blocks[blockId];
      if (block) {
        if (opLamport > block.updatedAt) {
          block.content = content;
          block.updatedAt = opLamport;
        }
      } else {
        state.blocks[blockId] = {
          id: blockId,
          type: 'paragraph',
          content: content,
          order: 0,
          updatedAt: opLamport,
        };
      }
    } else if (op.type === 'DELETE_BLOCK') {
      const { blockId } = payload;
      const deletedAt = state.tombstones[blockId];
      if (deletedAt === undefined || opLamport > deletedAt) {
        state.tombstones[blockId] = opLamport;
        delete state.blocks[blockId];
      }
    } else if (op.type === 'MOVE_BLOCK') {
      const { blockId, order } = payload;
      const deletedAt = state.tombstones[blockId];
      if (deletedAt !== undefined && deletedAt >= opLamport) {
        continue;
      }

      const block = state.blocks[blockId];
      if (block) {
        if (opLamport > block.updatedAt) {
          block.order = order;
          block.updatedAt = opLamport;
        }
      }
    }
  }

  return state;
}

export function getSortedBlocks(state: DocumentState): Block[] {
  return Object.values(state.blocks).sort((a, b) => {
    if (a.order !== b.order) {
      return a.order - b.order;
    }
    return a.id < b.id ? -1 : 1;
  });
}
