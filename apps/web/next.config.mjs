/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // A second dev server can use its own build folder (NEXT_DIST_DIR=.next-alt) without disturbing the first.
  distDir: process.env.NEXT_DIST_DIR || ".next",
};
export default nextConfig;
