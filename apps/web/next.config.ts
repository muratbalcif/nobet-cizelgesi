import { config as loadDotEnv } from 'dotenv';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';

loadDotEnv({ path: resolve(process.cwd(), '../../.env') });

const nextConfig: NextConfig = {
  poweredByHeader: false,
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
};

export default nextConfig;
