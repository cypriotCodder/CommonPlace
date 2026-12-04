import { NextRequest } from 'next/server';
import { z } from 'zod';
import { db } from '../../../../../lib/db';
import { apiError, InputError, jsonBody, privateJson, requireLocal } from '../../../../../lib/local-api';

const positionSchema = z.object({ unitId: z.string().uuid() });

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    requireLocal(request, true);
    const { id } = await context.params;
    const parsed = positionSchema.safeParse(await jsonBody(request, 8_192));
    if (!parsed.success) throw new InputError('Invalid reading section.');
    const unit = await db.textUnit.findFirst({
      where: { id: parsed.data.unitId, bookId: id, book: { status: 'ready' } },
      select: { id: true, location: true, ordinal: true },
    });
    if (!unit) throw new InputError('This section is no longer available.', 404);
    await db.book.update({ where: { id }, data: { lastUnitId: unit.id } });
    return privateJson({ ok: true, lastUnitId: unit.id, lastLocation: unit.location, lastOrdinal: unit.ordinal });
  } catch (error) { return apiError(error); }
}
