import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { defineServer, defineRoom, matchMaker } from 'colyseus';
import { HeavenRoom } from './HeavenRoom.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 2567);
const dist = path.resolve(__dirname, '../dist');

const server = defineServer({
  rooms: { heaven: defineRoom(HeavenRoom) },
  greet: false,
  express: (app) => {
    // Live lobby list (in-memory rooms only).
    app.get('/api/rooms', async (_req, res) => {
      const rooms = await matchMaker.query({ name: 'heaven' });
      res.json(rooms.filter((r: any) => r.metadata?.code && !r.metadata.practice && !r.private && r.metadata.online !== 0).map((r: any) => ({
        roomId: r.roomId, code: r.metadata.code, host: r.metadata.host, phase: r.metadata.phase,
        players: r.clients, max: r.maxClients, locked: r.locked,
      })));
    });
    app.get('/api/health', (_req, res) => res.json({ ok: true }));
    if (fs.existsSync(dist)) {
      app.use(express.static(dist, { maxAge: '1h', index: 'index.html' }));
    }
  },
});

server.listen(port).then(() => {
  console.log(`[heavenascenders] server listening on :${port}${fs.existsSync(dist) ? ' (serving dist/)' : ''}`);
});
