# Blog topics — backlog and log

Not a post: files starting with "_" are skipped by the blog collection (src/content.config.ts).
The biweekly blog routine reads this file before picking a topic and updates it after publishing.

Themes the blog covers: designing and running complex software systems, AI engineering in practice
(LLM apps, RAG, agents, evals, AI-assisted development), backend/full-stack engineering (TypeScript,
Node.js, Python, AWS, Postgres), and lessons from the projects listed on /projects.

## Published

| date | slug | main keyword | secondary keywords |
| --- | --- | --- | --- |
| 2025-03-10 | first-blog | software engineer journey | career |
| 2026-12-15 | llm-structured-output-typescript | llm structured output | zod llm validation, json schema llm, llm json retry |

### 2026-12-15 topic choice

Last post was tagged career, so this run picked theme (b) AI engineering in practice. Candidates researched:
"llm structured output" (zod/JSON schema/retries), "how to evaluate llm features" (evals in CI),
"llm observability opentelemetry". Structured output won: high how-to intent, and ranking articles
(mostly dev.to/Medium) focus on "turn on JSON mode + Zod" while rarely covering what native schema
enforcement does NOT guarantee (refusals, truncation, semantic errors) or schema design for the model.
Evals and observability stay in the backlog (observability now has an OTel GenAI semconv angle).

## Backlog

| topic / keyword | angle | why |
| --- | --- | --- |
| how to evaluate LLM features before shipping | evals as tests: golden sets, LLM-as-judge pitfalls, regression gates in CI | every AI feature needs it, few practical guides |
| RAG architecture in production | chunking, hybrid search, reranking, citations, when RAG is the wrong tool | core AI engineer topic, high search interest |
| building AI agents that don't go off the rails | tool design, permissions, human-in-the-loop, budgets, observability | agents are the current wave; practical > hype |
| designing a two-sided B2B marketplace | data model, matching, notifications; lessons from Optisena | grounded in a real project on /projects |
| monorepo for a small product team | Turborepo, shared types, web + mobile + landing in one repo | grounded in Optisena stack |
| modular monolith vs microservices | when to split, boundaries, data ownership, migration path | evergreen "complex systems" topic |
| event-driven architecture on AWS | SQS/SNS/EventBridge, idempotency, retries, dead-letter queues | AWS + complex systems |
| idempotency and retries in distributed systems | idempotency keys, outbox pattern, exactly-once myths | evergreen, strong long-tail |
| cost control for LLM apps | prompt caching, model routing, batching, token budgets | every team hits LLM bills |
| AI-assisted coding workflow that actually works | specs, small PRs, tests first, review discipline with coding agents | personal practice, high interest |
| making a website readable for AI agents | llms.txt, Markdown negotiation, structured data | done on this very site |
| Garmin Connect IQ watch app development | building Cooper Test, Monkey C constraints, sensors | niche long-tail, grounded in a project |
| OCR + LLM pipelines | Plantastic: image → OCR → LLM, error handling, UX for uncertainty | grounded in a project |
| observability for LLM systems | tracing prompts and tool calls, metrics, debugging bad answers; OpenTelemetry GenAI semantic conventions (agent/tool spans) | under-covered practical topic; OTel GenAI conventions actively evolving in 2026 |
| structured output in Python | Pydantic version of the TS post: schema design, validation, retries | pairs with llm-structured-output-typescript |
| Postgres patterns for SaaS backends | row-level security, migrations, soft deletes, audit logs | Supabase/Postgres experience |
