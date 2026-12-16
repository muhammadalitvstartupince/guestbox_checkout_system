const HELP_CENTER_BASE = "https://help.guestbox.net/api/kb/public";

interface ArticleIndex {
  slug: string;
  title: string;
  category?: string;
}

interface ArticleFull {
  slug: string;
  title: string;
  content?: string;
  markdown?: string;
}

interface SearchResult {
  slug: string;
  title: string;
  snippet?: string;
}

// In-memory cache with 24h TTL
let cachedSummary: string | null = null;
let cachedAt = 0;
const TTL_MS = 24 * 60 * 60 * 1000;

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { next: { revalidate: 86400 } });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function getKnowledgeBaseSummary(): Promise<string> {
  if (cachedSummary && Date.now() - cachedAt < TTL_MS) return cachedSummary;

  const [articles, faq] = await Promise.all([
    fetchJson<ArticleIndex[]>(`${HELP_CENTER_BASE}/articles`),
    fetchJson<{ categories?: { name: string; articles?: { title: string; slug: string }[] }[] }>(`${HELP_CENTER_BASE}/help-overview`),
  ]);

  const lines: string[] = ["HELP CENTER KNOWLEDGE (from help.guestbox.net):"];

  if (faq?.categories) {
    for (const cat of faq.categories) {
      lines.push(`\n${cat.name}:`);
      if (cat.articles) {
        for (const a of cat.articles) {
          lines.push(`  - ${a.title}`);
        }
      }
    }
  } else if (articles) {
    // Fallback: just list article titles
    lines.push("\nAvailable articles:");
    for (const a of articles.slice(0, 50)) {
      lines.push(`  - ${a.title} (${a.slug})`);
    }
  }

  cachedSummary = lines.join("\n");
  cachedAt = Date.now();
  return cachedSummary;
}

export async function searchHelpCenter(query: string): Promise<string> {
  const results = await fetchJson<SearchResult[] | { results?: SearchResult[] }>(
    `${HELP_CENTER_BASE}/search?q=${encodeURIComponent(query)}`
  );

  const items: SearchResult[] = Array.isArray(results)
    ? results
    : results?.results ?? [];

  if (items.length === 0) {
    return `No Help Center articles found for "${query}".`;
  }

  // Fetch full content for top 3 results
  const top = items.slice(0, 3);
  const fullArticles = await Promise.all(
    top.map((r) => fetchJson<ArticleFull>(`${HELP_CENTER_BASE}/article?slug=${encodeURIComponent(r.slug)}`))
  );

  const parts: string[] = [];
  for (const article of fullArticles) {
    if (!article) continue;
    const body = article.markdown || article.content || "";
    // Truncate to ~1500 chars per article to keep token usage reasonable
    const truncated = body.length > 1500 ? body.slice(0, 1500) + "..." : body;
    parts.push(`## ${article.title}\n${truncated}`);
  }

  return parts.length > 0
    ? `Help Center results for "${query}":\n\n${parts.join("\n\n---\n\n")}`
    : `Found articles for "${query}" but could not load content. Titles: ${top.map((r) => r.title).join(", ")}`;
}
