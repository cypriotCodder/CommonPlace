import { NextRequest } from 'next/server';
import { db } from '../../../../../../lib/db';
import { discoverySelectionPatchSchema } from '../../../../../../lib/ai/contracts';
import { recoverGeneration } from '../../../../../../lib/ai/jobs';
import { apiError, InputError, jsonBody, privateJson, requireLocal } from '../../../../../../lib/local-api';

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, context: Context) {
  try {
    requireLocal(request, true);
    await recoverGeneration();
    const { id } = await context.params;
    const parsed = discoverySelectionPatchSchema.safeParse(await jsonBody(request));
    if (!parsed.success) throw new InputError('Provide a valid discovery selection update.');

    const run = await db.aiRun.findUnique({ where: { id } });
    if (!run) throw new InputError('Analysis not found.', 404);
    if (run.mode !== 'tiered') throw new InputError('This analysis does not support discovery curation.', 409);
    if (run.status === 'running') throw new InputError('Pause the analysis before changing selected ideas.', 409);

    if (parsed.data.action === 'toggle') {
      const changed = await db.aiDiscovery.updateMany({
        where: { id: parsed.data.discoveryId, runId: id },
        data: { selected: parsed.data.selected },
      });
      if (!changed.count) throw new InputError('Discovered idea not found.', 404);
    } else {
      const preset = parsed.data.preset;
      await db.$transaction(async tx => {
        if (preset === 'all') {
          await tx.aiDiscovery.updateMany({ where: { runId: id }, data: { selected: true } });
        } else if (preset === 'none') {
          await tx.aiDiscovery.updateMany({ where: { runId: id }, data: { selected: false } });
        } else if (preset === 'essential') {
          await tx.aiDiscovery.updateMany({ where: { runId: id, priority: 'essential' }, data: { selected: true } });
          await tx.aiDiscovery.updateMany({ where: { runId: id, priority: { not: 'essential' } }, data: { selected: false } });
        } else {
          await tx.aiDiscovery.updateMany({ where: { runId: id, priority: { in: ['essential', 'useful'] } }, data: { selected: true } });
          await tx.aiDiscovery.updateMany({ where: { runId: id, priority: 'optional' }, data: { selected: false } });
        }
      });
    }

    const selectedCount = await db.aiDiscovery.count({ where: { runId: id, selected: true } });
    const pendingSelectedCount = await db.aiDiscovery.count({ where: { runId: id, selected: true, status: 'discovered' } });
    return privateJson({ ok: true, selectedCount, pendingSelectedCount });
  } catch (error) {
    return apiError(error);
  }
}
