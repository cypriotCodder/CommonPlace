import { NextRequest } from 'next/server';
import { db } from '../../../../../lib/db';
import { apiError, InputError, privateJson, requireLocal } from '../../../../../lib/local-api';

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    requireLocal(request);
    const { id } = await context.params;
    const book = await db.book.findFirst({ where: { id, status: 'ready' }, select: { id: true } });
    if (!book) throw new InputError('Book not found.', 404);
    const units = await db.textUnit.findMany({
      where: { bookId: id },
      orderBy: { ordinal: 'asc' },
      take: 1500,
      select: { id: true, ordinal: true, location: true, readAt: true },
    });
    return privateJson(units.map(unit => ({
      id: unit.id,
      ordinal: unit.ordinal,
      location: unit.location,
      readAt: unit.readAt?.toISOString() ?? null,
    })));
  } catch (error) { return apiError(error); }
}
