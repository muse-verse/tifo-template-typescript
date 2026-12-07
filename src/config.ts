// SPDX-License-Identifier: MIT-0
type Environment = Readonly<Record<string, string | undefined>>;

function numberValue(
  env: Environment,
  name: string,
  fallback: number,
  max: number,
) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new Error(`${name} must be an integer from 1 to ${max}`);
  }
  return value;
}

function duration(env: Environment, name: string, fallback: number) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const match = /^(\d+)(ms|s|m)$/.exec(raw);
  const unit = match?.[2];
  const value =
    Number(match?.[1]) * (unit === 'm' ? 60_000 : unit === 's' ? 1000 : 1);
  if (!Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647) {
    throw new Error(`${name} must be a positive duration, such as 10s`);
  }
  return value;
}

function choice<T extends string>(
  env: Environment,
  name: string,
  fallback: T,
  options: readonly T[],
) {
  const raw = env[name]?.toLowerCase();
  if (!raw) return fallback;
  const value = options.find((option) => option === raw);
  if (value === undefined)
    throw new Error(`${name} must be one of: ${options.join(', ')}`);
  return value;
}

export function settings(env: Environment) {
  const headerTimeout = duration(env, 'HTTP_READ_HEADER_TIMEOUT', 5_000);
  const readTimeout = duration(env, 'HTTP_READ_TIMEOUT', 15_000);
  if (headerTimeout > readTimeout) {
    throw new Error(
      'HTTP_READ_HEADER_TIMEOUT must not exceed HTTP_READ_TIMEOUT',
    );
  }
  return {
    port: numberValue(env, 'PORT', 8080, 65_535),
    logLevel: choice(env, 'LOG_LEVEL', 'info', [
      'debug',
      'info',
      'warn',
      'error',
    ]),
    logFormat: choice(env, 'LOG_FORMAT', 'json', ['json', 'text']),
    name: env.SERVICE_NAME || 'service',
    version: env.SERVICE_VERSION || '0.0.0-dev',
    shutdownTimeout: duration(env, 'SHUTDOWN_TIMEOUT', 10_000),
    headerTimeout,
    readTimeout,
    handlerTimeout: duration(env, 'HTTP_WRITE_TIMEOUT', 30_000),
    idleTimeout: duration(env, 'HTTP_IDLE_TIMEOUT', 60_000),
    maxHeader: numberValue(env, 'HTTP_MAX_HEADER_BYTES', 16_384, 1_048_576),
    maxBody: numberValue(env, 'HTTP_MAX_BODY_BYTES', 1_048_576, 2_147_483_647),
  };
}

export type Settings = ReturnType<typeof settings>;
