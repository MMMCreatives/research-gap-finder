/**
 * Open-access full-text retrieval (Europe PMC, Unpaywall, open PDFs) is part of the hosted edition.
 * This edition reads abstracts and the PDFs you upload, so nothing is fetched here.
 */
import 'server-only';
import type { FullTextSection } from '@/lib/research/sources/providers';
import type { Paper } from './papers';

export async function readOpenText(_paper: Paper): Promise<FullTextSection[] | null> {
  return null;
}
