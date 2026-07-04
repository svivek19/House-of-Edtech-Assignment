import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/server/prisma';
import { getUserFromRequest } from '@/lib/server/auth';

export async function GET(req: NextRequest) {
  const userPayload = getUserFromRequest(req);
  if (!userPayload) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const documentId = req.nextUrl.searchParams.get('documentId');
  if (!documentId) {
    return NextResponse.json({ error: 'Missing documentId parameter' }, { status: 400 });
  }

  try {
    const access = await prisma.documentCollaborator.findFirst({
      where: { documentId, userId: userPayload.userId },
    });

    if (!access) {
      return NextResponse.json({ error: 'Forbidden: Access denied' }, { status: 403 });
    }

    const snapshots = await prisma.versionSnapshot.findMany({
      where: { documentId },
      include: {
        createdBy: {
          select: { name: true, email: true },
        },
      },
      orderBy: { versionNumber: 'desc' },
    });

    return NextResponse.json({ success: true, snapshots });
  } catch (error) {
    console.error('List versions error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const userPayload = getUserFromRequest(req);
  if (!userPayload) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { documentId, name } = await req.json();

    if (!documentId || !name) {
      return NextResponse.json({ error: 'Missing required parameters' }, { status: 400 });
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
        { error: 'Forbidden: Only Owners and Editors can create snapshots' },
        { status: 403 }
      );
    }

    const doc = await prisma.document.findUnique({
      where: { id: documentId },
    });

    if (!doc) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 });
    }

    const lastSnapshot = await prisma.versionSnapshot.findFirst({
      where: { documentId },
      orderBy: { versionNumber: 'desc' },
    });

    const versionNumber = lastSnapshot ? lastSnapshot.versionNumber + 1 : 1;

    const snapshot = await prisma.versionSnapshot.create({
      data: {
        documentId,
        versionNumber,
        name,
        content: doc.content,
        createdById: userPayload.userId,
      },
    });

    return NextResponse.json({ success: true, snapshot });
  } catch (error) {
    console.error('Create version error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
