// SPDX-License-Identifier: MIT-0
import { randomUUID } from 'node:crypto';
import { Transform } from 'node:stream';
import type { Writable } from 'node:stream';
import fastify, { LogController } from 'fastify';
import type { Settings } from './config.js';

const requests = /^[a-zA-Z0-9_.-]{1,128}$/;
const probeHeaders = {
  'cache-control': 'no-store',
  'content-type': 'text/plain; charset=utf-8',
};

function textOutput(destination: Writable) {
  const stream = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      const parsed: unknown = JSON.parse(chunk.toString());
      if (typeof parsed !== 'object' || parsed === null || !('msg' in parsed)) {
        callback(null, chunk);
        return;
      }
      const { msg, ...fields } = parsed;
      callback(
        null,
        `${typeof msg === 'string' ? msg : 'event'} ${JSON.stringify(fields)}\n`,
      );
    },
  });
  stream.pipe(destination, { end: false });
  return stream;
}

export function createService(
  config: Settings,
  destination: Writable = process.stdout,
) {
  let accepting = false;
  let shutdown: Promise<void> | undefined;
  const app = fastify({
    http: {
      maxHeaderSize: config.maxHeader,
      headersTimeout: config.headerTimeout,
      connectionsCheckingInterval: Math.min(1000, config.headerTimeout),
    },
    connectionTimeout: config.handlerTimeout,
    requestTimeout: config.readTimeout,
    handlerTimeout: config.handlerTimeout,
    keepAliveTimeout: config.idleTimeout,
    bodyLimit: config.maxBody,
    trustProxy: false,
    logController: new LogController({ disableRequestLogging: true }),
    requestIdHeader: false,
    genReqId(request) {
      const id = request.headers['x-request-id'];
      return typeof id === 'string' && requests.test(id) ? id : randomUUID();
    },
    logger: {
      level: config.logLevel,
      base: { service_name: config.name, service_version: config.version },
      stream:
        config.logFormat === 'text' ? textOutput(destination) : destination,
    },
    forceCloseConnections: 'idle',
    return503OnClosing: false,
  });
  app.addHook('onReady', () => {
    accepting = shutdown === undefined;
    return Promise.resolve();
  });
  app.addHook('onRequest', (request, reply, done) => {
    reply.header('x-request-id', request.id);
    reply.header('x-content-type-options', 'nosniff');
    if (
      shutdown &&
      request.routeOptions.url !== '/healthz' &&
      request.routeOptions.url !== '/readyz'
    ) {
      void reply.code(503).send({ error: 'server is shutting down' });
      return;
    }
    done();
  });
  app.addHook('onResponse', (request, reply, done) => {
    request.log.info(
      {
        request_id: request.id,
        route: request.routeOptions.url ?? 'unmatched',
        status: reply.statusCode,
        duration_ms: reply.elapsedTime,
      },
      'request completed',
    );
    done();
  });
  app.setErrorHandler((error, request, reply) => {
    const code =
      error instanceof Error && 'statusCode' in error
        ? error.statusCode
        : undefined;
    const status =
      typeof code === 'number' &&
      Number.isInteger(code) &&
      code >= 400 &&
      code < 600
        ? code
        : 500;
    if (status >= 500) {
      request.log.error(
        {
          request_id: request.id,
          error_type:
            error instanceof Error ? error.constructor.name : typeof error,
        },
        'request failed',
      );
    }
    return reply.code(status).send({
      error:
        status === 413
          ? 'request body too large'
          : status >= 500
            ? 'server error'
            : 'invalid request',
    });
  });
  app.setNotFoundHandler((request, reply) => {
    const pathname = request.url.split('?', 1)[0];
    if (pathname === '/healthz' || pathname === '/readyz') {
      return reply
        .header('allow', 'GET, HEAD')
        .code(405)
        .send({ error: 'method not allowed' });
    }
    return reply.code(404).send({ error: 'not found' });
  });
  app.get('/healthz', (_request, reply) =>
    reply.headers(probeHeaders).send('ok\n'),
  );
  app.get('/readyz', (_request, reply) =>
    reply
      .headers(probeHeaders)
      .code(accepting ? 200 : 503)
      .send(accepting ? 'ok\n' : 'not ready\n'),
  );

  function drain() {
    accepting = false;
    shutdown ??= new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(() => {
        app.server.closeAllConnections();
        reject(new Error('shutdown deadline exceeded'));
      }, config.shutdownTimeout);
      app
        .close()
        .then(resolve, reject)
        .finally(() => clearTimeout(deadline))
        .catch(reject);
    });
    return shutdown;
  }
  return { app, ready: () => accepting, drain };
}
