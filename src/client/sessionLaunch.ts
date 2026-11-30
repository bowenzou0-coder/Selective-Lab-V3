import { api } from './api';

export const loadSessionPlayer = () => import('./components/SessionPlayerView');

/** Warm the exam player chunk on hover/focus of a Start CTA so launch feels instantaneous. */
export function warmSessionPlayer(): void {
  void loadSessionPlayer().catch(() => undefined);
}

/** Fetch the player code while the server selects questions for this session. */
export function createSession(payload: Parameters<typeof api.createSession>[0]) {
  warmSessionPlayer();
  return api.createSession(payload);
}
