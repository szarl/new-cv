// Checks one blog post end to end, so the biweekly blog routine doesn't have to improvise
// shell loops with curl (those trip permission prompts).
//
// Usage: node scripts/blog/check-blog-post.mjs <slug>          local: reads the build output
//                                                               (run `npm run build` first), checks the
//                                                               post page, every internal and external
//                                                               link on it, /blog, sitemap and rss.xml
//        node scripts/blog/check-blog-post.mjs <slug> --live   production: polls karol-rutkowski.com
//                                                               until the post is live (max ~8 min),
//                                                               then checks title, /blog, sitemap, rss
// Exit 0 = OK, 1 = something failed (reasons printed).

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRouter } from '../../tests/vercel-router.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SITE = 'https://karol-rutkowski.com';
const slug = process.argv[2];
const live = process.argv.includes('--live');

if (!slug || slug.startsWith('-')) {
	console.error('Usage: node scripts/blog/check-blog-post.mjs <slug> [--live]');
	process.exit(1);
}

const errors = [];
const fail = (msg) => {
	errors.push(msg);
	console.log(`FAIL ${msg}`);
};
const ok = (msg) => console.log(`ok   ${msg}`);
const warn = (msg) => console.log(`warn ${msg}`);
const titleOf = (html) => (html.match(/<title>([^<]*)<\/title>/) || [])[1];
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

// --- Source file -------------------------------------------------------------------------------
const source = path.join(root, 'src', 'content', 'blog', `${slug}.md`);
if (!existsSync(source)) {
	console.log(`FAIL missing src/content/blog/${slug}.md`);
	process.exit(1);
}
const md = readFileSync(source, 'utf8').replace(/\r\n/g, '\n');
const fm = md.match(/^---\n([\s\S]*?)\n---\n/);
if (!fm) {
	console.log('FAIL no front matter');
	process.exit(1);
}
const field = (name) => {
	const m = fm[1].match(new RegExp(`^${name}:\\s*(.+)$`, 'm'));
	return m ? m[1].trim().replace(/^(['"])(.*)\1$/, '$2') : undefined;
};
const title = field('title');
const description = field('description');
const body = md.slice(fm[0].length);
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 70) fail(`slug "${slug}" must be lowercase-kebab-case, max 70 chars`);
if (!title || title.length < 30 || title.length > 70) fail(`title should be 30-70 chars (is ${title?.length ?? 0})`);
else ok(`title (${title.length} chars)`);
if (!description || description.length < 120 || description.length > 165) fail(`description should be 120-165 chars (is ${description?.length ?? 0})`);
else ok(`description (${description.length} chars)`);
if (!/^date:\s*\d{4}-\d{2}-\d{2}\s*$/m.test(fm[1])) fail('date must be YYYY-MM-DD');
if (/^draft:\s*true/m.test(fm[1])) fail('post is marked draft: true');
if (/^# /m.test(body.replace(/```[\s\S]*?```/g, ''))) fail('body must not contain an H1 (# ...); the title is the H1');
const words = body.replace(/```[\s\S]*?```/g, ' ').split(/\s+/).filter(Boolean).length;
if (words < 900) fail(`body has ${words} words, expected 1100-1800`);
else if (words > 2400) warn(`body has ${words} words, that's long`);
else ok(`body ${words} words`);
if ((body.match(/^## /gm) || []).length < 3) fail('expected at least 3 ## sections');

if (live) await checkLive();
else await checkLocal();

if (errors.length) {
	console.log(`\n${errors.length} problem(s) — fix the post and run again.`);
	process.exit(1);
}
console.log('\nall good');

// --- Local build output -------------------------------------------------------------------------
async function checkLocal() {
	const output = path.join(root, '.vercel', 'output');
	if (!existsSync(path.join(output, 'config.json'))) {
		fail('no build output — run: npm run build');
		return;
	}
	const request = createRouter(output);
	const page = request(`/blog/${slug}`, { Accept: 'text/html' });
	if (page.status !== 200 || !page.body) {
		fail(`/blog/${slug} → ${page.status} (not built? run npm run build)`);
		return;
	}
	ok(`/blog/${slug} → 200`);
	const html = page.body;
	if (decode(titleOf(html) ?? '') !== `${title} - Karol Rutkowski`) fail(`<title> is "${titleOf(html)}"`);
	else ok('<title>');
	if (!html.includes(`<link rel="canonical" href="${SITE}/blog/${slug}"`)) fail('canonical link missing or wrong');
	if (!html.includes('"@type":"BlogPosting"')) fail('BlogPosting JSON-LD missing');
	if (!html.includes('<meta property="og:type" content="article"')) fail('og:type article missing');

	const hrefs = [...html.matchAll(/<a\s[^>]*href="([^"]+)"/g)].map((m) => decode(m[1]));
	const internal = [...new Set(hrefs.filter((h) => h.startsWith('/') && !h.startsWith('//')).map((h) => h.split(/[?#]/)[0] || '/'))];
	for (const href of internal) {
		const res = request(href, { Accept: 'text/html' });
		if (res.status === 200 || (res.function && res.status !== 404)) ok(`link ${href}`);
		else fail(`internal link ${href} → ${res.status}`);
	}
	const postBodyHtml = (html.split('class="post-body"')[1] ?? '').split('class="post-cta')[0];
	const bodyInternal = [...postBodyHtml.matchAll(/href="(\/[^"]*)"/g)].filter((m) => !m[1].startsWith('//'));
	if (bodyInternal.length < 2) fail(`post body links internally ${bodyInternal.length}x, expected at least 2 (e.g. /projects, an older /blog/ post, /contact)`);

	const external = [...new Set(hrefs.filter((h) => /^https?:\/\//.test(h) && !h.startsWith(SITE)))];
	await Promise.all(external.map(checkExternal));

	const list = request('/blog', { Accept: 'text/html' });
	if (list.body?.includes(`href="/blog/${slug}"`)) ok('/blog lists the post');
	else fail('/blog does not link the post');

	const staticDir = path.join(output, 'static');
	const sitemaps = readdirSync(staticDir).filter((f) => /^sitemap-\d+\.xml$/.test(f));
	const inSitemap = sitemaps.some((f) => readFileSync(path.join(staticDir, f), 'utf8').includes(`<loc>${SITE}/blog/${slug}</loc>`));
	if (inSitemap) ok('sitemap');
	else fail('post missing from sitemap');

	const rss = request('/rss.xml');
	if (rss.body?.includes(`<link>${SITE}/blog/${slug}</link>`)) ok('rss.xml');
	else fail('post missing from rss.xml');
}

// External links: catches made-up URLs. Sites that block bots (401/403/429) only warn.
async function checkExternal(url) {
	try {
		const res = await fetch(url, {
			redirect: 'follow',
			signal: AbortSignal.timeout(15000),
			headers: { 'User-Agent': 'Mozilla/5.0 (blog link checker)', Accept: 'text/html,*/*' },
		});
		if (res.ok) ok(`external ${url}`);
		else if ([401, 403, 405, 429, 999].includes(res.status)) warn(`external ${url} → ${res.status} (bot-blocked? open it yourself to confirm)`);
		else fail(`external link ${url} → ${res.status}`);
	} catch (e) {
		fail(`external link ${url} → ${e.cause?.code ?? e.name}`);
	}
}

// --- Production ---------------------------------------------------------------------------------
async function checkLive() {
	const url = `${SITE}/blog/${slug}`;
	const deadline = Date.now() + 8 * 60 * 1000;
	let html;
	while (Date.now() < deadline) {
		const res = await fetch(url, { headers: { Accept: 'text/html' }, cache: 'no-store' }).catch(() => null);
		if (res?.status === 200) {
			const body = await res.text();
			if (decode(titleOf(body) ?? '') === `${title} - Karol Rutkowski`) {
				html = body;
				break;
			}
		}
		console.log(`...waiting for ${url} (${res?.status ?? 'network error'})`);
		await new Promise((r) => setTimeout(r, 20000));
	}
	if (!html) {
		fail(`${url} not live with the right title after 8 min — check the Vercel deployment`);
		return;
	}
	ok(`${url} → 200 with the right title`);
	const get = (p) => fetch(`${SITE}${p}`, { cache: 'no-store' }).then((r) => r.text()).catch(() => '');
	if ((await get('/blog')).includes(`href="/blog/${slug}"`)) ok('/blog lists the post');
	else fail('/blog does not list the post');
	if ((await get('/sitemap-0.xml')).includes(`<loc>${url}</loc>`)) ok('sitemap');
	else fail('post missing from live sitemap-0.xml');
	if ((await get('/rss.xml')).includes(`<link>${url}</link>`)) ok('rss.xml');
	else fail('post missing from live rss.xml');
}
