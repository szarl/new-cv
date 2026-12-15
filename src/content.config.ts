import { glob } from 'astro/loaders';
import { defineCollection, z } from 'astro:content';

// Blog posts: one Markdown file per post in src/content/blog/<slug>.md, served at /blog/<slug>.
// Files starting with "_" (e.g. _topics.md, the topic backlog) are not posts and are skipped.
const blog = defineCollection({
	loader: glob({ base: './src/content/blog', pattern: '[^_]*.md' }),
	schema: z.object({
		title: z.string().min(10).max(80),
		description: z.string().min(50).max(170),
		date: z.coerce.date(),
		updated: z.coerce.date().optional(),
		tags: z.array(z.string()).default([]),
		draft: z.boolean().default(false),
	}),
});

export const collections = { blog };
