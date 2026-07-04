import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/server/prisma';
import { getUserFromRequest } from '@/lib/server/auth';
import { compileDocumentState } from '@/lib/shared/editorState';
import { z } from 'zod';

// Zod schemas for input validation
const operationSchema = z.object({
  clientId: z.string().max(100),
  operationId: z.string().max(100),
  type: z.enum(['INSERT_BLOCK', 'UPDATE_BLOCK', 'DELETE_BLOCK', 'MOVE_BLOCK', 'UPDATE_TITLE']),
  blockId: z.string().max(100).nullable(),
  payload: z.string().max(50000), // Enforce strict length limits per block operation
  lamportTimestamp: z.number().int().nonnegative(),
  userId: z.string().max(100),
});

const syncRequestSchema = z.object({
  documentId: z.string().max(100),
  lastSeenLamport: z.number().int().nonnegative(),
  operations: z.array(operationSchema).max(500), // Limit number of mutations per request
});

export async function POST(req: NextRequest) {
  try {
    // 1. OOM protection: Reject payloads with Content-Length > 1MB
    const contentLength = req.headers.get('content-length');
    if (contentLength && parseInt(contentLength, 10) > 1024 * 1024) {
      return NextResponse.json({ error: 'Payload too large (Max 1MB)' }, { status: 413 });
    }

    // 2. Auth checks
    const userPayload = getUserFromRequest(req);
    if (!userPayload) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { userId } = userPayload;

    // 3. Parse and validate JSON
    const body = await req.json();
    const parseResult = syncRequestSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: 'Invalid payload format', details: parseResult.error.format() },
        { status: 400 }
      );
    }

    const { documentId, lastSeenLamport, operations } = parseResult.data;

    // 4. Resolve document and collaborator role
    let doc = await prisma.document.findUnique({
      where: { id: documentId },
    });

    let collaborator = await prisma.documentCollaborator.findUnique({
      where: {
        documentId_userId: {
          documentId,
          userId,
        },
      },
    });

    // If document doesn't exist, create it and register the user as OWNER
    if (!doc) {
      doc = await prisma.document.create({
        data: {
          id: documentId,
          title: 'Untitled Document',
          content: JSON.stringify({
            title: 'Untitled Document',
            titleUpdatedAt: 0,
            blocks: {},
            tombstones: {},
          }),
        },
      });

      collaborator = await prisma.documentCollaborator.create({
        data: {
          documentId,
          userId,
          role: 'OWNER',
        },
      });
    } else {
      // If document exists, verify collaborator role
      if (!collaborator) {
        return NextResponse.json({ error: 'Forbidden: No collaboration access' }, { status: 403 });
      }
    }

    // 5. Authorisation checks: VIEWERS cannot push operations
    if (collaborator.role === 'VIEWER' && operations.length > 0) {
      return NextResponse.json(
        { error: 'Forbidden: Viewers cannot submit document updates' },
        { status: 403 }
      );
    }

    // 6. Process incoming operations inside a transaction
    if (operations.length > 0) {
      await prisma.$transaction(async (tx: any) => {
        for (const op of operations) {
          // Check for duplication (prevent re-applying if client retries request)
          const existingOp = await tx.syncOperation.findFirst({
            where: {
              documentId,
              clientId: op.clientId,
              operationId: op.operationId,
              lamportTimestamp: op.lamportTimestamp,
            },
          });

          if (!existingOp) {
            await tx.syncOperation.create({
              data: {
                documentId,
                clientId: op.clientId,
                operationId: op.operationId,
                type: op.type,
                blockId: op.blockId,
                payload: op.payload,
                lamportTimestamp: op.lamportTimestamp,
                userId: op.userId,
              },
            });
          }
        }
      });
    }

    // 7. Get ALL operations from db and re-compile server-side document state
    const allOps = await prisma.syncOperation.findMany({
      where: { documentId },
      orderBy: [
        { lamportTimestamp: 'asc' },
        { clientId: 'asc' },
        { createdAt: 'asc' },
      ],
    });

    const compiledState = compileDocumentState(null, allOps);
    
    // Extract highest Lamport timestamp
    const maxLamport = allOps.reduce((max: number, op: any) => Math.max(max, op.lamportTimestamp), 0);

    // Save compiled state back to document database cache
    await prisma.document.update({
      where: { id: documentId },
      data: {
        title: compiledState.title,
        content: JSON.stringify(compiledState),
        lastLamport: maxLamport,
      },
    });

    // 8. Fetch delta operations that the client hasn't seen yet
    // Exclude operations sent by the client itself to avoid feedback loops
    const clientClientId = operations.length > 0 ? operations[0].clientId : '';
    const newServerOperations = allOps.filter(
      (op: any) => op.lamportTimestamp > lastSeenLamport && op.clientId !== clientClientId
    );

    return NextResponse.json({
      success: true,
      newServerOperations,
      serverLastLamport: maxLamport,
    });
  } catch (error) {
    console.error('Synchronization endpoint error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
