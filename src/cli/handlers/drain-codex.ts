
import type { EventHandler, NormalizedHookInput, HookResult } from '../types.js';
import { executeWithWorkerFallback, isWorkerFallback } from '../../shared/worker-utils.js';
import { logger } from '../../utils/logger.js';
import { HOOK_EXIT_CODES } from '../../shared/hook-constants.js';

export const drainCodexHandler: EventHandler = {
  async execute(_input: NormalizedHookInput): Promise<HookResult> {
    logger.debug('HOOK', 'drain-codex: triggering Codex deferred queue drain');

    const result = await executeWithWorkerFallback<{ drained?: number; replayed?: number; failed?: number }>(
      '/api/codex/drain',
      'POST',
      {},
    );

    if (isWorkerFallback(result)) {
      return { continue: true, suppressOutput: true, exitCode: HOOK_EXIT_CODES.SUCCESS };
    }

    if (result.drained && result.drained > 0) {
      logger.info('HOOK', `drain-codex: replayed ${result.replayed ?? 0}/${result.drained} deferred Codex events`);
    }

    return { continue: true, suppressOutput: true, exitCode: HOOK_EXIT_CODES.SUCCESS };
  },
};
