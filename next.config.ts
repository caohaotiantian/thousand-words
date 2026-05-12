import type { NextConfig } from 'next';
import { buildCsp } from './lib/csp';

const config: NextConfig = {
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: buildCsp(),
          },
        ],
      },
    ];
  },
};

export default config;
