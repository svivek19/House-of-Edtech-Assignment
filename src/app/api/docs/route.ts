import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/server/prisma';
import { getUserFromRequest } from '@/lib/server/auth';

export async function GET(req: NextRequest) {
  const userPayload = getUserFromRequest(req);
  if (!userPayload) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { userId } = userPayload;

  try {
    const collaborations = await prisma.documentCollaborator.findMany({
      where: { userId },
      include: {
        document: {
          select: {
            id: true,
            title: true,
            updatedAt: true,
          },
        },
      },
      orderBy: { document: { updatedAt: 'desc' } },
    });

    const documents = collaborations.map((c: any) => ({
      id: c.document.id,
      title: c.document.title,
      role: c.role,
      updatedAt: c.document.updatedAt,
    }));

    return NextResponse.json({ success: true, documents });
  } catch (error) {
    console.error('List documents error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
