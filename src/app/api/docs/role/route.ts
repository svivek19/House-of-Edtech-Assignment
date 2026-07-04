import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/server/prisma';
import { getUserFromRequest } from '@/lib/server/auth';

export async function GET(req: NextRequest) {
  const userPayload = getUserFromRequest(req);
  if (!userPayload) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { userId } = userPayload;
  const documentId = req.nextUrl.searchParams.get('documentId');

  if (!documentId) {
    return NextResponse.json({ error: 'Missing documentId parameter' }, { status: 400 });
  }

  try {
    const collaborator = await prisma.documentCollaborator.findUnique({
      where: {
        documentId_userId: {
          documentId,
          userId,
        },
      },
    });

    if (!collaborator) {
      return NextResponse.json({ error: 'Forbidden: Access denied' }, { status: 403 });
    }

    return NextResponse.json({ role: collaborator.role });
  } catch (error) {
    console.error('Fetch role error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
