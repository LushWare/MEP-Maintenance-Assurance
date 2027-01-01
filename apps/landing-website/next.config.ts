import type { NextConfig } from 'next';

// The landing site is fully static: `next build` writes plain HTML, CSS and images to ./out,
// which any static host (Cloud Storage, Netlify, Vercel, S3) can serve.
const config: NextConfig = {
  output: 'export',
  poweredByHeader: false,
  images: { unoptimized: true },
};

export default config;
