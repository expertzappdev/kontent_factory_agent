import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Message, Shell } from '@/app/launch/shell';
import { COOKIE, findLead } from '@/lib/launch/session.server';
import { createLogger } from '@/lib/logger';
import { loadPages } from '@/lib/meta/connect.server';

const logger = createLogger({ page: '/launch/pages' });

async function readPages(lead) {
    try {
        return await loadPages(lead);
    } catch (error) {
        logger.error('Pages not loaded', { brandId: lead.id, error: error.message });
        return null;
    }
}

/** Shown when the lead has more than one Facebook Page. */
export default async function ChoosePage() {
    const lead = await findLead((await cookies()).get(COOKIE)?.value);
    if (!lead) redirect('/launch');
    const login = await readPages(lead);
    if (!login?.pages.length) {
        return (
            <Shell>
                <Message title="We couldn't load your Pages">
                    <p>Please connect your account again.</p>
                    <a className="button" href="/api/meta/connect">Try again</a>
                </Message>
            </Shell>
        );
    }
    const withInstagram = login.usable.includes('Instagram');
    return (
        <Shell>
            <Message title="Choose your Page">
                <p>{withInstagram ? 'Your posts go to this Facebook Page and the Instagram account linked to it.' : 'Your posts go to this Facebook Page.'}</p>
                <form action="/api/meta/page" method="post">
                    <ul className="choices">
                        {login.pages.map(({ id, name, instagram }) => (
                            <li key={id}>
                                <button name="page" value={id}>
                                    <b>{name}</b>
                                    {withInstagram && <span className="muted">{instagram ? `Instagram ${instagram.username ? `@${instagram.username}` : 'linked'}` : 'No Instagram account linked'}</span>}
                                </button>
                            </li>
                        ))}
                    </ul>
                </form>
            </Message>
            <p><a href="/launch">Back to my posts</a></p>
        </Shell>
    );
}
