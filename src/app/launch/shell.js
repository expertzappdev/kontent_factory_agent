import Image from 'next/image';
import mark from '@/assets/kontentgro-mark.png';

/** The frame around every screen of the posting page. */
export function Shell({ children }) {
    return (
        <main>
            <header><Image src={mark} alt="KontentGro" height={32} width={67} priority /></header>
            {children}
        </main>
    );
}

export function Message({ title, children }) {
    return (
        <section className="card">
            <h1>{title}</h1>
            {children}
        </section>
    );
}
