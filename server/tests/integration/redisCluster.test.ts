import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createKrikbuzzServer, ServerContext } from '../../src/app.js';

/**
 * Minimal TCP RESP2 Pub/Sub server so real ioredis clients can execute
 * SUBSCRIBE, PUBLISH, PING, and Lua leader locks without an external Redis binary.
 */
function createMiniRespServer(): Promise<{
  port: number;
  close: () => Promise<void>;
}> {
  const subscribers = new Map<string, Set<net.Socket>>();
  const kv = new Map<string, string>();
  const sockets = new Set<net.Socket>();

  function encodeArray(items: string[]): string {
    return `*${items.length}\r\n` + items.map((s) => `$${Buffer.byteLength(s)}\r\n${s}\r\n`).join('');
  }

  function parseRespCommands(buf: Buffer): { cmds: string[][]; rest: Buffer } {
    const cmds: string[][] = [];
    let offset = 0;
    while (offset < buf.length) {
      if (buf[offset] !== 42) break; // '*'
      const crlf = buf.indexOf('\r\n', offset);
      if (crlf === -1) break;
      const count = Number(buf.subarray(offset + 1, crlf).toString());
      let cursor = crlf + 2;
      const parts: string[] = [];
      let incomplete = false;
      for (let i = 0; i < count; i++) {
        if (cursor >= buf.length || buf[cursor] !== 36) {
          incomplete = true;
          break;
        }
        const lenEnd = buf.indexOf('\r\n', cursor);
        if (lenEnd === -1) {
          incomplete = true;
          break;
        }
        const len = Number(buf.subarray(cursor + 1, lenEnd).toString());
        const dataStart = lenEnd + 2;
        if (dataStart + len + 2 > buf.length) {
          incomplete = true;
          break;
        }
        parts.push(buf.subarray(dataStart, dataStart + len).toString());
        cursor = dataStart + len + 2;
      }
      if (incomplete) break;
      cmds.push(parts);
      offset = cursor;
    }
    return { cmds, rest: buf.subarray(offset) };
  }

  const server = net.createServer((socket) => {
    sockets.add(socket);
    let buffer = Buffer.alloc(0);

    socket.on('close', () => {
      sockets.delete(socket);
      for (const set of subscribers.values()) set.delete(socket);
    });

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const { cmds, rest } = parseRespCommands(buffer);
      buffer = rest;

      for (const args of cmds) {
        const cmd = (args[0] ?? '').toUpperCase();
        if (cmd === 'PING') {
          socket.write('+PONG\r\n');
        } else if (cmd === 'CLIENT' || cmd === 'INFO') {
          socket.write('+OK\r\n');
        } else if (cmd === 'QUIT') {
          socket.write('+OK\r\n');
          socket.end();
        } else if (cmd === 'SUBSCRIBE') {
          const ch = args[1] ?? '';
          let set = subscribers.get(ch);
          if (!set) {
            set = new Set();
            subscribers.set(ch, set);
          }
          set.add(socket);
          socket.write(`*3\r\n$9\r\nsubscribe\r\n$${Buffer.byteLength(ch)}\r\n${ch}\r\n:1\r\n`);
        } else if (cmd === 'PUBLISH') {
          const ch = args[1] ?? '';
          const msg = args[2] ?? '';
          const set = subscribers.get(ch);
          let count = 0;
          if (set) {
            const frame = encodeArray(['message', ch, msg]);
            for (const sub of set) {
              if (!sub.destroyed) {
                sub.write(frame);
                count += 1;
              }
            }
          }
          socket.write(`:${count}\r\n`);
        } else if (cmd === 'EVAL') {
          const key = args[3] ?? 'lock';
          const val = args[4] ?? '';
          const cur = kv.get(key);
          if (!cur || cur === val) {
            kv.set(key, val);
            socket.write(':1\r\n');
          } else {
            socket.write(':0\r\n');
          }
        } else {
          socket.write('+OK\r\n');
        }
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        port: addr.port,
        close: () =>
          new Promise<void>((res) => {
            for (const s of sockets) s.destroy();
            server.close(() => res());
          }),
      });
    });
  });
}

describe('G1: Multi-instance WebSocket scaling with Redis Pub/Sub', () => {
  let redisBroker: { port: number; close: () => Promise<void> };
  let node1: ServerContext;
  let node2: ServerContext;
  let port1: number;
  let port2: number;
  let tmpDbPath: string;

  beforeAll(async () => {
    redisBroker = await createMiniRespServer();
    tmpDbPath = path.join(os.tmpdir(), `krikbuzz-cluster-${Date.now()}.db`);
    const redisUrl = `redis://127.0.0.1:${redisBroker.port}`;

    node1 = await createKrikbuzzServer({
      port: 0,
      instanceId: 'node-1',
      sqlitePath: tmpDbPath,
      redisUrl,
      simulatorEnabled: false,
      aiProvider: 'fallback',
    });
    node2 = await createKrikbuzzServer({
      port: 0,
      instanceId: 'node-2',
      sqlitePath: tmpDbPath,
      redisUrl,
      simulatorEnabled: false,
      aiProvider: 'fallback',
    });

    port1 = await node1.startListening(0);
    port2 = await node2.startListening(0);
  });

  afterAll(async () => {
    await node1.shutdown();
    await node2.shutdown();
    await redisBroker.close();
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(`${tmpDbPath}${suffix}`);
      } catch {
        // ignore
      }
    }
  });

  it('delivers ball simulated on Instance 1 to WS fan connected on Instance 2 via Redis Pub/Sub', async () => {
    const adminLogin = await request(node1.app).post('/api/auth/login').send({
      email: 'admin@krikbuzz.live',
      password: process.env.SEED_ADMIN_PASSWORD || 'AdminPass123!',
    });
    const adminToken = adminLogin.body.token;

    // Fan connects to Instance 2
    const wsClient2 = new WebSocket(`ws://127.0.0.1:${port2}/ws?matchId=demo`);
    const received: any[] = [];
    await new Promise<void>((resolve, reject) => {
      wsClient2.on('open', () => resolve());
      wsClient2.on('error', reject);
    });
    wsClient2.on('message', (raw) => {
      received.push(JSON.parse(String(raw)));
    });

    // Give Redis subscription a brief tick to settle
    await new Promise((r) => setTimeout(r, 80));

    // Admin simulates a ball on Instance 1
    const simRes = await request(node1.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ batterRuns: 6, extraType: null, isWicket: false });
    expect(simRes.status).toBe(200);
    const simulatedSeq = simRes.body.ball.seq;

    // Assert Instance 2 WS client receives the ball quickly via Redis Pub/Sub
    const start = Date.now();
    while (Date.now() - start < 2000) {
      if (received.some((m) => m.type === 'ball' && m.seq === simulatedSeq)) break;
      await new Promise((r) => setTimeout(r, 20));
    }

    wsClient2.close();
    const matched = received.find((m) => m.type === 'ball' && m.seq === simulatedSeq);
    expect(matched).toBeTruthy();
    expect(matched.ball.batterRuns).toBe(6);
  });
});
