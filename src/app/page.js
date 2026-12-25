import { cookies } from 'next/headers';
import Image from 'next/image';
import { redirect } from 'next/navigation';
import mark from '@/assets/kontentgro-mark.png';
import { enabledPlatforms } from '@/lib/campaign/platforms';
import { loadFunnel } from '@/lib/funnel/funnel.server';
import { brandIdOf, COOKIE } from '@/lib/launch/session.server';
import { Funnel, StartForm } from './funnel/funnel';
import styles from './funnel/funnel.module.css';

export const metadata = {
    title: '3 free social posts for your business | KontentGro',
    description: 'Enter your website, answer a few quick questions and get 3 ready-to-post social media posts, free.',
};

const and = (names) => new Intl.ListFormat('en').format(names);

function Landing() {
    const platforms = and(enabledPlatforms());
    return (
        <main className={styles.landing}>
            <section className={`${styles.wrap} ${styles.hero}`}>
                <div>
                    <p className={styles.eyebrow}>For businesses with no time to post</p>
                    <h1>Your website in. <em>3 social posts</em> out.</h1>
                    <p className={styles.lede}>{`We read your site, write 3 posts for ${platforms} and design their images. You decide what goes live.`}</p>
                    <div id="start"><StartForm /></div>
                </div>
                <figure className={styles.sample}>
                    <figcaption>Sample post for a bakery</figcaption>
                    <div className={styles.post}>
                        <div className={styles.who}><i>C</i><div><b>Corner Bakery</b><small>Tomorrow, 10:00</small></div></div>
                        <p>The first tray comes out at 5 am. By 9, the shelf is empty. Come early tomorrow.</p>
                        <svg viewBox="0 0 400 300" role="img" aria-label="A loaf of bread with the words Baked at 5, gone by 9">
                            <rect width="400" height="300" fill="#f6c453" />
                            <circle cx="292" cy="150" r="118" fill="#f9d680" />
                            <rect y="232" width="400" height="68" fill="#a8501f" />
                            <path d="M160 246c-20-86 34-136 124-136s138 50 120 136z" fill="#7c3512" />
                            <path d="M150 238c-20-86 34-136 124-136s138 50 120 136z" fill="#c9702c" />
                            <path d="M168 172c18-42 58-56 106-56 28 0 50 5 68 14-74-4-128 6-174 42z" fill="#e39a52" />
                            <path d="M216 146l22 48M266 134l22 52M318 142l18 48" stroke="#f7d9a8" strokeWidth="12" strokeLinecap="round" />
                            <g fill="#4a1d0a" fontWeight="800" fontSize="38"><text x="24" y="58">Baked at 5.</text><text x="24" y="102">Gone by 9.</text></g>
                        </svg>
                    </div>
                </figure>
            </section>
            <section className={`${styles.band} ${styles.soft}`}>
                <div className={styles.wrap}>
                    <h2>From website to live post</h2>
                    <ol className={styles.steps}>
                        <li><h3>Enter your website</h3><p>We learn what you sell and how you sound.</p></li>
                        <li><h3>Answer a few quick questions</h3><p>Your goal, your offer and, if you like, an image style. Most answers are one tap.</p></li>
                        <li><h3>Get 3 finished posts</h3><p>{`They are ready in a few minutes. Connect ${platforms}, then post now or pick a time within 7 days.`}</p></li>
                    </ol>
                </div>
            </section>
            <section className={styles.band}>
                <div className={styles.wrap}>
                    <div className={styles.two}>
                        <div><h2>You stay in control</h2><p>You read every post first. Nothing goes live until you post it or choose a time for it. The 3 posts are free, once for each business.</p></div>
                        <div><h2>Who&apos;s behind this</h2><p>KontentGro, a content planning and publishing tool by AveryBit.</p></div>
                    </div>
                    <div className={styles.close}><a className="button" href="#start">Create my 3 posts <span aria-hidden="true">→</span></a></div>
                </div>
            </section>
        </main>
    );
}

/** The website's own way through the same steps as the WhatsApp chat. After the last one the lead goes on at /launch. */
export default async function Home() {
    const brandId = brandIdOf((await cookies()).get(COOKIE)?.value);
    const state = brandId ? await loadFunnel(brandId) : null;
    if (state?.step === 'ready') redirect('/launch');
    return (
        <>
            <div className={`${styles.wrap} ${styles.top}`}><a href="https://kontentgro.com/"><Image src={mark} alt="KontentGro" height={44} width={92} priority /></a><span>3 free posts</span></div>
            <Funnel initial={state}><Landing /></Funnel>
            <footer className={`${styles.wrap} ${styles.foot}`}><span>KontentGro by AveryBit</span><span>Contact: <a href="mailto:support@kontentgro.com">support@kontentgro.com</a></span></footer>
        </>
    );
}
