/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false,
  generateBuildId: async () => {
    return `build-${Date.now()}`
  },
  // Notes page was removed — send old bookmarks to the dashboard
  async redirects() {
    return [{ source: '/notes', destination: '/dashboard', permanent: false }]
  },
}

module.exports = nextConfig
