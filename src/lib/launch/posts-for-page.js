import { shownPosts } from '@/lib/launch/schedule';
import { postText } from '@/lib/publish/post-text';

/** Only what a page shows of the lead's posts. The rest stays on the server. */
export const postsForPage = (lead) => shownPosts(lead.posts).map((post) => ({
    idx: post.idx, platform: post.platform, text: postText(post.caption), hasImage: Boolean(post.preview_path),
    status: post.status, scheduled_at: post.scheduled_at, url: post.platform_post_url,
}));
