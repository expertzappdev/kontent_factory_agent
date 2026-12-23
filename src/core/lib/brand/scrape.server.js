import 'server-only';
import * as cheerio from 'cheerio';
import { generateObject } from 'ai';
import { z } from 'zod';
import { searchTavily, formatSearchResults } from '@/core/lib/search/tavily';
import { logger } from '@/core/lib/logger';
import { getAIConfig, getModel } from '@/core/lib/ai/engine/config_v2';
import { SECONDARY_PROVIDER_KEY } from '@/core/lib/ai/engine/providers';
import { loggedGenerateObject } from '@/core/lib/ai/aiLogger';
import { safeFetch, UnsafeUrlError } from '@/core/lib/utils/safe-fetch.server';
import { limitMarkup } from '@/lib/brand/limit-markup';

// Helper: match known social domain patterns
const SOCIAL_PATTERNS = {
    facebook: /facebook\.com\/(?!sharer|share|dialog|login|watch)[\w./-]+/i,
    instagram: /instagram\.com\/(?!p\/|reel\/|explore\/)[\w./-]+/i,
    twitter: /(?:twitter|x)\.com\/(?!i\/|intent\/|share|home|search)[\w]+/i,
    linkedin: /linkedin\.com\/(company|in)\/[\w./-]+/i,
    youtube: /youtube\.com\/(channel|@|c|user)?\/?\w[\w./-]*/i,
    blog: /\/(blog|news|articles|insights|resources)\/?/i,
};

// Fix broken Twitter/X redirect URLs → clean profile URL
function cleanTwitterUrl(url) {
    try {
        const u = new URL(url);
        // Handle x.com/i/flow/login?redirect_after_login=%2Fusername
        if ((u.hostname === 'x.com' || u.hostname === 'twitter.com') && u.pathname.includes('/i/flow/login')) {
            const redirect = u.searchParams.get('redirect_after_login');
            if (redirect) {
                const username = redirect.replace(/^\//, '').split('?')[0];
                if (username && !username.includes('/')) {
                    return `https://x.com/${username}`;
                }
            }
        }
        return url;
    } catch (_) {
        return url;
    }
}

function extractSocialsFromHtml($, baseUrl) {
    const found = {};
    $('a[href]').each((_, el) => {
        const href = $(el).attr('href') || '';
        let fullHref = href;
        try {
            fullHref = new URL(href, baseUrl).toString();
        } catch (_) { }

        for (const [key, pattern] of Object.entries(SOCIAL_PATTERNS)) {
            if (!found[key] && pattern.test(fullHref)) {
                if (key === 'blog') {
                    try {
                        const h = new URL(fullHref);
                        const b = new URL(baseUrl);
                        if (h.hostname === b.hostname) found[key] = fullHref;
                    } catch (_) { }
                } else if (key === 'twitter') {
                    // Clean up redirect URLs
                    found[key] = cleanTwitterUrl(fullHref);
                } else {
                    found[key] = fullHref;
                }
            }
        }
    });
    return found;
}

// Smart brand name from hostname (e.g. averybit.com → Averybit)
function brandNameFromHostname(hostname) {
    const parts = hostname.replace(/^www\./, '').split('.');
    const name = parts[0];
    return name.charAt(0).toUpperCase() + name.slice(1);
}

function isSocialMediaUrl(urlObj) {
    const host = urlObj.hostname.toLowerCase();
    // Whole names only: "fedex.com" also contains "x.com".
    return ['linkedin.com', 'twitter.com', 'x.com', 'instagram.com', 'facebook.com'].some((site) => host === site || host.endsWith(`.${site}`));
}

function getSocialProfileName(urlObj) {
    const host = urlObj.hostname.toLowerCase();
    const pathname = urlObj.pathname;
    const segments = pathname.split('/').filter(Boolean);
    if (segments.length === 0) return '';
    
    if (host.includes('linkedin.com')) {
        if (segments[0] === 'in' || segments[0] === 'company') {
            return segments[1] || '';
        }
        return segments[0] || '';
    }
    
    if (
        host.includes('twitter.com') ||
        host.includes('x.com') ||
        host.includes('instagram.com') ||
        host.includes('facebook.com') ||
        host.includes('youtube.com')
    ) {
        const cleanSegments = segments.filter(s => !['@', 'user', 'channel', 'c', 'pages'].includes(s.toLowerCase()));
        return cleanSegments[0] || '';
    }
    return '';
}

function getSocialTavilyQuery(urlObj) {
    const host = urlObj.hostname.toLowerCase();
    const pathname = urlObj.pathname;
    const cleanPath = pathname.replace(/\/+$/, ''); // remove trailing slash
    
    if (host.includes('linkedin.com')) {
        const segments = cleanPath.split('/').filter(Boolean);
        if (segments.length >= 2) {
            const prefix = segments[0]; // 'in' or 'company'
            const username = segments[1];
            return `"linkedin.com/${prefix}/${username}" OR "in.linkedin.com/${prefix}/${username}" OR "www.linkedin.com/${prefix}/${username}"`;
        }
        return `site:linkedin.com "${cleanPath}"`;
    }
    
    if (
        host.includes('twitter.com') ||
        host.includes('x.com') ||
        host.includes('instagram.com') ||
        host.includes('facebook.com') ||
        host.includes('youtube.com')
    ) {
        const cleanHost = host.replace(/^www\./, '');
        return `"${cleanHost}${cleanPath}" OR "www.${cleanHost}${cleanPath}"`;
    }
    
    return urlObj.toString();
}

const PAGE_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Accept-Encoding': 'gzip, deflate, br',
};

async function fetchPageText(url, signal) {
    try {
        const response = await safeFetch(url, { headers: PAGE_HEADERS, signal });
        if (!response.ok) return '';
        const $ = cheerio.load(limitMarkup(response.text));
        $('script, style, noscript, nav, footer').remove();
        return $('body').text().replace(/\s+/g, ' ').trim().substring(0, 3000);
    } catch (_) {
        return '';
    }
}

/** Downloads the lead's page. Throws UnsafeUrlError for an address we must not open; an unreachable page has empty html. */
export async function readHomepage(url) {
        let validUrl;
        try {
            validUrl = new URL(url.startsWith('http') ? url : `https://${url}`);
        } catch {
            throw new UnsafeUrlError('Invalid URL format');
        }

        const isSocial = isSocialMediaUrl(validUrl);

        let html = '';
        if (!isSocial) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 30000);
            try {
                const response = await safeFetch(validUrl.toString(), {
                    headers: PAGE_HEADERS,
                    signal: controller.signal
                });

                clearTimeout(timeoutId);

                if (response.ok) {
                    html = limitMarkup(response.text);
                    logger.debug(`[Scrape] Successfully fetched HTML (${html.length} chars)`);
                } else {
                    logger.warn(`[Scrape] Direct fetch returned non-OK status: ${response.status}. Falling back to search/AI metadata.`);
                }
            } catch (fetchErr) {
                clearTimeout(timeoutId);
                if (fetchErr instanceof UnsafeUrlError) throw fetchErr;
                logger.warn(`[Scrape] Direct fetch failed: ${fetchErr.message || fetchErr}. Falling back to search/AI metadata.`);
            }
        } else {
            logger.info(`[Scrape] Social media URL detected. Skipping direct fetch to avoid blocking, falling back to search/AI research.`);
        }

        return { url: validUrl.toString(), isSocial, html };
}

/** The brand profile for a page from readHomepage, in the shape KontentGro's /api/scrape returns. */
export async function scrapeBrand({ url, isSocial, html }) {
        const config = await getAIConfig();
        const validUrl = new URL(url);
        const socialName = isSocial ? getSocialProfileName(validUrl) : '';
        const $ = cheerio.load(html || '');

        // 1. Extract socials BEFORE stripping nav
        const detectedSocials = html ? extractSocialsFromHtml($, validUrl.toString()) : {};

        // 2. Logo Detection — prefer OG image (hero image), then actual logo elements, then favicon
        let logoUrl = '';
        // Images that are surely this business's own logo, best first. Unlike logoUrl below, this skips customer logos and
        // photos: an image needs two of three signs (in the header, links to the home page, says "logo"). Then the site's icons.
        const logoCandidates = [];
        if (html) {
            const toUrl = (src) => {
                try { return src ? new URL(src, validUrl).toString() : null; } catch (_) { return null; }
            };
            const homePages = new Set(['/', '/index.html', validUrl.pathname].map(toUrl));
            const isOwnLogo = (img) => [
                img.closest('header, nav, [role="banner"], [class*="navbar"]').length > 0,
                homePages.has(toUrl(img.closest('a').attr('href'))),
                /logo/i.test(['class', 'id', 'alt', 'src'].map((name) => img.attr(name)).join(' ')),
            ].filter(Boolean).length >= 2;
            const logos = $('img').filter((_, el) => isOwnLogo($(el))).slice(0, 2).toArray().flatMap((el) => [$(el).attr('src'), $(el).attr('data-src')]);
            const icons = ['link[rel="apple-touch-icon"]', 'link[rel~="icon"][sizes]:not([sizes="any"])', 'link[rel="icon"]'].map((selector) => $(selector).last().attr('href'));
            logoCandidates.push(...new Set([...logos, ...icons].map(toUrl).filter((address) => address?.startsWith('http'))));
            // Try specific logo img tags first
            $('img[class*="logo"], img[alt*="logo"], img[alt*="Logo"], img[id*="logo"]').each((_, el) => {
                if (!logoUrl) {
                    const src = $(el).attr('src') || $(el).attr('data-src') || '';
                    if (src) {
                        try { logoUrl = new URL(src, validUrl).toString(); } catch (_) { }
                    }
                }
            });
            // Fallback: OG image
            if (!logoUrl) logoUrl = $('meta[property="og:image"]').attr('content') || '';
            // Fallback: apple-touch-icon (higher quality than favicon)
            if (!logoUrl) {
                logoUrl = $('link[rel="apple-touch-icon"]').attr('href') ||
                    $('link[rel~="icon"][sizes]:not([sizes="any"])').attr('href') ||
                    $('link[rel="icon"]').attr('href') ||
                    $('link[rel="shortcut icon"]').attr('href') || '';
            }
            if (logoUrl && !logoUrl.startsWith('http')) {
                try { logoUrl = new URL(logoUrl, validUrl).toString(); } catch (_) { logoUrl = ''; }
            }
        }

        // 3. Metadata
        let themeColor = '';
        let metaDescription = '';
        let ogTitle = '';
        let ogSiteName = '';
        if (html) {
            themeColor = $('meta[name="theme-color"]').attr('content') || '';
            metaDescription = $('meta[name="description"]').attr('content') ||
                $('meta[property="og:description"]').attr('content') || '';
            ogTitle = $('meta[property="og:title"]').attr('content') || $('title').text() || '';
            ogSiteName = $('meta[property="og:site_name"]').attr('content') || '';
        }

        // 4. Representative Images (filter out SVG placeholders and data URIs)
        const brandImages = [];
        if (html) {
            $('img').each((i, el) => {
                const src = $(el).attr('src') || $(el).attr('data-src') || '';
                const alt = ($(el).attr('alt') || '').toLowerCase();
                if (src &&
                    !src.startsWith('data:') &&
                    !alt.includes('icon') &&
                    !alt.includes('logo') &&
                    brandImages.length < 5) {
                    try {
                        const fullUrl = new URL(src, validUrl).toString();
                        if (!brandImages.includes(fullUrl)) brandImages.push(fullUrl);
                    } catch (_) { }
                }
            });
        }

        // 5. Rich text extraction — homepage + about page
        let homeText = '';
        let aboutText = '';
        if (html) {
            $('script, style, noscript, nav, header, footer').remove();
            homeText = $('body').text().replace(/\s+/g, ' ').trim().substring(0, 2500);

            // Try fetching About page for richer brand context
            if (!isSocial) {
                try {
                    const aboutUrl = new URL('/about', validUrl).toString();
                    aboutText = await fetchPageText(aboutUrl, AbortSignal.timeout(8000));
                } catch (_) {}
            }
        }

        const combinedText = [homeText, aboutText].filter(Boolean).join('\n\n---\n\n').substring(0, 5000);

        let finalCombinedText = combinedText;

        // 6. Smart brand name fallback
        let smartBrandNameFallback;
        if (socialName) {
            smartBrandNameFallback = socialName
                .replace(/[-_]+/g, ' ')
                .split(' ')
                .map(w => w.charAt(0).toUpperCase() + w.slice(1))
                .join(' ');
        } else {
            const cleanOgSiteName = ogSiteName ? ogSiteName.replace(/&#[0-9]+;/g, '-').split(/\s*[|:–—\-]\s*/)[0].trim() : '';
            const cleanOgTitle = (ogTitle && !ogTitle.toLowerCase().includes('home')) ? ogTitle.replace(/&#[0-9]+;/g, '-').split(/\s*[|:–—\-]\s*/)[0].trim() : '';
            smartBrandNameFallback = cleanOgSiteName || cleanOgTitle || brandNameFromHostname(validUrl.hostname);
        }

        // 5.5 Always use Tavily to augment for the deepest research capability (user requested)
        logger.info(`[Scrape] Fetching research data for ${smartBrandNameFallback}...`);
        let foundPage = false;
        try {
            let searchPromises = [];
            const searchOptions = {};
            if (isSocial) {
                const targetQuery = getSocialTavilyQuery(validUrl);
                logger.info(`[Scrape] Social URL detected. Running targeted Tavily search: ${targetQuery}`);
                searchPromises = [
                    searchTavily(targetQuery, { ...searchOptions, max_results: 5, search_depth: "advanced" })
                ];
            } else {
                searchPromises = [
                    searchTavily(`${smartBrandNameFallback} company official social media links facebook linkedin twitter instagram youtube`, { ...searchOptions, max_results: 5, search_depth: "advanced" }),
                    searchTavily(`${smartBrandNameFallback} main competitors and their websites`, { ...searchOptions, max_results: 5 }),
                    searchTavily(`${smartBrandNameFallback} brand guidelines editorial style guide dos and donts compliance`, { ...searchOptions, max_results: 5 })
                ];

                if (!html) {
                    logger.info(`[Scrape] Direct fetch failed. Adding Tavily search for URL: ${validUrl.toString()}`);
                    searchPromises.push(searchTavily(validUrl.toString(), { ...searchOptions, max_results: 5, search_depth: "advanced" }));
                }
            }

            const searchResultsList = await Promise.all(searchPromises);
            
            // A search always returns something, so only results about this exact page count as knowing the business.
            const pageKey = `${validUrl.hostname.replace(/^www\./, '')}${isSocial ? validUrl.pathname.replace(/\/+$/, '') : ''}`.toLowerCase();
            foundPage = searchResultsList.flat().some((entry) => `${entry?.url} ${entry?.content}`.toLowerCase().includes(pageKey));

            let researchText = '';
            if (isSocial) {
                const urlSpecificResults = searchResultsList[0] || [];
                researchText = urlSpecificResults.length > 0 ? `\n[PROFILE/URL RESEARCH DATA]:\n${formatSearchResults(urlSpecificResults)}` : '';
            } else {
                const socialResults = searchResultsList[0] || [];
                const competitorResults = searchResultsList[1] || [];
                const guidelinesResults = searchResultsList[2] || [];
                const urlSpecificResults = searchResultsList[3] || [];

                researchText = [
                    urlSpecificResults.length > 0 ? `\n[PROFILE/URL RESEARCH DATA]:\n${formatSearchResults(urlSpecificResults)}` : '',
                    socialResults.length > 0 ? `\n[SOCIAL RESEARCH]:\n${formatSearchResults(socialResults)}` : '',
                    competitorResults.length > 0 ? `\n[COMPETITOR RESEARCH]:\n${formatSearchResults(competitorResults)}` : '',
                    guidelinesResults.length > 0 ? `\n[GUIDELINES RESEARCH]:\n${formatSearchResults(guidelinesResults)}` : ''
                ].filter(Boolean).join('\n\n');
            }

            if (researchText) {
                finalCombinedText += `\n\n[DEEP RESEARCH CONTEXT]:\n${researchText}`;
            }
        } catch (err) {
            logger.error('[Scrape] Tavily research failed:', err.message);
        }

        // 7. AI Extraction with enhanced prompt
        const hasFacts = Boolean(metaDescription) || combinedText.length >= 200 || foundPage;
        try {
            // Without this the model would invent a business from the domain name alone.
            if (!hasFacts) throw new Error('Nothing is known about this website');
            logger.info(`[Scrape] Sending text to AI for analysis... (${finalCombinedText.length} chars)`);
            const selectedModel = getModel('planner', config);
            const fallbackModel = getModel('architect', config, null, null, SECONDARY_PROVIDER_KEY);
            logger.info(`[Scrape] Selected AI model: ${selectedModel?.modelId || 'unknown'}`);

            const aiSchema = z.object({
                brandName: z.string().describe('The actual brand/company name, NOT the page title like "Home"'),
                industry: z.string().describe('Specific industry like Technology/SaaS, Marketing/Agency, E-commerce/Retail, Healthcare/Medical, Education/EdTech, Real Estate, Finance/FinTech, etc.'),
                description: z.string().min(30).describe('2-3 sentence description of what this brand/company does'),
                colors: z.string().describe('Comma-separated hex color codes found in website (e.g. #4F46E5, #10B981). If no hex colors found, infer from brand context'),
                font: z.string().describe('Primary font family used on website'),
                visualStyle: z.string().describe('Comma-separated brand aesthetic descriptors (e.g. Minimalist, Professional, Bold, Modern)'),
                toneOfVoice: z.string().describe('Brand tone of voice (e.g. Professional & Authoritative, Friendly & Conversational)'),
                allowedTones: z.array(z.string()).describe('List of recommended tones from this set: [formal, playful, bold, technical, minimalist, luxurious]. Select at least 2 that match the brand.'),
                missionStatement: z.string().describe('Brand mission, tagline, or value proposition - NOT the word "Home"'),
                targetAudience: z.string().describe('Specific target audience description'),
                social_facebook: z.string().describe('The official Facebook page URL, or empty string if not found'),
                social_linkedin: z.string().describe('The official LinkedIn company URL, or empty string if not found'),
                social_instagram: z.string().describe('The official Instagram profile URL, or empty string if not found'),
                social_twitter: z.string().describe('The official Twitter/X profile URL, or empty string if not found'),
                social_youtube: z.string().describe('The official YouTube channel URL, or empty string if not found'),
                social_blog: z.string().describe('The official blog/news URL on the company website, or empty string if not found'),
                social_gmb: z.string().describe('The official Google My Business URL, or empty string if not found'),
                dos: z.string().describe('3-5 bullet points of editorial/brand DOs (e.g. Always use professional tone)'),
                donts: z.string().describe('3-5 bullet points of editorial/brand DONTs (e.g. Do not use slang)'),
                compliance: z.string().describe('Important legal, copyright or brand compliance notes'),
                forbiddenWords: z.string().describe('Comma-separated list of words or phrases to avoid in AI-generated content (e.g. cheap, guarantee, best)'),
                competitors: z.array(z.object({
                    name: z.string(),
                    socialLinks: z.string().describe('Official website or main social link for this competitor')
                })).max(3).describe('Top 3 direct competitors found during research'),
                defaultHashtag: z.string().describe('The primary signature hashtag for this brand (e.g. #BrandName). Must include the # symbol.'),
            });

            const runExtraction = async (model) => {
                const aiController = new AbortController();
                const aiTimeout = setTimeout(() => aiController.abort(), 25000); // 25s AI timeout
                try {
                    return await loggedGenerateObject({
                        phase: 'brand_extraction',
                        model,
                        abortSignal: aiController.signal,
                        schema: aiSchema,
                        system: `You are an expert brand analyst. Extract precise brand profiles from website content and research tools.
CRITICAL RULES:
- brandName must be the actual company name (e.g. "Averybit"), NEVER "Home" or page title
- If the analyzed URL is a personal social profile (e.g. a LinkedIn profile for an individual), extract the person's full name as the brandName (e.g. "Ritik Sharma").
- description must be at least 2 sentences about what the company/person actually does
- missionStatement must be a tagline or value proposition, NEVER "Home"
- Extraction for dos, donts, and compliance should be based on explicit guidelines found OR inferred from the brand's style and industry standards.
- forbiddenWords should be inferred from the brand's positioning. For premium brands, avoid words like "cheap" or "discount". For professional brands, avoid slang.
- If you can't find specific colors/fonts, make educated guesses based on brand positioning
- For social links, only include properly formatted profile URLs (not login redirects)`,
                        prompt: `Analyze this brand/company website or social media profile:
URL: ${validUrl.toString()}
Site Name: "${ogSiteName || smartBrandNameFallback}"
OG Title: "${ogTitle}"
Meta Description: "${metaDescription}"
Theme Color: "${themeColor}"
Already detected socials: ${JSON.stringify(detectedSocials)}
Is Social Media Profile: ${isSocial ? 'Yes' : 'No'}

${isSocial ? 'Note: The URL is a social media profile. Focus on extracting the company/individual details from the provided search results.' : 'Website Content:'}
${finalCombinedText}`,
                    });
                } finally {
                    clearTimeout(aiTimeout);
                }
            };

            let object;
            try {
                ({ object } = await runExtraction(selectedModel));
            } catch (primaryError) {
                logger.warn(`[Scrape] Primary model failed, retrying with fallback: ${primaryError?.message || primaryError}`);
                ({ object } = await runExtraction(fallbackModel));
            }
            logger.info(`[Scrape] AI extraction successful for: ${object.brandName}`);

            logger.info(`[Scrape] AI extraction successful for ${validUrl.toString()}`);

            // Merge AI socials with HTML-detected ones (HTML detection is more reliable)
            const aiSocials = {
                facebook: object.social_facebook,
                linkedin: object.social_linkedin,
                instagram: object.social_instagram,
                twitter: object.social_twitter,
                youtube: object.social_youtube,
                blog: object.social_blog,
                gmb: object.social_gmb,
            };
            const mergedSocials = { ...aiSocials };
            for (const [key, val] of Object.entries(detectedSocials)) {
                if (val) mergedSocials[key] = val; // HTML-detected takes priority
            }
            // Clean up any Twitter redirect URLs from AI output too
            if (mergedSocials.twitter) {
                mergedSocials.twitter = cleanTwitterUrl(mergedSocials.twitter);
            }

            logger.debug(`[Scrape] Merged socials prepared for response`);

            return {
                brandName: object.brandName || smartBrandNameFallback,
                industry: object.industry,
                description: object.description,
                logoUrl: logoUrl,
                colors: object.colors || (themeColor ? themeColor : ''),
                font: object.font,
                visualStyle: object.visualStyle,
                toneOfVoice: object.toneOfVoice,
                missionStatement: object.missionStatement,
                targetAudience: object.targetAudience,
                brandImages: brandImages,
                url: validUrl.toString(),
                socials: mergedSocials,
                dos: object.dos,
                donts: object.donts,
                compliance: object.compliance,
                allowedTones: object.allowedTones || [],
                forbiddenWords: object.forbiddenWords,
                competitors: object.competitors,
                defaultHashtag: object.defaultHashtag || `#${(object.brandName || smartBrandNameFallback).replace(/\s+/g, '')}`,
                logoCandidates,
                hasFacts,
            };

        } catch (aiError) {
            logger.error('[Scrape] AI extraction failed:', aiError?.message || aiError);

            // Use smart fallbacks instead of generic text
            const cleanName = smartBrandNameFallback;
            const cleanDescription = metaDescription || `${cleanName} is a company offering professional products and services.`;
            const cleanMission = (ogSiteName && ogTitle && !ogTitle.toLowerCase().includes('home'))
                ? ogTitle.split(/[|\-–]/)[0].trim()
                : (metaDescription ? metaDescription.split('.')[0] + '.' : `${cleanName} — Professional Solutions`);

            // Clean up socials
            const cleanSocials = { ...detectedSocials };
            if (cleanSocials.twitter) {
                cleanSocials.twitter = cleanTwitterUrl(cleanSocials.twitter);
            }

            return {
                brandName: cleanName,
                industry: 'Others (Manual)',
                description: cleanDescription,
                logoUrl: logoUrl,
                brandImages: brandImages,
                url: validUrl.toString(),
                socials: cleanSocials,
                colors: themeColor || '',
                font: '',
                visualStyle: '',
                missionStatement: cleanMission,
                targetAudience: '',
                defaultHashtag: `#${cleanName.replace(/\s+/g, '')}`,
                _aiError: true, // Only the page's own metadata was used
                logoCandidates,
                hasFacts,
            };
        }
}
