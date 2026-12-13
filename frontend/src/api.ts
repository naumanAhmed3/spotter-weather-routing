import type { PlanRequest, PlanResponse } from './types';

const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

async function readJson(response: Response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = body.error ?? body.detail ?? 'The planner could not complete this request.';
    throw new Error(typeof message === 'string' ? message : JSON.stringify(message));
  }
  return body;
}

export async function getStatus(signal?: AbortSignal): Promise<{ live_enabled: boolean; sample_trip: string }> {
  const response = await fetch(`${base}/api/status`, { signal });
  return readJson(response);
}

export async function createPlan(payload: PlanRequest, signal?: AbortSignal): Promise<PlanResponse> {
  const response = await fetch(`${base}/api/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  return readJson(response);
}

