import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import sharp from 'sharp';
import { brandAnswer, briefAnswer, resetWorld, world } from '../support/network.mjs';

const { buildBrand } = await import('@/lib/brand/build-brand.server');
const { checkCategory } = await import('@/lib/brand/category-check.server');
const { HOUSE_RULES } = await import('@/lib/campaign/house-rules');
const { writeBrief } = await import('@/lib/brand/auto-brief.server');
const { saveFile } = await import('@/lib/storage.server');

const url = 'https://acme.example/';
const html = `<head><title>Acme</title><meta name="description" content="Garden tools for busy people."></head><body><header><img alt="Acme logo" src="/logo.png"></header><p>${'We make sturdy garden tools. '.repeat(20)}</p></body>`;
const page = { url, isSocial: false, html };
const twoColours = (left, right) => sharp({ create: { width: 200, height: 100, channels: 3, background: left } })
    .composite([{ input: { create: { width: 60, height: 100, channels: 3, background: right } }, left: 140, top: 0 }]).png().toBuffer();

beforeEach(() => {
    resetWorld();
    world.ai = ({ kind }) => ({ brand: brandAnswer(), category: { category: 'none', industry: 'Retail' }, brief: briefAnswer() })[kind];
});

test('the brand row has the same shape and defaults as KontentGro saves', async () => {
    const { brand, logo, needsDescription } = await buildBrand(page);
    assert.equal(needsDescription, false);
    assert.equal(logo, null);
    assert.deepEqual({ ...brand, description: undefined, dos: undefined, donts: undefined }, {
        name: 'Acme Clinics', industry: 'E-commerce/Retail', website_url: url, description: undefined, tagline: 'Better gardens for everyone',
        target_audience: 'Home gardeners in Indian cities', mission_statement: 'Better gardens for everyone', colors: '{"primary":"#112233","secondary":"#445566","accent":"#445566"}',
        font: 'Inter', visual_style: 'Minimalist', allowed_tones: ['bold', 'playful'], linkedin: '', facebook: '', instagram: '', twitter: '', youtube: '', blog: '', default_hashtag: '#Acme',
        competitors: ['rival.example'], forbidden_words: 'cheap', dos: undefined, donts: undefined, compliance: '', tones: '', gmb: '', secondary_font: 'Inter', language: 'English',
    });
});

test('logo colours win over scraped ones, but a white background or a black logo does not become the brand colour', async () => {
    const colours = async (left, right) => {
        world.pages = { 'https://acme.example/logo.png': await twoColours(left, right) };
        return JSON.parse((await buildBrand(page)).brand.colors);
    };
    assert.deepEqual(await colours('#E03020', '#2050D0'), { primary: '#E03020', secondary: '#2050D0', accent: '#2050D0' });
    assert.deepEqual(await colours('#FFFFFF', '#2050D0'), { primary: '#2050D0', secondary: '#FFFFFF', accent: '#FFFFFF' });
    assert.deepEqual(await colours('#FFFFFF', '#101010'), { primary: '#112233', secondary: '#445566', accent: '#445566' });
});

test('a failed profile is tried once more, then falls back to metadata and the category check industry', async () => {
    let calls = 0;
    world.ai = () => { calls += 1; if (calls <= 2) throw new Error('down'); return brandAnswer(); };
    assert.equal((await buildBrand(page)).brand.industry, 'E-commerce/Retail');
    world.ai = () => { throw new Error('down'); };
    const { brand, needsDescription } = await buildBrand(page, { industry: 'Retail' });
    assert.deepEqual([brand.name, brand.industry, brand.description, needsDescription], ['Acme', 'Retail', 'Garden tools for busy people.', false]);
    assert.equal((await buildBrand(page)).brand.industry, 'General Business');
});

test('a site that tells us nothing asks the lead instead of inventing a business', async () => {
    const { needsDescription } = await buildBrand({ url, isSocial: false, html: '' });
    assert.equal(needsDescription, true);
    assert.equal(world.aiCalls.length, 0);
});

test('category check: allowed, blocked, and unknown is never "allowed"', async () => {
    assert.deepEqual(await checkCategory(page), { status: 'allowed', category: null, industry: 'Retail' });
    for (const category of ['adult', 'gambling', 'scam', 'weapons', 'drugs']) {
        world.ai = () => ({ category, industry: 'x' });
        assert.deepEqual(await checkCategory(page), { status: 'blocked', category, industry: '' });
    }
    world.ai = () => { throw new Error('down'); };
    assert.equal((await checkCategory(page)).status, 'unknown');
    world.aiCalls = [];
    assert.equal((await checkCategory({ url, html: '<div id="root"></div>' })).status, 'no_text');
    assert.equal(world.aiCalls.length, 0);
});

test('the brief fills only what a person would, everything else is the form default', async () => {
    const { brand } = await buildBrand(page);
    const campaign = await writeBrief(brand, {}, new Date('2026-12-31T23:30:00Z'));
    assert.deepEqual(campaign, {
        name: 'Acme Clinics - December 2026 Strategy', objective: 'Sales', description: briefAnswer().description, primary_cta: 'Shop the tools',
        audience_description: 'Home gardeners in Indian cities', audience_type: 'B2C', offering_type: 'Product', claim_restrictions: '', custom_instructions: HOUSE_RULES, calendar_duration: '7 Days',
        min_age: 18, max_age: 65, target_location: 'Worldwide', language: 'English', tone: 'Default Brand Tone', image_tone: 'auto',
    });
});

test('brief limits: long text is cut at a sentence, short text or a made-up objective goes to the other provider', async () => {
    const { brand } = await buildBrand(page);
    const sentence = 'Gardeners get more done with better tools. ';
    world.ai = () => briefAnswer({ description: sentence.repeat(30), claim_restrictions: 'none' });
    const long = await writeBrief(brand);
    assert.ok(long.description.length <= 600 && long.description.endsWith('tools.'));
    assert.equal(long.claim_restrictions, '');
    for (const bad of [{ description: 'Buy now.' }, { objective: 'World peace' }, { primary_cta: ' ' }]) {
        world.aiCalls = [];
        world.ai = ({ provider }) => briefAnswer(provider === 'merge' ? bad : {});
        assert.equal((await writeBrief(brand)).primary_cta, 'Shop the tools');
        assert.equal(world.aiCalls.length, 2);
    }
    world.ai = () => briefAnswer({ description: 'Buy now.' });
    await assert.rejects(writeBrief(brand), /too short/);
});

test('the lead\'s answers win over the AI, and an offer keeps the lead\'s own words', async () => {
    const { brand } = await buildBrand(page);
    const offer = '20% off on all spades until Sunday';
    const campaign = await writeBrief(brand, { goal: 'Lead generation', offer, action: 'Message us' });
    assert.deepEqual([campaign.objective, campaign.primary_cta, campaign.description], ['Lead generation', 'Message us', `Promote: ${offer}. ${briefAnswer().description}`]);
    const { prompt } = world.aiCalls.at(-1);
    assert.match(prompt, /<owner_answers>\nObjective: Lead generation\nWhat to promote: 20% off on all spades until Sunday\nWhat readers should do: Message us\n<\/owner_answers>/);

    world.ai = () => briefAnswer({ description: 'Gardeners get more done with better tools. '.repeat(30) });
    const long = await writeBrief(brand, { goal: 'Sales', offer: `${'spade '.repeat(49)}now!`, action: '' });
    assert.ok(long.description.length <= 600 && long.description.startsWith('Promote: spade') && long.description.includes('now! Gardeners') && long.description.endsWith('tools.'), long.description);
    assert.equal(long.primary_cta, 'Shop the tools');
    await writeBrief(brand, { goal: '', offer: '', action: '' });
    assert.doesNotMatch(world.aiCalls.at(-1).prompt, /<owner_answers>/);
});

test('claim rules are required for regulated industries only, and the audience is written only when the brand has none', async () => {
    const { brand } = await buildBrand(page);
    world.ai = ({ provider }) => briefAnswer(provider === 'merge' ? {} : { claim_restrictions: 'No promised cures' });
    const clinic = await writeBrief({ ...brand, industry: 'Healthcare/Medical', target_audience: '' });
    assert.equal(clinic.claim_restrictions, 'No promised cures');
    assert.equal(clinic.audience_description, 'Home gardeners');
});

test('files stay inside the storage folder', async () => {
    process.env.STORAGE_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'kgaa-storage-'));
    try {
        assert.equal(await saveFile('brand-1', 'logo.png', 'x'), 'brand-1/logo.png');
        assert.deepEqual(await fs.readdir(path.join(process.env.STORAGE_DIR, 'brand-1')), ['logo.png']);
        for (const [folder, name] of [['..', 'a'], ['a/b', 'c'], ['a', '../b'], ['', 'a'], ['a', 'x..y']]) await assert.rejects(saveFile(folder, name, 'x'), /Unsafe/);
    } finally {
        await fs.rm(process.env.STORAGE_DIR, { recursive: true });
    }
});
