
import express, { Request, Response } from 'express';
import { BaseRouteHandler } from '../BaseRouteHandler.js';
import { DatabaseManager } from '../../DatabaseManager.js';
import { logger } from '../../../../utils/logger.js';
import { ingestObservation, ingestSummary } from '../shared.js';

export class CodexRoutes extends BaseRouteHandler {
  constructor(private dbManager: DatabaseManager) {
    super();
  }

  setupRoutes(app: express.Application): void {
    app.post('/api/codex/drain', this.handleDrain.bind(this));
  }

  private handleDrain = this.wrapHandler(async (_req: Request, res: Response): Promise<void> => {
    const store = this.dbManager.getCodexDeferredStore();
    const events = store.claimAllPending();

    if (events.length === 0) {
      res.json({ drained: 0, replayed: 0, failed: 0 });
      return;
    }

    logger.info('QUEUE', `Draining ${events.length} deferred Codex events`);

    let replayed = 0;
    let failed = 0;

    for (const event of events) {
      try {
        let result: Awaited<ReturnType<typeof ingestObservation>> | Awaited<ReturnType<typeof ingestSummary>> | undefined;

        if (event.event_type === 'observation' && event.tool_name) {
          result = await ingestObservation({
            contentSessionId: event.content_session_id,
            toolName: event.tool_name,
            toolInput: event.tool_input ? JSON.parse(event.tool_input) : undefined,
            toolResponse: event.tool_response ? JSON.parse(event.tool_response) : undefined,
            cwd: event.cwd ?? undefined,
            platformSource: 'codex',
            agentId: event.agent_id ?? undefined,
            agentType: event.agent_type ?? undefined,
            toolUseId: event.tool_use_id ?? undefined,
          });
        } else if (event.event_type === 'summarize') {
          result = await ingestSummary({
            kind: 'queue',
            contentSessionId: event.content_session_id,
            lastAssistantMessage: event.last_assistant_message ?? undefined,
            platformSource: 'codex',
            cwd: event.cwd ?? undefined,
          });
        }

        if (!result?.ok) {
          failed++;
          continue;
        }

        store.delete(event.id);
        replayed++;
      } catch (err) {
        logger.error(
          'QUEUE',
          `Failed to replay event ${event.id}`,
          {},
          err instanceof Error ? err : new Error(String(err))
        );
        failed++;
      }
    }

    logger.info('QUEUE', `Drain complete | replayed=${replayed} failed=${failed}`);
    res.json({ drained: events.length, replayed, failed });
  });
}
