/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',
  basePath: '/cuepilot',
  assetPrefix: '/cuepilot/',
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
