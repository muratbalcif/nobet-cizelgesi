import { createHash } from 'node:crypto';

const SAFE_STDERR_CODES = new Set(['ENGINE_ERROR', 'INVALID_INPUT', 'RESOURCE_LIMITS_UNAVAILABLE', 'RESOURCE_LIMIT_CONFIG_INVALID']);

export function solverResourceLimitEnvironment(timeoutSeconds: number, cpuLimit = process.env.SOLVER_MAX_CPU_SECONDS ?? '300', memoryLimit = process.env.SOLVER_MAX_MEMORY_MB ?? '2048'): Record<string, string> {
  const cpu = Number(cpuLimit);
  const memory = Number(memoryLimit);
  if (!Number.isSafeInteger(cpu) || cpu < 1 || cpu > 3600 || !Number.isSafeInteger(memory) || memory < 64 || memory > 16_384) {
    throw new Error('SOLVER_RESOURCE_LIMIT_CONFIG_INVALID');
  }
  return { SOLVER_MAX_CPU_SECONDS: String(Math.min(timeoutSeconds, cpu)), SOLVER_MAX_MEMORY_MB: String(memory) };
}

export function solverSubprocessEnvironment(timeoutSeconds: number, parent: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: parent.PATH ?? '', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', PYTHONUNBUFFERED: '1',
    ...solverResourceLimitEnvironment(timeoutSeconds, parent.SOLVER_MAX_CPU_SECONDS ?? '300', parent.SOLVER_MAX_MEMORY_MB ?? '2048'),
  };
  for (const key of ['SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'LD_LIBRARY_PATH', 'DYLD_LIBRARY_PATH']) {
    if (parent[key]) env[key] = parent[key];
  }
  return env;
}

export function safeSolverStderrSummary(stderr: Buffer): { readonly bytes: number; readonly sha256: string; readonly codes: readonly string[] } {
  const text = stderr.toString('utf8');
  const codes = [...new Set(text.split(/\r?\n/u).map((line) => line.trim()).filter((line) => SAFE_STDERR_CODES.has(line)))];
  return { bytes: stderr.length, sha256: createHash('sha256').update(stderr).digest('hex'), codes };
}
