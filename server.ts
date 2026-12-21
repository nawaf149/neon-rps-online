import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  parseClientMessage,
  RoomManager,
  type ServerToClientMessage,
} from './src/game/multiplayer.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json());

  const roomManager = new RoomManager();
  const sockets = new Map<string, WebSocket>();
  const aliveFlags = new Map<string, boolean>();

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', activeRooms: roomManager.size });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const send = (clientId: string, payload: ServerToClientMessage) => {
    const ws = sockets.get(clientId);
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Ignore send errors on closing sockets.
    }
  };

  const handleLeave = (clientId: string) => {
    const { remainingClientId } = roomManager.leaveRoom(clientId);
    if (remainingClientId) {
      send(remainingClientId, { type: 'opponent_left' });
    }
  };

  wss.on('connection', (ws) => {
    const clientId = crypto.randomUUID();
    sockets.set(clientId, ws);
    aliveFlags.set(clientId, true);

    ws.on('pong', () => {
      aliveFlags.set(clientId, true);
    });

    ws.on('message', (data) => {
      const raw = typeof data === 'string' ? data : data.toString('utf8');
      const message = parseClientMessage(raw);
      if (!message) {
        send(clientId, {
          type: 'room_error',
          code: 'INVALID_MESSAGE',
          message: 'طلب غير صالح.',
        });
        return;
      }

      switch (message.type) {
        case 'create_room': {
          const room = roomManager.createRoom(clientId);
          send(clientId, {
            type: 'room_created',
            code: room.code,
            role: 'host',
          });
          break;
        }

        case 'join_room': {
          const result = roomManager.joinRoom(clientId, message.code);
          if (!result.ok) {
            send(clientId, {
              type: 'room_error',
              code: result.errorCode,
              message: result.errorMessage,
            });
            return;
          }

          const { room } = result;
          const role = roomManager.getPlayerRole(room, clientId);
          if (!role) return;

          send(clientId, {
            type: 'room_joined',
            code: room.code,
            role,
            opponentConnected: room.guestId !== null,
            myScore: role === 'host' ? room.hostScore : room.guestScore,
            oppScore: role === 'host' ? room.guestScore : room.hostScore,
            draws: room.draws,
          });

          if (role === 'guest') {
            send(room.hostId, {
              type: 'opponent_joined',
              code: room.code,
            });
          }
          break;
        }

        case 'choice': {
          const room = roomManager.getRoomForClient(clientId);
          if (!room) {
            send(clientId, {
              type: 'room_error',
              code: 'NO_ROOM',
              message: 'أنت غير متصل بأي غرفة حالياً.',
            });
            return;
          }

          const currentRoundId = room.roundId;
          const result = roomManager.submitChoice(clientId, message.choice);
          if (!result.ok) {
            send(clientId, {
              type: 'room_error',
              code: result.errorCode ?? 'CHOICE_ERROR',
              message: result.errorMessage ?? 'تعذر تسجيل اختيارك.',
            });
            return;
          }

          send(clientId, {
            type: 'choice_locked',
            choice: message.choice,
            roundId: currentRoundId,
          });

          if (result.opponentNotifiedReady) {
            const oppId =
              room.hostId === clientId ? room.guestId : room.hostId;
            if (oppId) {
              send(oppId, {
                type: 'opponent_ready',
                roundId: currentRoundId,
              });
            }
          } else if (result.roundSnapshot) {
            const snap = result.roundSnapshot;
            send(room.hostId, {
              type: 'round_result',
              roundId: snap.roundId,
              myChoice: snap.hostChoice,
              oppChoice: snap.guestChoice,
              outcome: snap.hostOutcome,
              myScore: snap.hostScore,
              oppScore: snap.guestScore,
              draws: snap.draws,
            });
            if (room.guestId) {
              send(room.guestId, {
                type: 'round_result',
                roundId: snap.roundId,
                myChoice: snap.guestChoice,
                oppChoice: snap.hostChoice,
                outcome: snap.guestOutcome,
                myScore: snap.guestScore,
                oppScore: snap.hostScore,
                draws: snap.draws,
              });
            }
          }
          break;
        }

        case 'reset': {
          const room = roomManager.resetRoom(clientId);
          if (!room) return;
          const payload: ServerToClientMessage = {
            type: 'scores_reset',
            myScore: 0,
            oppScore: 0,
            draws: 0,
          };
          send(room.hostId, payload);
          if (room.guestId) {
            send(room.guestId, payload);
          }
          break;
        }

        case 'leave_room': {
          handleLeave(clientId);
          break;
        }
      }
    });

    ws.on('close', () => {
      handleLeave(clientId);
      sockets.delete(clientId);
      aliveFlags.delete(clientId);
    });

    ws.on('error', () => {
      handleLeave(clientId);
      sockets.delete(clientId);
      aliveFlags.delete(clientId);
    });
  });

  const heartbeat = setInterval(() => {
    for (const [clientId, ws] of sockets.entries()) {
      if (aliveFlags.get(clientId) === false) {
        ws.terminate();
        handleLeave(clientId);
        sockets.delete(clientId);
        aliveFlags.delete(clientId);
        continue;
      }
      aliveFlags.set(clientId, false);
      try {
        ws.ping();
      } catch {
        // Ignore ping errors on closing sockets.
      }
    }
    roomManager.pruneIdleRooms();
  }, 30000);

  server.on('close', () => {
    clearInterval(heartbeat);
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Neon RPS server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
