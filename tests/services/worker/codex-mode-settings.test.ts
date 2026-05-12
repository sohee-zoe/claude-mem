import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import express from 'express';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Server } from 'http';

describe('Codex mode settings', () => {
  const originalDataDir = process.env.CLAUDE_MEM_DATA_DIR;
  const originalCodexMode = process.env.CLAUDE_MEM_CODEX_MODE;
  let dataDir: string;
  let server: Server;
  let port: number;

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), 'claude-mem-codex-mode-'));
    process.env.CLAUDE_MEM_DATA_DIR = dataDir;
    delete process.env.CLAUDE_MEM_CODEX_MODE;
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
    rmSync(dataDir, { recursive: true, force: true });
    if (originalDataDir === undefined) delete process.env.CLAUDE_MEM_DATA_DIR;
    else process.env.CLAUDE_MEM_DATA_DIR = originalDataDir;
    if (originalCodexMode === undefined) delete process.env.CLAUDE_MEM_CODEX_MODE;
    else process.env.CLAUDE_MEM_CODEX_MODE = originalCodexMode;
  });

  it('uses CLAUDE_MEM_CODEX_MODE=false from settings file for Codex observations', async () => {
    writeFileSync(
      join(dataDir, 'settings.json'),
      JSON.stringify({ CLAUDE_MEM_CODEX_MODE: 'false' }),
      'utf-8',
    );

    const { SessionRoutes } = await import('../../../src/services/worker/http/routes/SessionRoutes.js');
    const app = express();
    app.use(express.json());
    new SessionRoutes(
      {} as never,
      {
        getCodexDeferredStore() {
          return {
            enqueueObservation() {
              return 1;
            },
          };
        },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    ).setupRoutes(app);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('no port');
        port = address.port;
        resolve();
      });
    });

    const response = await fetch(`http://127.0.0.1:${port}/api/sessions/observations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contentSessionId: 'codex-session-1',
        tool_name: 'Read',
        platformSource: 'codex',
      }),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ status: 'skipped', reason: 'codex_disabled' });
  });
});
