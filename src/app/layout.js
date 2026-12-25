import { Fraunces, Inter } from 'next/font/google';
import './globals.css';

// The typefaces of kontentgro.com. Next keeps them with the app, so the page loads nothing from Google.
const title = Fraunces({ subsets: ['latin'], weight: ['600', '700'], variable: '--title' });
const body = Inter({ subsets: ['latin'], variable: '--body' });

export const metadata = { title: 'Your posts | KontentGro', robots: { index: false, follow: false } };

export default function RootLayout({ children }) {
    return (
        <html lang="en" className={`${title.variable} ${body.variable}`}>
            <body>{children}</body>
        </html>
    );
}
