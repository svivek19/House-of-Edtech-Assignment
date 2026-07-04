import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/server/prisma';
import { getUserFromRequest } from '@/lib/server/auth';
import { DocumentState, compileDocumentState } from '@/lib/shared/editorState';

export async function POST(req: NextRequest) {
  const userPayload = getUserFromRequest(req);
  if (!userPayload) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { documentId, versionSnapshotId } = await req.json();

    if (!documentId || !versionSnapshotId) {
      return NextResponse.json({ error: 'Missing parameters' }, { status: 400 });
    }

    const access = await prisma.documentCollaborator.findFirst({
      where: {
        documentId,
        userId: userPayload.userId,
        role: { in: ['OWNER', 'EDITOR'] },
      },
    });

    if (!access) {
      return NextResponse.json(
        { error: 'Forbidden: Only Owners and Editors can restore historical versions' },
        { status: 403 }
      );
    }

    const doc = await prisma.document.findUnique({
      where: { id: documentId },
    });

    const snapshot = await prisma.versionSnapshot.findUnique({
      where: { id: versionSnapshotId },
    });

    if (!doc || !snapshot) {
      return NextResponse.json({ error: 'Document or Version Snapshot not found' }, { status: 404 });
    }

    const currentCompiled: DocumentState = JSON.parse(doc.content);
    const restoredCompiled: DocumentState = JSON.parse(snapshot.content);

    let nextLamport = doc.lastLamport + 1;
    const clientId = 'server_restore';
    const restoredOps: any[] = [];

    // 1. Generate UPDATE_TITLE operation if different
    if (currentCompiled.title !== restoredCompiled.title) {
      restoredOps.push({
        documentId,
        clientId,
        operationId: 'title_restore_' + Date.now(),
        type: 'UPDATE_TITLE',
        blockId: null,
        payload: JSON.stringify({ title: restoredCompiled.title }),
        lamportTimestamp: nextLamport++,
        userId: userPayload.userId,
      });
    }

    // 2. Generate DELETE_BLOCK operations for all blocks currently present in document
    Object.keys(currentCompiled.blocks).forEach((blockId) => {
      restoredOps.push({
        documentId,
        clientId,
        operationId: 'delete_restore_' + blockId + '_' + Date.now(),
        type: 'DELETE_BLOCK',
        blockId,
        payload: JSON.stringify({ blockId }),
        lamportTimestamp: nextLamport++,
        userId: userPayload.userId,
      });
    });

    // 3. Generate INSERT_BLOCK operations for all blocks in the restored snapshot
    Object.values(restoredCompiled.blocks)
      .sort((a, b) => a.order - b.order)
      .forEach((block) => {
        restoredOps.push({
          documentId,
          clientId,
          operationId: 'insert_restore_' + block.id + '_' + Date.now(),
          type: 'INSERT_BLOCK',
          blockId: block.id,
          payload: JSON.stringify({
            blockId: block.id,
            type: block.type,
            content: block.content,
            order: block.order,
          }),
          lamportTimestamp: nextLamport++,
          userId: userPayload.userId,
        });
      });

    // Write all restore operations in a single Postgres transaction
    await prisma.$transaction(
      restoredOps.map((op) =>
        prisma.syncOperation.create({
          data: {
            documentId: op.documentId,
            clientId: op.clientId,
            operationId: op.operationId,
            type: op.type,
            blockId: op.blockId,
            payload: op.payload,
            lamportTimestamp: op.lamportTimestamp,
            userId: op.userId,
          },
        })
      )
    );

    // Recompile state using the fresh sync log
    const allOps = await prisma.syncOperation.findMany({
      where: { documentId },
      orderBy: [
        { lamportTimestamp: 'asc' },
        { clientId: 'asc' },
        { createdAt: 'asc' },
      ],
    });

    const finalState = compileDocumentState(null, allOps);
    const maxLamport = allOps.reduce((max: number, op: any) => Math.max(max, op.lamportTimestamp), 0);

    // Save restored state to the document
    await prisma.document.update({
      where: { id: documentId },
      data: {
        title: finalState.title,
        content: JSON.stringify(finalState),
        lastLamport: maxLamport,
      },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Restore version error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
