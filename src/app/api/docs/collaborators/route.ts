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
    const access = await prisma.documentCollaborator.findUnique({
      where: {
        documentId_userId: {
          documentId,
          userId: userPayload.userId,
        },
      },
    });

    if (!access) {
      return NextResponse.json({ error: 'Forbidden: Access denied' }, { status: 403 });
    }

    const collaborators = await prisma.documentCollaborator.findMany({
      where: { documentId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
          },
        },
      },
    });

    return NextResponse.json({ success: true, collaborators });
  } catch (error) {
    console.error('List collaborators error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const userPayload = getUserFromRequest(req);
  if (!userPayload) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { documentId, email, role } = await req.json();

    if (!documentId || !email || !role) {
      return NextResponse.json({ error: 'Missing required parameters' }, { status: 400 });
    }

    const currentCollaborator = await prisma.documentCollaborator.findUnique({
      where: {
        documentId_userId: {
          documentId,
          userId: userPayload.userId,
        },
      },
    });

    if (!currentCollaborator || currentCollaborator.role !== 'OWNER') {
      return NextResponse.json(
        { error: 'Forbidden: Only the document Owner can manage collaborators' },
        { status: 403 }
      );
    }

    const targetUser = await prisma.user.findUnique({
      where: { email },
    });

    if (!targetUser) {
      return NextResponse.json(
        { error: 'No registered user found with this email address' },
        { status: 404 }
      );
    }

    // Do not allow OWNER role updates (Owner is unique and cannot be downgraded here)
    if (role === 'OWNER') {
      return NextResponse.json(
        { error: 'Cannot update collaborator role to OWNER' },
        { status: 400 }
      );
    }

    const collaborator = await prisma.documentCollaborator.upsert({
      where: {
        documentId_userId: {
          documentId,
          userId: targetUser.id,
        },
      },
      update: { role },
      create: {
        documentId,
        userId: targetUser.id,
        role,
      },
    });

    return NextResponse.json({ success: true, collaborator });
  } catch (error) {
    console.error('Add collaborator error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
