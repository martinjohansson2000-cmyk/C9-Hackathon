import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

export const GRID_OPEN_ACCESS_GRAPHQL_ENDPOINT = 'https://api-op.grid.gg/central-data/graphql';

const GRID_GRAPHQL_PATH = '/api/grid/graphql';
const MAX_REQUEST_BYTES = 1_000_000;

type MiddlewareNext = (error?: Error) => void;
type ProxyOptions = { endpoint?: string; fetchImpl?: typeof fetch };

class InvalidGraphqlRequest extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.statusCode = statusCode;
  }
}

function sendJson(response: ServerResponse, statusCode: number, body: unknown) {
  response.statusCode = statusCode;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(body));
}

async function readGraphqlRequest(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  let byteLength = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    byteLength += bytes.length;
    if (byteLength > MAX_REQUEST_BYTES) throw new InvalidGraphqlRequest('GraphQL request is too large', 413);
    chunks.push(bytes);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new InvalidGraphqlRequest('Expected a JSON GraphQL request', 400);
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new InvalidGraphqlRequest('Expected a GraphQL request object', 400);
  }

  const record = payload as Record<string, unknown>;
  if (typeof record.query !== 'string' || !record.query.trim()) {
    throw new InvalidGraphqlRequest('A GraphQL query is required', 400);
  }
  if (record.variables !== undefined && (!record.variables || typeof record.variables !== 'object' || Array.isArray(record.variables))) {
    throw new InvalidGraphqlRequest('GraphQL variables must be an object', 400);
  }
  if (record.operationName !== undefined && typeof record.operationName !== 'string') {
    throw new InvalidGraphqlRequest('GraphQL operationName must be a string', 400);
  }

  return {
    query: record.query,
    ...(record.variables !== undefined ? { variables: record.variables } : {}),
    ...(record.operationName !== undefined ? { operationName: record.operationName } : {}),
  };
}

export function createGridGraphqlProxyMiddleware({
  endpoint = GRID_OPEN_ACCESS_GRAPHQL_ENDPOINT,
  fetchImpl = fetch,
}: ProxyOptions = {}) {
  return async (request: IncomingMessage, response: ServerResponse, next: MiddlewareNext) => {
    if (request.method !== 'POST' || !request.url) return next();

    let pathname: string;
    try {
      pathname = new URL(request.url, 'http://localhost').pathname;
    } catch {
      return next();
    }
    if (pathname !== GRID_GRAPHQL_PATH) return next();

    const origin = request.headers.origin;
    if (typeof origin === 'string') {
      try {
        const parsedOrigin = new URL(origin);
        if (!['http:', 'https:'].includes(parsedOrigin.protocol) || parsedOrigin.host !== request.headers.host) {
          return sendJson(response, 403, { error: 'Cross-origin GRID requests are not allowed' });
        }
      } catch {
        return sendJson(response, 403, { error: 'Invalid request origin' });
      }
    }

    const apiKey = process.env.GRID_API_KEY?.trim();
    if (!apiKey) return sendJson(response, 503, { error: 'GRID API key is not configured for the dev server' });

    if (!request.headers['content-type']?.toLowerCase().includes('application/json')) {
      return sendJson(response, 415, { error: 'Expected application/json' });
    }

    let body: Awaited<ReturnType<typeof readGraphqlRequest>>;
    try {
      body = await readGraphqlRequest(request);
    } catch (error) {
      const statusCode = error instanceof InvalidGraphqlRequest ? error.statusCode : 400;
      const message = error instanceof InvalidGraphqlRequest ? error.message : 'Unable to read GraphQL request';
      return sendJson(response, statusCode, { error: message });
    }

    try {
      const upstream = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
      const responseBody = await upstream.text();
      response.statusCode = upstream.status;
      response.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json; charset=utf-8');
      response.setHeader('Cache-Control', 'no-store');
      response.end(responseBody);
    } catch {
      sendJson(response, 502, { error: 'GRID GraphQL request failed' });
    }
  };
}

export function createGridGraphqlProxyPlugin(options: ProxyOptions = {}): Plugin {
  const middleware = createGridGraphqlProxyMiddleware(options);
  return {
    name: 'grid-central-data-graphql-proxy',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        void middleware(request, response, next);
      });
    },
  };
}