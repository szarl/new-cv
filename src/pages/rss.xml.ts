import type { APIRoute } from 'astro';
import { SITE_URL } from '../lib/agent-content';
import { getPosts } from '../lib/blog';

export const prerender = true;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const GET: APIRoute = async () => {
	const posts = await getPosts();
	const items = posts
		.map((post) => {
			const link = `${SITE_URL}/blog/${post.id}`;
			const categories = post.data.tags.map((t) => `<category>${esc(t)}</category>`).join('');
			return `<item><title>${esc(post.data.title)}</title><link>${link}</link><guid isPermaLink="true">${link}</guid><pubDate>${post.data.date.toUTCString()}</pubDate><description>${esc(post.data.description)}</description>${categories}</item>`;
		})
		.join('\n');
	const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>Karol Rutkowski - Blog</title>
<link>${SITE_URL}/blog</link>
<atom:link href="${SITE_URL}/rss.xml" rel="self" type="application/rss+xml"/>
<description>Building complex software systems, AI engineering, LLM apps and agents.</description>
<language>en</language>
${items}
</channel>
</rss>
`;
	return new Response(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } });
};
