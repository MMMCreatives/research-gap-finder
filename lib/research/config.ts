/**
 * Server-side configuration for the research engine. Values come from the environment only; nothing
 * here is sent to the browser. See `.env.example`.
 */
import { SITE } from '@/lib/site';

const env = (name: string) => (process.env[name] ?? '').trim();

export const config = {
  /** Polite-pool contact for Crossref, OpenAlex, NCBI and Unpaywall (required by Unpaywall). */
  contactEmail: env('CONTACT_EMAIL') || env('OPENALEX_EMAIL'),
  openalexApiKey: env('OPENALEX_API_KEY'),
  semanticScholarApiKey: env('SEMANTIC_SCHOLAR_API_KEY'),
  ncbiApiKey: env('NCBI_API_KEY'),
};

export const USER_AGENT = `${SITE.name.replace(/\s+/g, '')}/0.1 (+${SITE.url}${config.contactEmail ? `; mailto:${config.contactEmail}` : ''})`;
