
import { Database } from 'bun:sqlite';
import { logger } from '../../utils/logger.js';

export interface CodexDeferredEvent {
  id: number;
  content_session_id: string;
  event_type: 'observation' | 'summarize';
  tool_use_id: string | null;
  tool_name: string | null;
  tool_input: string | null;
  tool_response: string | null;
  last_assistant_message: string | null;
  cwd: string | null;
  project: string | null;
  agent_id: string | null;
  agent_type: string | null;
  platform_source: string;
  created_at_epoch: number;
  status: 'pending' | 'processing';
}

export interface EnqueueObservationInput {
  contentSessionId: string;
  toolUseId?: string;
  toolName: string;
  toolInput: unknown;
  toolResponse: unknown;
  cwd?: string;
  project?: string;
  agentId?: string;
  agentType?: string;
}

export interface EnqueueSummarizeInput {
  contentSessionId: string;
  lastAssistantMessage?: string;
  cwd?: string;
  project?: string;
}

export class CodexDeferredStore {
  constructor(private db: Database) {}

  enqueueObservation(input: EnqueueObservationInput): number {
    const now = Date.now();
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO codex_deferred_events (
        content_session_id, event_type, tool_use_id, tool_name,
        tool_input, tool_response, cwd, project,
        agent_id, agent_type, platform_source, created_at_epoch, status
      ) VALUES (?, 'observation', ?, ?, ?, ?, ?, ?, ?, ?, 'codex', ?, 'pending')
    `);

    const result = stmt.run(
      input.contentSessionId,
      input.toolUseId ?? null,
      input.toolName,
      input.toolInput !== undefined ? JSON.stringify(input.toolInput) : null,
      input.toolResponse !== undefined ? JSON.stringify(input.toolResponse) : null,
      input.cwd ?? null,
      input.project ?? null,
      input.agentId ?? null,
      input.agentType ?? null,
      now,
    );

    if (result.changes > 0) {
      logger.debug('CODEX-DEFER', `Enqueued observation | session=${input.contentSessionId} | tool=${input.toolName}`);
      return result.lastInsertRowid as number;
    }
    return 0;
  }

  enqueueSummarize(input: EnqueueSummarizeInput): number {
    const now = Date.now();
    const stmt = this.db.prepare(`
      INSERT INTO codex_deferred_events (
        content_session_id, event_type, last_assistant_message,
        cwd, project, platform_source, created_at_epoch, status
      ) VALUES (?, 'summarize', ?, ?, ?, 'codex', ?, 'pending')
    `);

    const result = stmt.run(
      input.contentSessionId,
      input.lastAssistantMessage ?? null,
      input.cwd ?? null,
      input.project ?? null,
      now,
    );

    logger.debug('CODEX-DEFER', `Enqueued summarize | session=${input.contentSessionId}`);
    return result.lastInsertRowid as number;
  }

  claimAllPending(limit = 500): CodexDeferredEvent[] {
    this.resetProcessingToPending();

    const rows = this.db.prepare(`
      SELECT id FROM codex_deferred_events
      WHERE status = 'pending'
      ORDER BY created_at_epoch ASC
      LIMIT ?
    `).all(limit) as { id: number }[];

    if (rows.length === 0) return [];

    const ids = rows.map(r => r.id);
    const placeholders = ids.map(() => '?').join(',');

    this.db.prepare(`
      UPDATE codex_deferred_events SET status = 'processing'
      WHERE id IN (${placeholders})
    `).run(...ids);

    return this.db.prepare(`
      SELECT * FROM codex_deferred_events WHERE id IN (${placeholders})
      ORDER BY created_at_epoch ASC
    `).all(...ids) as CodexDeferredEvent[];
  }

  delete(id: number): void {
    this.db.prepare('DELETE FROM codex_deferred_events WHERE id = ?').run(id);
  }

  resetProcessingToPending(): number {
    const result = this.db.prepare(
      "UPDATE codex_deferred_events SET status = 'pending' WHERE status = 'processing'"
    ).run();
    if (result.changes > 0) {
      logger.debug('CODEX-DEFER', `Reset ${result.changes} processing events to pending`);
    }
    return result.changes;
  }

  getPendingCount(): number {
    const result = this.db.prepare(
      "SELECT COUNT(*) as count FROM codex_deferred_events WHERE status IN ('pending', 'processing')"
    ).get() as { count: number };
    return result.count;
  }
}
