import { NextRequest } from 'next/server';
import { z } from 'zod';
import { db } from '../../../../../../lib/db';
import { apiError, InputError, jsonBody, privateJson, requireLocal } from '../../../../../../lib/local-api';

const readStateSchema = z.object({ read: z.boolean() });

export async function GET(request: NextRequest, context: { params: Promise<{ id: string; unitId: string }> }) {
  try {
    requireLocal(request);
    const { id, unitId } = await context.params;
    const unit = await db.textUnit.findFirst({
      where: { id: unitId, bookId: id, book: { status: 'ready' } },
      select: { id: true, bookId: true, text: true, location: true, readAt: true },
    });
    if (!unit) throw new InputError('This text section is no longer available.', 404);
    return privateJson({
      ...unit,
      readAt: unit.readAt?.toISOString() ?? null,
    });
  } catch (error) { return apiError(error); }
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string; unitId: string }> }) {
  try {
    requireLocal(request, true);
    const { id, unitId } = await context.params;
    const parsed = readStateSchema.safeParse(await jsonBody(request, 4_096));
    if (!parsed.success) throw new InputError('Invalid chapter read state.');
    const existing = await db.textUnit.findFirst({
      where: { id: unitId, bookId: id, book: { status: 'ready' } },
      select: { id: true },
    });
    if (!existing) throw new InputError('This text section is no longer available.', 404);
    const updated = await db.textUnit.update({
      where: { id: unitId },
      data: { readAt: parsed.data.read ? new Date() : null },
      select: { id: true, readAt: true },
    });
    return privateJson({ id: updated.id, readAt: updated.readAt?.toISOString() ?? null });
  } catch (error) { return apiError(error); }
}
