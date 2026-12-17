// Small HTML -> plain text converter for job postings. Keeps paragraph and list structure, drops markup.

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', bull: '•', middot: '·',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', reg: '®', trade: '™', eacute: 'é', egrave: 'è', uuml: 'ü', ouml: 'ö', auml: 'ä', ntilde: 'ñ', ccedil: 'ç',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

const DROP_BLOCKS = /<(script|style|noscript|svg|template|iframe|head)\b[\s\S]*?<\/\1\s*>/gi;
const PAGE_CHROME = /<(nav|header|footer|aside|form)\b[\s\S]*?<\/\1\s*>/gi;

/** `page: true` also drops nav/header/footer, for whole web pages rather than a posting's description HTML. */
export function htmlToText(html: string, { page = false } = {}): string {
  // Line breaks in HTML source carry no meaning; only tags make lines.
  let s = html.replace(/<!--[\s\S]*?-->/g, '').replace(DROP_BLOCKS, ' ').replace(/\s+/g, ' ');
  if (page) s = s.replace(PAGE_CHROME, ' ');
  s = s
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/li\s*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div|section|article|main|ul|ol|li|h[1-6]|tr|table|blockquote|pre|dd|dt)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return tidy(decodeEntities(s));
}

/** Collapse runs of spaces, trim lines, and keep at most one blank line between blocks. */
export function tidy(s: string): string {
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v ]+/g, ' ')
    .split('\n').map((l) => l.trim()).join('\n')
    .replace(/\n(- \n)+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** schema.org JobPosting from <script type="application/ld+json">, which most career sites include for search engines. */
export function findJobPostingJsonLd(html: string): { title?: string; company?: string; description?: string } | null {
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    let data: unknown;
    try { data = JSON.parse(m[1].trim()); } catch { continue; }
    const stack: unknown[] = [data];
    while (stack.length) {
      const node = stack.pop();
      if (Array.isArray(node)) { stack.push(...node); continue; }
      if (!node || typeof node !== 'object') continue;
      const o = node as Record<string, unknown>;
      const type = o['@type'];
      if (type === 'JobPosting' || (Array.isArray(type) && type.includes('JobPosting'))) {
        const org = o.hiringOrganization as { name?: unknown } | string | undefined;
        return {
          title: typeof o.title === 'string' ? decodeEntities(o.title) : undefined,
          company: typeof org === 'string' ? org : typeof org?.name === 'string' ? org.name : undefined,
          description: typeof o.description === 'string' ? o.description : undefined,
        };
      }
      if (o['@graph']) stack.push(o['@graph']);
    }
  }
  return null;
}

export const pageTitle = (html: string) => {
  const t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  return t ? tidy(decodeEntities(t)) : undefined;
};
