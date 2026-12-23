// Meta for tests: answers as Meta does for one person with two Pages. `answers` changes one call: name -> Response, or throw.
const ROUTES = [[/oauth\/access_token$/, 'login'], [/me\/permissions$/, 'permissions'], [/me\/accounts$/, 'pages'], [/\/events$/, 'event'], [/\/photos$/, 'photo'], [/\/feed$/, 'feed'], [/\/media$/, 'container'], [/\/media_publish$/, 'publish'], [/\/container-\d+$/, 'check'], [/./, 'address']];
export const SCOPES = ['public_profile', 'pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'instagram_basic', 'instagram_content_publish', 'business_management'];
export const page = (id, name, username, more = {}) => ({ id, name, access_token: `token-of-${id}`, tasks: ['CREATE_CONTENT', 'MANAGE'], ...(username && { instagram_business_account: { id: `ig-${id}`, username } }), ...more });
export const graphError = (code, status = 400, message = 'refused', subcode = undefined) => Response.json({ error: { message, code, error_subcode: subcode } }, { status });

export async function metaReply(url, { method = 'GET', headers = {}, body } = {}, { calls = [], answers = {} } = {}) {
    const { pathname, searchParams } = new URL(url);
    const name = ROUTES.find(([pattern]) => pattern.test(pathname))[1];
    const call = { name, method, path: pathname.split('/').slice(2).join('/'), query: Object.fromEntries(searchParams), auth: headers.Authorization, body: body instanceof FormData ? Object.fromEntries(body) : body && JSON.parse(body) };
    calls.push(call);
    const custom = await answers[name]?.(call);
    if (custom) return custom;
    const count = calls.filter((one) => one.name === name).length;
    return Response.json({
        login: () => (call.query.grant_type ? { access_token: `long-${call.query.fb_exchange_token}`, expires_in: 5_184_000 } : { access_token: `short-${call.query.code}` }),
        permissions: () => ({ data: SCOPES.map((permission) => ({ permission, status: 'granted' })) }),
        pages: () => ({ data: [page('p1', 'Acme', 'acme'), page('p2', 'Beta')] }),
        event: () => ({ events_received: 1 }),
        photo: () => ({ id: `photo-${count}`, post_id: `p1_${count}` }),
        feed: () => ({ id: `p1_${count}` }),
        container: () => ({ id: `container-${count}` }),
        check: () => ({ status_code: 'FINISHED' }),
        publish: () => ({ id: `igpost-${count}` }),
        address: () => ({ permalink_url: `https://www.facebook.com/${call.path}/x`, permalink: `https://www.instagram.com/p/${call.path}/` }),
    }[name]());
}
