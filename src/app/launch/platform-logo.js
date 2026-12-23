/** The platform's logo, drawn here so the page loads nothing from other websites. The name stands next to it. */
export default function PlatformLogo({ platform }) {
    return (
        <svg className="logo" viewBox="0 0 24 24" aria-hidden="true">
            {platform === 'LinkedIn' && (
                <>
                    <rect width="24" height="24" rx="4" fill="#0a66c2" />
                    <path fill="#fff" d="M5 9.5h3V19H5zM6.5 4.8a1.75 1.75 0 1 1 0 3.5 1.75 1.75 0 0 1 0-3.5zM10 9.5h2.9v1.3c.5-.9 1.5-1.55 2.9-1.55 2.7 0 3.4 1.7 3.4 4.15V19h-3v-5c0-1.25-.2-2.3-1.5-2.3S13 12.7 13 14v5h-3z" />
                </>
            )}
            {platform === 'Facebook' && (
                <>
                    <circle cx="12" cy="12" r="12" fill="#1877f2" />
                    <path fill="#fff" d="M13.5 24v-8.7h2.9l.5-3.5h-3.4V9.6c0-1 .5-1.9 2-1.9H17V4.7s-1.4-.2-2.7-.2c-2.8 0-4.6 1.7-4.6 4.7v2.6H6.6v3.5h3.1V24z" />
                </>
            )}
            {platform === 'Instagram' && (
                <>
                    <defs>
                        <linearGradient id="instagram" x1="0" y1="1" x2="1" y2="0">
                            <stop offset="0" stopColor="#feda75" /><stop offset=".3" stopColor="#fa7e1e" /><stop offset=".6" stopColor="#d62976" /><stop offset="1" stopColor="#4f5bd5" />
                        </linearGradient>
                    </defs>
                    <rect width="24" height="24" rx="6" fill="url(#instagram)" />
                    <g fill="none" stroke="#fff" strokeWidth="1.8"><rect x="4.5" y="4.5" width="15" height="15" rx="4.5" /><circle cx="12" cy="12" r="3.6" /></g>
                    <circle cx="16.3" cy="7.7" r="1.1" fill="#fff" />
                </>
            )}
        </svg>
    );
}
