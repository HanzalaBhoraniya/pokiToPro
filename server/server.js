import express from 'express';
import http from 'http';
import { Server as SocketIOServer } from 'socket.io';
import cors from 'cors';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 3000;
const app = express();
const httpServer = http.createServer(app);

// Enable CORS (*) for all HTTP routes and Socket.IO
app.use(cors({ origin: '*', methods: ['GET', 'POST', 'OPTIONS'] }));
app.use(express.json());

const io = new SocketIOServer(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  },
  transports: ['websocket', 'polling'],
  pingInterval: 10000,
  pingTimeout: 20000
});

function detectLocalLanIp() {
  try {
    const interfaces = os.networkInterfaces();
    const candidates = [];
    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name] || []) {
        const isIPv4 = iface.family === 'IPv4' || iface.family === 4;
        if (isIPv4 && !iface.internal && iface.address) {
          candidates.push(iface.address);
        }
      }
    }
    // Prefer standard private Wi-Fi LAN ranges (192.168.x.x, 10.x.x.x, 172.16-31.x.x)
    const privateLan = candidates.find(
      (ip) => ip.startsWith('192.168.') || ip.startsWith('10.') || /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)
    );
    return privateLan || candidates[0] || 'localhost';
  } catch (_err) {
    return 'localhost';
  }
}

// Path to master games.json
const gamesJsonPath = path.join(__dirname, 'data', 'games.json');

// GET /games.json — Live game catalog with CORS (*)
app.get('/games.json', (req, res) => {
  try {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const raw = fs.readFileSync(gamesJsonPath, 'utf-8');
    const origin = req.get('origin') || '';
    const host = req.get('x-forwarded-host') || req.get('host') || '';
    const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();

    // If requested cross-origin (e.g. from https://poki.com), expand relative /assets/... paths
    // to absolute server URLs so images resolve reliably even on un-reloaded extensions.
    if (origin && host && !origin.includes(host)) {
      const games = JSON.parse(raw).map((g) => {
        if (g && typeof g.thumbnail === 'string' && g.thumbnail.startsWith('/assets/')) {
          return {
            ...g,
            thumbnail: `${proto}://${host}${g.thumbnail}`
          };
        }
        return g;
      });
      res.json(games);
      return;
    }

    res.send(raw);
  } catch (err) {
    console.error('[Server] Error reading games.json:', err);
    res.status(500).json({ error: 'Failed to load games.json' });
  }
});

// GET /api/network-info — Smart Local Wi-Fi QR Discovery
app.get('/api/network-info', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const lanIp = detectLocalLanIp();
  const localControllerBaseUrl = `http://${lanIp}:${PORT}/controller/`;
  res.json({
    lanIp,
    port: PORT,
    localControllerBaseUrl
  });
});

// Health / status endpoint
app.get('/api/status', (req, res) => {
  res.json({
    status: 'ok',
    service: 'Poki to Pro Signaling & Relay Server',
    lanIp: detectLocalLanIp(),
    activeRooms: rooms.size,
    uptimeSeconds: Math.floor(process.uptime())
  });
});

// Serve static assets from server/public/
const publicDir = path.join(__dirname, 'public');

// Serve /controller directly (200 OK without 301 redirect)
app.get(['/controller', '/controller/'], (req, res) => {
  res.sendFile(path.join(publicDir, 'controller', 'index.html'));
});

app.use(express.static(publicDir));

// ---------------------------------------------------------------------------
// Open Multi-Room Matchmaker & WebSocket Fallback Relay
// ---------------------------------------------------------------------------
// Room structure:
// {
//   code: 'ABCD',
//   hostSocketId: string | null,
//   controllerSocketId: string | null,
//   state: { mode: 'lobby' | 'playing', game: object | null, muted: boolean },
//   createdAt: number,
//   cleanupTimer: NodeJS.Timeout | null
// }
const rooms = new Map();
const socketToRoom = new Map(); // socket.id -> { code, role: 'host' | 'controller' }

const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // 24 unambiguous uppercase letters

function generateUniqueRoomCode() {
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += ROOM_CHARS.charAt(Math.floor(Math.random() * ROOM_CHARS.length));
    }
    if (!rooms.has(code)) {
      return code;
    }
  }
  // Fallback random 4-char A-Z
  return Array.from({ length: 4 }, () =>
    String.fromCharCode(65 + Math.floor(Math.random() * 26))
  ).join('');
}

function normalizeRoomCode(input) {
  if (!input) return '';
  let raw = '';
  if (typeof input === 'string') {
    raw = input;
  } else if (typeof input === 'object') {
    raw = String(input.roomCode || input.code || input.room || '');
  }
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 4);
}

io.on('connection', (socket) => {
  // 1. Host creates or reclaims a 4-letter Room Code
  socket.on('host:create-room', (payload, ack) => {
    // Handle optional signature host:create-room(ack)
    if (typeof payload === 'function') {
      ack = payload;
      payload = {};
    }

    const requestedCode = normalizeRoomCode(payload);
    let code = '';

    if (requestedCode && requestedCode.length === 4) {
      code = requestedCode;
      const existing = rooms.get(requestedCode);
      if (existing && existing.hostSocketId && existing.hostSocketId !== socket.id) {
        const oldHostSocket = io.sockets.sockets.get(existing.hostSocketId);
        if (oldHostSocket) {
          oldHostSocket.leave(`room:${requestedCode}`);
          oldHostSocket.emit('room:error', {
            ok: false,
            error: 'Room reclaimed by a newer host session.'
          });
        }
        socketToRoom.delete(existing.hostSocketId);
      }
    }

    if (!code) {
      code = generateUniqueRoomCode();
    }

    // Bug #15 fix: Leave any previous room this host socket was registered in
    const prevMeta = socketToRoom.get(socket.id);
    if (prevMeta && prevMeta.code !== code) {
      socket.leave(`room:${prevMeta.code}`);
      const prevRoom = rooms.get(prevMeta.code);
      if (prevRoom && prevRoom.hostSocketId === socket.id) {
        prevRoom.hostSocketId = null;
        if (prevRoom.controllerSocketId) {
          io.to(prevRoom.controllerSocketId).emit('host:disconnected', {
            roomCode: prevMeta.code,
            code: prevMeta.code
          });
        }
      }
    }

    const existingRoom = rooms.get(code);
    if (existingRoom && existingRoom.cleanupTimer) {
      clearTimeout(existingRoom.cleanupTimer);
      existingRoom.cleanupTimer = null;
    }

    const initialState = payload?.state || existingRoom?.state || {
      mode: 'lobby',
      game: null,
      muted: false
    };

    const room = {
      code,
      hostSocketId: socket.id,
      controllerSocketId: existingRoom?.controllerSocketId || null,
      state: initialState,
      createdAt: existingRoom?.createdAt || Date.now(),
      cleanupTimer: null
    };

    rooms.set(code, room);
    socketToRoom.set(socket.id, { code, role: 'host' });
    socket.join(`room:${code}`);

    const response = {
      ok: true,
      roomCode: code,
      code,
      controllerConnected: Boolean(room.controllerSocketId),
      state: room.state
    };

    socket.emit('room:created', response);
    if (typeof ack === 'function') ack(response);

    // If a controller was already waiting in this room (e.g. host reconnected), notify both
    if (room.controllerSocketId) {
      io.to(room.controllerSocketId).emit('host:connected', {
        roomCode: code,
        code,
        state: room.state
      });
      socket.emit('controller:connected', {
        roomCode: code,
        code,
        controllerId: room.controllerSocketId
      });
    }
  });

  // 2. Mobile PWA Controller joins an existing 4-letter Room Code
  socket.on('controller:join-room', (payload, ack) => {
    if (typeof payload === 'function') {
      ack = payload;
      payload = {};
    }

    const code = normalizeRoomCode(payload);
    if (!code || code.length !== 4) {
      const errResp = { ok: false, error: 'Enter a valid 4-letter Room Code.' };
      socket.emit('room:error', errResp);
      if (typeof ack === 'function') ack(errResp);
      return;
    }

    let room = rooms.get(code);
    if (!room) {
      if (!payload || !payload.silentReconnect) {
        const notFoundResp = {
          ok: false,
          error: 'Room not found. Check the 4-letter code on your TV.'
        };
        socket.emit('room:error', notFoundResp);
        if (typeof ack === 'function') ack(notFoundResp);
        return;
      }

      room = {
        code,
        hostSocketId: null,
        controllerSocketId: socket.id,
        state: {
          mode: 'lobby',
          game: null,
          muted: false
        },
        createdAt: Date.now(),
        cleanupTimer: null
      };
      rooms.set(code, room);
    }

    // If the room has no active host, ensure a 60s cleanup timer is armed so headless rooms never leak
    if (!room.hostSocketId) {
      if (room.cleanupTimer) {
        clearTimeout(room.cleanupTimer);
      }
      room.cleanupTimer = setTimeout(() => {
        const current = rooms.get(code);
        if (current && !current.hostSocketId) {
          if (current.controllerSocketId) {
            socketToRoom.delete(current.controllerSocketId);
          }
          rooms.delete(code);
        }
      }, 60000);
    } else if (room.cleanupTimer) {
      clearTimeout(room.cleanupTimer);
      room.cleanupTimer = null;
    }

    // Leave any previous room this controller was in
    const prev = socketToRoom.get(socket.id);
    if (prev && prev.code !== code) {
      socket.leave(`room:${prev.code}`);
      const prevRoom = rooms.get(prev.code);
      if (prevRoom && prevRoom.controllerSocketId === socket.id) {
        prevRoom.controllerSocketId = null;
        if (prevRoom.hostSocketId) {
          io.to(prevRoom.hostSocketId).emit('controller:disconnected', { roomCode: prev.code });
        }
      }
    }

    // Bug #14 fix: Evict any previously connected controller from room:${code} before replacing
    if (room.controllerSocketId && room.controllerSocketId !== socket.id) {
      const oldControllerId = room.controllerSocketId;
      const oldSocket = io.sockets.sockets.get(oldControllerId);
      if (oldSocket) {
        oldSocket.leave(`room:${code}`);
        oldSocket.emit('room:error', {
          ok: false,
          error: 'Another controller paired with this room.'
        });
      }
      socketToRoom.delete(oldControllerId);
    }

    room.controllerSocketId = socket.id;
    socketToRoom.set(socket.id, { code, role: 'controller' });
    socket.join(`room:${code}`);

    const joinResp = {
      ok: true,
      roomCode: code,
      code,
      hostConnected: Boolean(room.hostSocketId),
      state: room.state
    };

    socket.emit('room:joined', joinResp);
    if (typeof ack === 'function') ack(joinResp);

    // Notify Host PC so it can initiate WebRTC offer or send latest state
    if (room.hostSocketId) {
      io.to(room.hostSocketId).emit('controller:connected', {
        roomCode: code,
        code,
        controllerId: socket.id,
        hasOpenP2P: Boolean(payload && payload.hasOpenP2P)
      });
    }
  });

  // 3. WebRTC Signaling Handshake Events (Bug #13 fix: strict room membership & role verification)
  socket.on('webrtc:offer', (payload = {}) => {
    const meta = socketToRoom.get(socket.id);
    if (!meta || meta.role !== 'host') return;
    const room = rooms.get(meta.code);
    if (!room || room.hostSocketId !== socket.id) return;

    if (room.controllerSocketId) {
      io.to(room.controllerSocketId).emit('webrtc:offer', {
        ...payload,
        roomCode: meta.code,
        from: socket.id
      });
    }
  });

  socket.on('webrtc:answer', (payload = {}) => {
    const meta = socketToRoom.get(socket.id);
    if (!meta || meta.role !== 'controller') return;
    const room = rooms.get(meta.code);
    if (!room || room.controllerSocketId !== socket.id) return;

    if (room.hostSocketId) {
      io.to(room.hostSocketId).emit('webrtc:answer', {
        ...payload,
        roomCode: meta.code,
        from: socket.id
      });
    }
  });

  socket.on('webrtc:ice', (payload = {}) => {
    const meta = socketToRoom.get(socket.id);
    if (!meta || !meta.code) return;
    const room = rooms.get(meta.code);
    if (!room) return;
    if (meta.role === 'host' && room.hostSocketId === socket.id && room.controllerSocketId) {
      io.to(room.controllerSocketId).emit('webrtc:ice', {
        ...payload,
        roomCode: meta.code,
        from: socket.id
      });
    } else if (
      meta.role === 'controller' &&
      room.controllerSocketId === socket.id &&
      room.hostSocketId
    ) {
      io.to(room.hostSocketId).emit('webrtc:ice', {
        ...payload,
        roomCode: meta.code,
        from: socket.id
      });
    }
  });

  // 4. WebSocket Fallback Relay Events (strictly authenticated by socketToRoom membership)
  socket.on('relay:input', (payload = {}) => {
    const meta = socketToRoom.get(socket.id);
    if (!meta || meta.role !== 'controller') return;
    const room = rooms.get(meta.code);
    if (!room || room.controllerSocketId !== socket.id || !room.hostSocketId) return;
    io.to(room.hostSocketId).emit('relay:input', {
      ...payload,
      roomCode: meta.code
    });
  });

  socket.on('relay:state', (payload = {}) => {
    const meta = socketToRoom.get(socket.id);
    if (!meta || meta.role !== 'host') return;
    const room = rooms.get(meta.code);
    if (!room || room.hostSocketId !== socket.id) return;

    const nextGame =
      'game' in payload ? payload.game : room.state?.game ?? null;
    room.state = {
      ...room.state,
      ...payload,
      game: nextGame,
      roomCode: meta.code
    };

    if (room.controllerSocketId) {
      io.to(room.controllerSocketId).emit('relay:state', room.state);
    }
  });

  socket.on('relay:ping', (payload = {}) => {
    const meta = socketToRoom.get(socket.id);
    if (!meta || !meta.code) return;
    const room = rooms.get(meta.code);
    if (!room) return;
    const peerSocketId =
      meta.role === 'controller' ? room.hostSocketId : room.controllerSocketId;
    if (peerSocketId) {
      io.to(peerSocketId).emit('relay:ping', { ...payload, roomCode: meta.code, from: socket.id });
    } else {
      socket.emit('relay:pong', { ...payload, roomCode: meta.code });
    }
  });

  socket.on('relay:pong', (payload = {}) => {
    const meta = socketToRoom.get(socket.id);
    if (!meta || !meta.code) return;
    const room = rooms.get(meta.code);
    if (!room) return;
    const peerSocketId =
      meta.role === 'controller' ? room.hostSocketId : room.controllerSocketId;
    if (peerSocketId) {
      io.to(peerSocketId).emit('relay:pong', { ...payload, roomCode: meta.code });
    }
  });

  // 5. Disconnect handling with grace period for Host navigation/reload
  socket.on('disconnect', () => {
    const meta = socketToRoom.get(socket.id);
    if (!meta) return;
    socketToRoom.delete(socket.id);

    const room = rooms.get(meta.code);
    if (!room) return;

    if (meta.role === 'controller' && room.controllerSocketId === socket.id) {
      room.controllerSocketId = null;
      if (room.hostSocketId) {
        io.to(room.hostSocketId).emit('controller:disconnected', {
          roomCode: meta.code,
          code: meta.code
        });
      }
    } else if (meta.role === 'host' && room.hostSocketId === socket.id) {
      room.hostSocketId = null;
      if (room.controllerSocketId) {
        io.to(room.controllerSocketId).emit('host:disconnected', {
          roomCode: meta.code,
          code: meta.code
        });
      }
      // Keep room code reserved for 60 seconds in case host reconnects
      room.cleanupTimer = setTimeout(() => {
        const current = rooms.get(meta.code);
        if (current && !current.hostSocketId) {
          rooms.delete(meta.code);
        }
      }, 60000);
    }
  });
});

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`[Poki to Pro] Signaling & Relay Server listening on http://0.0.0.0:${PORT}`);
});
