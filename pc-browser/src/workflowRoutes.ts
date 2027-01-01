import type { IncomingMessage, ServerResponse } from 'node:http';
import { forgetMemory } from './flowStore.js';
import { forgetWorkflow } from './profileScripts.js';
import {
  getWorkflowFullState,
  startWorkflowOnTargets,
  stopWorkflowRuns,
} from './workflowRunner.js';
import {
  clearKeywordHits,
  cloneWorkflow,
  createWorkflow,
  deleteKeywordHit,
  deleteWorkflow,
  restorePresetWorkflows,
  testTelegramAlert,
  updateTelegramAlertConfig,
  updateWorkflow,
} from './workflowStore.js';
import type { WorkflowStep } from './workflowTypes.js';

export interface WorkflowRouteHelpers {
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
}

export async function handleWorkflowRoute(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  { sendJson, readJsonBody }: WorkflowRouteHelpers
): Promise<boolean> {
  if (!pathname.startsWith('/api/workflows')) return false;

  if (method === 'GET' && pathname === '/api/workflows/state') {
    sendJson(res, 200, getWorkflowFullState());
    return true;
  }

  if (method === 'POST' && pathname === '/api/workflows') {
    const body = await readJsonBody(req);
    const wf = createWorkflow({
      name: String(body.name || ''),
      description: typeof body.description === 'string' ? body.description : '',
      variables: (body.variables as Record<string, string> | undefined) || {},
      steps: (body.steps as WorkflowStep[] | undefined) || [],
    });
    sendJson(res, 201, { ok: true, workflow: wf });
    return true;
  }

  if (method === 'POST' && pathname === '/api/workflows/restore-presets') {
    const workflows = restorePresetWorkflows();
    sendJson(res, 200, { ok: true, workflows });
    return true;
  }

  if (method === 'POST' && pathname === '/api/workflows/runs/stop') {
    const body = await readJsonBody(req);
    const runId = typeof body.runId === 'string' ? body.runId : undefined;
    const stopped = stopWorkflowRuns(runId);
    sendJson(res, 200, { ok: true, stopped });
    return true;
  }

  if (method === 'PATCH' && pathname === '/api/workflows/alert-config') {
    const body = await readJsonBody(req);
    const alertConfig = updateTelegramAlertConfig({
      ...(body.enabled !== undefined ? { enabled: Boolean(body.enabled) } : {}),
      ...(body.botToken !== undefined ? { botToken: String(body.botToken) } : {}),
      ...(body.chatId !== undefined ? { chatId: String(body.chatId) } : {}),
    });
    sendJson(res, 200, { ok: true, alertConfig });
    return true;
  }

  if (method === 'POST' && pathname === '/api/workflows/alert-test') {
    const body = await readJsonBody(req);
    await testTelegramAlert({
      ...(typeof body.botToken === 'string' && body.botToken.trim()
        ? { botToken: body.botToken.trim() }
        : {}),
      ...(typeof body.chatId === 'string' && body.chatId.trim()
        ? { chatId: body.chatId.trim() }
        : {}),
    });
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (method === 'POST' && pathname === '/api/workflows/hits/clear') {
    const body = await readJsonBody(req);
    clearKeywordHits(body.clearDedupe === true);
    sendJson(res, 200, { ok: true });
    return true;
  }

  const hitMatch = pathname.match(/^\/api\/workflows\/hits\/([^/]+)$/);
  if (hitMatch && method === 'DELETE') {
    deleteKeywordHit(decodeURIComponent(hitMatch[1]!));
    sendJson(res, 200, { ok: true });
    return true;
  }

  const wfMatch = pathname.match(/^\/api\/workflows\/([^/]+)(?:\/([^/]+))?$/);
  if (!wfMatch) return false;

  const id = decodeURIComponent(wfMatch[1]!);
  const action = wfMatch[2] || '';

  if (!action && method === 'PATCH') {
    const body = await readJsonBody(req);
    const wf = updateWorkflow(id, {
      ...(body.name !== undefined ? { name: String(body.name) } : {}),
      ...(body.description !== undefined ? { description: String(body.description) } : {}),
      ...(body.variables !== undefined ? { variables: body.variables as Record<string, string> } : {}),
      ...(body.steps !== undefined ? { steps: body.steps as WorkflowStep[] } : {}),
    });
    sendJson(res, 200, { ok: true, workflow: wf });
    return true;
  }

  if (!action && method === 'DELETE') {
    deleteWorkflow(id);
    forgetWorkflow(id);
    forgetMemory(id);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (action === 'clone' && method === 'POST') {
    const body = await readJsonBody(req);
    const wf = cloneWorkflow(id, typeof body.name === 'string' ? body.name : undefined);
    sendJson(res, 201, { ok: true, workflow: wf });
    return true;
  }

  if (action === 'run' && method === 'POST') {
    const body = await readJsonBody(req);
    const targetIds = Array.isArray(body.targetIds)
      ? body.targetIds.filter((x): x is string | number => typeof x === 'string' || typeof x === 'number')
      : [];
    const result = await startWorkflowOnTargets(id, targetIds, {
      debug: body.debug === true && targetIds.length === 1,
      startRow: Number(body.startRow) || 0,
    });
    sendJson(res, 200, { ok: true, ...result });
    return true;
  }

  return false;
}
