import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const compose = execFileSync('docker', [
  'compose', '--env-file', 'infra/production/.env.production.example',
  '-f', 'infra/production/compose.yaml', 'config', '--format', 'json',
], { encoding: 'utf8' });
const config = JSON.parse(compose);
const services = config.services;

for (const required of ['postgres', 'redis', 'migrate', 'api', 'solver-worker', 'web', 'ingress']) {
  assert.ok(services[required], `missing service ${required}`);
}

for (const name of ['postgres', 'redis', 'migrate', 'api', 'solver-worker', 'web']) {
  assert.equal(services[name].ports, undefined, `${name} must not publish a host port`);
}
assert.deepEqual(services.ingress.ports.map(({ target }) => target).sort(), [8080, 8443]);
assert.equal(config.networks.backend.internal, true, 'backend network must not have an external route');
assert.ok(services.postgres.volumes.some(({ source }) => source === 'production_postgres_data'));
assert.ok(services.redis.volumes.some(({ source }) => source === 'production_redis_data'));
assert.ok(services.postgres.volumes.some(({ target }) => target === '/docker-entrypoint-initdb.d/10-create-app-role.sh'));
assert.match(services.redis.command.join(' '), /--appendonly yes/);
assert.match(services.redis.command.join(' '), /--appendfsync everysec/);
assert.equal(services.api.environment.DATABASE_URL, services['solver-worker'].environment.DATABASE_URL);
assert.notEqual(services.api.environment.DATABASE_URL, services.migrate.environment.DATABASE_URL,
  'application runtime credentials must be distinct from migration credentials');

for (const name of ['api', 'solver-worker', 'web', 'ingress']) {
  assert.equal(services[name].read_only, true, `${name} should use a read-only root filesystem`);
  assert.ok(services[name].tmpfs?.length, `${name} must declare runtime scratch storage`);
  assert.ok(services[name].healthcheck, `${name} must have a healthcheck`);
  assert.ok(services[name].mem_limit, `${name} must have a memory limit`);
  assert.ok(services[name].cpus, `${name} must have a CPU limit`);
  assert.equal(services[name].restart, 'unless-stopped', `${name} restart policy is missing`);
}

assert.equal(services.api.image, services['solver-worker'].image, 'worker should reuse the API release image');
assert.match(services.api.image, /:[^/]+$/);
assert.doesNotMatch(services.api.image, /:latest$/);
assert.equal(services.migrate.command[1], 'migrate');
assert.equal(services.migrate.command[2], 'deploy');
assert.ok(services.api.depends_on.migrate, 'API must wait for the one-shot migration');

const apiDockerfile = readFileSync('apps/api/Dockerfile', 'utf8');
const webDockerfile = readFileSync('apps/web/Dockerfile', 'utf8');
const ingressDockerfile = readFileSync('infra/production/nginx/Dockerfile', 'utf8');
const solverLock = readFileSync('apps/solver/requirements.lock', 'utf8');
assert.match(apiDockerfile, /USER node/);
assert.match(webDockerfile, /USER node/);
assert.match(ingressDockerfile, /USER 101:101/);
for (const dockerfile of [apiDockerfile, webDockerfile, ingressDockerfile]) {
  assert.match(dockerfile, /@sha256:[a-f0-9]{64}/, 'base image should be digest pinned');
}
assert.match(apiDockerfile, /pip install[^\n]*--require-hashes/);
assert.match(solverLock, /ortools==[^\s]+/);
assert.match(solverLock, /--hash=sha256:/);

for (const { name, service } of Object.entries(services)) {
  if (['api', 'solver-worker', 'web', 'ingress', 'postgres', 'redis'].includes(name)) {
    assert.equal(service.logging.driver, 'json-file', `${name} log driver`);
    assert.equal(service.logging.options['max-size'], '10m', `${name} log size rotation`);
    assert.equal(service.logging.options['max-file'], '5', `${name} log file rotation`);
  }
}

console.log('Production Compose policy checks passed (7 services, private data ports, health/resource/read-only/persistence policies).');
