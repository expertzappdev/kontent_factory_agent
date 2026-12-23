/**
 * Maps raw scraped data from the /api/scrape endpoint to the Brand Form state structure.
 * Handles both the scrape API shape (brandName, logoUrl, socials, etc.)
 * and legacy shapes for backwards compatibility.
 */
export function mapScrapedDataToForm(scrapedData) {
    if (!scrapedData) return {};

    // Support both nested and flat social structures from API
    const socials = scrapedData.socials || scrapedData.social_links || {};

    // Parse colors — API returns comma-separated string e.g. "#4F46E5, #10B981"
    let colors = { primary: '#6366f1', secondary: '#ec4899' };
    const rawColors = scrapedData.colors || '';
    if (rawColors) {
        const parts = rawColors.split(',').map(c => c.trim()).filter(c => c.startsWith('#'));
        if (parts[0]) colors.primary = parts[0];
        if (parts[1]) colors.secondary = parts[1];
    }

    return {
        name:             scrapedData.brandName || scrapedData.name || '',
        industry:         scrapedData.industry || '',
        website_url:      scrapedData.website_url || scrapedData.website || scrapedData.url || '',
        description:      scrapedData.description || '',
        tagline:          scrapedData.tagline || scrapedData.missionStatement || '',
        target_audience:  scrapedData.targetAudience || scrapedData.target_audience || '',
        mission_statement: scrapedData.missionStatement || scrapedData.mission_statement || scrapedData.mission || '',
        brand_voice:      scrapedData.brandVoice || scrapedData.brand_voice || '',

        // Visuals
        logo_url:    scrapedData.logoUrl || scrapedData.logo_url || '',
        colors,
        font:        scrapedData.font || 'Stack Sans Headline',
        visual_style: scrapedData.visualStyle || scrapedData.visual_style || scrapedData.aesthetic_style || 'Minimalist',
        allowed_tones: scrapedData.allowedTones || scrapedData.allowed_tones || [],

        // Socials - Support flat social_X and nested socials.X
        linkedin:  scrapedData.social_linkedin  || socials.linkedin  || '',
        facebook:  scrapedData.social_facebook  || socials.facebook  || '',
        instagram: scrapedData.social_instagram || socials.instagram || '',
        twitter:   scrapedData.social_twitter   || socials.twitter   || '',
        youtube:   scrapedData.social_youtube   || socials.youtube   || '',
        blog:      scrapedData.social_blog      || socials.blog      || '',
        google_my_business: scrapedData.social_gmb || socials.gmb || '',
        default_hashtag: scrapedData.defaultHashtag || '',

        // Guardrails
        competitors:    (scrapedData.competitors || []).map(c => {
            if (typeof c === 'string') return c.trim();
            const target = c?.socialLinks || c?.url || c?.website || c?.domain || c?.name || '';
            if (target) {
                const withProtocol = /^https?:\/\//i.test(target) ? target : `https://${target}`;
                try {
                    const parsed = new URL(withProtocol);
                    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
                    if (host && host.includes('.')) return host;
                    return target.trim();
                } catch {
                    return target.trim();
                }
            }
            return '';
        }).filter(Boolean),
        forbidden_words: scrapedData.forbiddenWords || scrapedData.forbidden_words || '',
        dos:        scrapedData.dos        || '',
        donts:      scrapedData.donts      || '',
        compliance: scrapedData.compliance || '',
    };
}
