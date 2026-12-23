/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  turbopack: { root: import.meta.dirname },
  headers: async () => [{
    source: '/launch/:path*',
    headers: [
      // The address can hold a link token, so it is never sent to another website. "no-referrer" would also hide the Origin
      // header that our own forms are checked by.
      { key: 'Referrer-Policy', value: 'same-origin' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
    ],
  }],
};

export default nextConfig;
