import { createServer, type Server as HttpServer } from 'node:http';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import cors from 'cors';
import { Server as ColyseusServer } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { monitor } from '@colyseus/monitor';
import {
  API_HEALTH_PATH,
  API_ROOMS_PATH,
  COLYSEUS_WS_PATH,
  ROOM_NAME,
} from '@ar-laser-tag/shared';
import {
  LaserTagRoom,
  getActiveRoomCount,
  lookupRoomByCode,
  normalizeRoomCode,
} from './rooms/LaserTagRoom.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export interface ServerBundle {
  app: Express;
  httpServer: HttpServer;
  gameServer: ColyseusServer;
  port: number;
  listen: () => Promise<number>;
  shutdown: () => Promise<void>;
}

export interface CreateServerOptions {
  port?: number;
  clientDistDir?: string;
  enableMonitor?: boolean;
  gracefullyShutdown?: boolean;
}

/**
 * Strips the `/colyseus` path prefix so Colyseus HTTP matchmake endpoints and WS upgrades
 * work seamlessly on a single port behind Vite proxy AND Cloudflare Quick Tunnel.
 */
function stripColyseusPrefix(url: string | undefined): string | undefined {
  if (!url) return url;
  if (url === COLYSEUS_WS_PATH) return '/';
  if (url.startsWith(`${COLYSEUS_WS_PATH}/`)) {
    return url.slice(COLYSEUS_WS_PATH.length);
  }
  if (url.startsWith(`${COLYSEUS_WS_PATH}?`)) {
    return `/${url.slice(COLYSEUS_WS_PATH.length)}`;
  }
  return url;
}

export function createLaserTagServer(options: CreateServerOptions = {}): ServerBundle {
  const port = options.port ?? Number(process.env.PORT || 2567);
  const clientDistDir =
    options.clientDistDir ?? resolve(__dirname, '..', '..', 'client', 'dist');
  const enableMonitor = options.enableMonitor ?? process.env.NODE_ENV !== 'production';

  const app = express();
  app.use(cors());
  app.use(express.json());

  // Health probe
  app.get(API_HEALTH_PATH, (_req, res) => {
    res.json({
      ok: true,
      service: 'ar-laser-tag',
      uptimeSec: Math.round(process.uptime()),
      activeRooms: getActiveRoomCount(),
      timestamp: Date.now(),
    });
  });

  // 4-char uppercase room code -> Colyseus roomId lookup
  app.get(`${API_ROOMS_PATH}/:code`, (req, res) => {
    const code = normalizeRoomCode(req.params.code ?? '');
    const room = lookupRoomByCode(code);
    if (!room) {
      res.status(404).json({
        error: 'ROOM_NOT_FOUND',
        roomCode: code,
      });
      return;
    }
    res.json(room);
  });

  if (enableMonitor) {
    app.use('/monitor', monitor());
  }

  const httpServer = createServer(app);

  // Strip `/colyseus` prefix BEFORE Colyseus 0.18 prepended HTTP router & WS upgrade listeners
  const originalEmit = httpServer.emit.bind(httpServer);
  httpServer.emit = ((event: string | symbol, ...args: unknown[]): boolean => {
    if (
      (event === 'request' || event === 'upgrade') &&
      args[0] &&
      typeof args[0] === 'object'
    ) {
      const req = args[0] as { url?: string };
      if (
        req.url === COLYSEUS_WS_PATH ||
        req.url?.startsWith(`${COLYSEUS_WS_PATH}/`) ||
        req.url?.startsWith(`${COLYSEUS_WS_PATH}?`)
      ) {
        req.url = stripColyseusPrefix(req.url);
      }
    }
    return (originalEmit as (ev: string | symbol, ...rest: unknown[]) => boolean)(event, ...args);
  }) as typeof httpServer.emit;

  const transport = new WebSocketTransport({
    server: httpServer,
  });

  const gameServer = new ColyseusServer({
    transport,
    greet: false,
    gracefullyShutdown: options.gracefullyShutdown ?? false,
  });

  gameServer.define(ROOM_NAME, LaserTagRoom);

  // Serve built client bundle in production so one Cloudflare tunnel serves everything
  const indexHtmlPath = resolve(clientDistDir, 'index.html');
  if (existsSync(indexHtmlPath)) {
    app.use(express.static(clientDistDir));
    app.get('*', (req, res, next) => {
      if (
        req.path.startsWith('/api/') ||
        req.path.startsWith('/matchmake') ||
        req.path.startsWith(COLYSEUS_WS_PATH) ||
        req.path.startsWith('/monitor')
      ) {
        next();
        return;
      }
      res.sendFile(indexHtmlPath);
    });
  }

  const listen = async (): Promise<number> => {
    await gameServer.listen(port);
    const addr = httpServer.address();
    if (addr && typeof addr === 'object') {
      return addr.port;
    }
    return port;
  };

  const shutdown = async (): Promise<void> => {
    await gameServer.gracefullyShutdown(false);
  };

  return {
    app,
    httpServer,
    gameServer,
    port,
    listen,
    shutdown,
  };
}

// Direct CLI execution guard (skip when imported by Vitest)
const isMainModule =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(__filename);

if (isMainModule) {
  const bundle = createLaserTagServer({ gracefullyShutdown: true });
  bundle
    .listen()
    .then((boundPort) => {
      console.log(
        `[ar-laser-tag/server] Listening on http://0.0.0.0:${boundPort} (WS: ${COLYSEUS_WS_PATH}, Room: ${ROOM_NAME})`,
      );
    })
    .catch((err) => {
      console.error('[ar-laser-tag/server] Failed to start:', err);
      process.exit(1);
    });
}
