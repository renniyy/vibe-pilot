import * as http from 'node:http';
import { Readable } from 'node:stream';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { buildServer } from './mcp.js';
import { VERSION } from './version.js';

/** Body larger than this is rejected before buffering (MCP requests are small). */
const MAX_BODY_BYTES = 4 * 1024 * 1024;

function diag(msg: string): void {
  process.stderr.write(`[vibe-pilot] ${msg}\n`);
}

/** Constant-time comparison of two strings (hash first to hide length). */
function constantTimeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a, 'utf8').digest();
  const hb = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(ha, hb);
}

export interface HttpServerOptions {
  port: number;
  host: string;
  /** URL path the MCP endpoint is served on (default '/mcp'). */
  endpointPath: string;
  /** Optional bearer token required on every request. */
  token?: string;
}

function readBody(req: http.IncomingMessage, cap: number): Promise<Buffer | undefined> {
  return new Promise((resolve, reject) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'DELETE') {
      resolve(undefined);
      return;
    }
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > cap) {
        reject(new Error(`request body exceeds ${cap} bytes`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * Start the vibe-pilot MCP server over Streamable HTTP (spec 2026-07-28).
 *
 * The handler is created per request via `createMcpHandler` and serves both
 * eras on the wire: modern stateless-core requests natively, and legacy
 * 2025-era `initialize` traffic through the per-request stateless fallback
 * (`legacy: 'stateless'` is the SDK default and is pinned here explicitly).
 *
 * Authentication: when a token is configured, every request must carry
 * `Authorization: Bearer <token>`; the comparison is constant-time and
 * failures answer 401 with a `WWW-Authenticate: Bearer` challenge header.
 * Loopback binding without a token is allowed (single-user local tool);
 * binding a non-loopback host without a token is refused by the CLI.
 */
export async function startHttpServer(opts: HttpServerOptions): Promise<http.Server> {
  const handler = createMcpHandler(() => buildServer(), {
    legacy: 'stateless',
    onerror: (error) => diag(`http handler error: ${error.message}`),
  });

  const server = http.createServer(async (req, res) => {
    try {
      const url = `http://${req.headers.host ?? `${opts.host}:${opts.port}`}${req.url ?? '/'}`;
      const pathname = (req.url ?? '/').split('?')[0]!;
      if (pathname !== opts.endpointPath) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('not found');
        return;
      }

      if (opts.token) {
        const provided = req.headers.authorization ?? '';
        if (!constantTimeEqual(provided, `Bearer ${opts.token}`)) {
          res.writeHead(401, {
            'www-authenticate': 'Bearer',
            'content-type': 'text/plain',
          });
          res.end('unauthorized');
          return;
        }
      }

      const body = await readBody(req, MAX_BODY_BYTES);
      const request = new Request(url, {
        method: req.method,
        headers: req.headers as Record<string, string>,
        ...(body && body.length > 0 ? { body: new Uint8Array(body) } : {}),
      });
      const response = await handler.fetch(request);

      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key] = value;
      });
      res.writeHead(response.status, headers);
      if (response.body) {
        Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]).pipe(res);
      } else {
        res.end();
      }
    } catch (err) {
      diag(`http request error: ${(err as Error).message}`);
      if (!res.headersSent) {
        res.writeHead(413, { 'content-type': 'text/plain' });
      }
      res.end('request rejected');
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  diag(
    `vibe-pilot MCP server v${VERSION} listening on http://${opts.host}:${opts.port}${opts.endpointPath}` +
      ` (dual-era: 2026-07-28 + legacy initialize; ${opts.token ? 'bearer auth on' : 'no auth'})`,
  );
  return server;
}
