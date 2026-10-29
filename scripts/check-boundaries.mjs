import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
const root = new URL('../apps/api/src/modules/', import.meta.url);
const excluded = new Set(['node_modules', 'dist']);
let files = 0;
let failed = false;
function traverse(dir) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (excluded.has(ent.name)) continue;
    const full = join(dir, ent.name);
    if (ent.isDirectory()) { traverse(full); continue; }
    if (!ent.name.endsWith('.ts')) continue;
    files++;
    const code = readFileSync(full, 'utf8');
    if (!full.includes('/domain/')) continue;
    const imports = [...code.matchAll(/(?:import|export)\s+(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/g)].map((x) => x[1]);
    for (const specifier of imports) {
      if (specifier.startsWith('@nestjs/') || specifier.startsWith('@prisma/') || specifier.startsWith('prisma') || specifier.includes('/infrastructure/') || specifier.includes('/presentation/') || specifier.includes('/application/')) {
        console.error('Domain boundary violation:', relative(process.cwd(), full), specifier);
        failed = true;
      }
    }
  }
}
traverse(new URL('.', root).pathname);
console.log('Boundary scan completed:', files, 'TypeScript files');
if (failed) process.exitCode = 1;
