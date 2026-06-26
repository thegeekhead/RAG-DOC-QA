/** @type {import('next').NextConfig} */
const nextConfig = {
  // Native/binary modules — leave as external requires so Next's bundler
  // doesn't try to package them.
  serverExternalPackages: [
    'hnswlib-node',
    '@xenova/transformers',
    'pdf-parse',
    'better-sqlite3',
  ],
};

export default nextConfig;
