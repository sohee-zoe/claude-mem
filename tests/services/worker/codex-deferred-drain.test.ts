import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import express from 'express';
import { Database } from 'bun:sqlite';
import { MigrationRunner } from '../../../src/services/sqlite/migrations/runner.js';
import { CodexDeferredStore } from '../../../src/services/sqlite/CodexDeferredStore.js';
import { CodexRoutes } from '../../../src/services/worker/http/routes/CodexRoutes.js';
import { setIngestContext } from '../../../src/services/worker/http/shared.js';
import type { Server } from 'http';

describe('Codex deferred drain', () => {
  let db: Database;
  let store: CodexDeferredStore;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    db = new Database(':memory:');
    new MigrationRunner(db).runAllMigrations();
    store = new CodexDeferredStore(db);

    const app = express();
    app.use(express.json());
    new CodexRoutes({
      getCodexDeferredStore: () => store,
    } as never).setupRoutes(app);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('no port');
        port = address.port;
        resolve();
      });
    });
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    db.close();
  });

  it('keeps a deferred event pending when replay returns an ingest failure', async () => {
    setIngestContext({
      dbManager: {
        getSessionStore() {
          return {
            createSDKSession() {
              throw new Error('session store unavailable');
            },
          };
        },
      },
      sessionManager: {},
      eventBroadcaster: {},
    } as never);

    store.enqueueSummarize({
      contentSessionId: 'codex-session-1',
      lastAssistantMessage: 'done',
      cwd: '/tmp/project',
    });

    const response = await fetch(`http://127.0.0.1:${port}/api/codex/drain`, {
      method: 'POST',
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ drained: 1, replayed: 0, failed: 1 });
    expect(store.getPendingCount()).toBe(1);
  });

  it('deletes a deferred event after successful replay', async () => {
    let queuedSummaries = 0;
    setIngestContext({
      dbManager: {
        getSessionStore() {
          return {
            createSDKSession() {
              return 42;
            },
          };
        },
      },
      sessionManager: {
        async queueSummarize() {
          queuedSummaries++;
        },
      },
      eventBroadcaster: {},
    } as never);

    store.enqueueSummarize({
      contentSessionId: 'codex-session-2',
      lastAssistantMessage: 'done',
      cwd: '/tmp/project',
    });

    const response = await fetch(`http://127.0.0.1:${port}/api/codex/drain`, {
      method: 'POST',
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ drained: 1, replayed: 1, failed: 0 });
    expect(queuedSummaries).toBe(1);
    expect(store.getPendingCount()).toBe(0);
  });
});
