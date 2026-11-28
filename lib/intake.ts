import 'server-only';
import { doiKey, emptyPaper, type FoundPaper } from '@/lib/research/sources';
import { crossrefWork, openAlexWorks } from '@/lib/research/sources/providers';
import { HttpError } from './http';
import { setPaperStatus, upsertPaper, type Paper, type PaperSource } from './store';

const newId = () => crypto.randomUUID();
export const MAX_PDF_BYTES = 25 * 1024 * 1024;
export const MAX_RECORDS = 1000;

/** Papers the user adds themselves are included straight away; screening is for search results. */
async function addIncluded(projectId: string, found: FoundPaper, source: PaperSource, fullText: string | null = null) {
  const { paper, created } = await upsertPaper(projectId, found, source, fullText);
  if (paper.status !== 'included') await setPaperStatus(paper.id, 'included', 'Added by you');
  return { paper: { ...paper, status: 'included' } as Paper, created };
}

/** Metadata for a DOI from OpenAlex, falling back to Crossref. */
export async function lookupDoi(input: string): Promise<FoundPaper | null> {
  const doi = doiKey(input);
  if (!doi) throw new HttpError(400, 'Enter a DOI such as 10.1000/xyz123 or https://doi.org/10.1000/xyz123.');
  const [hit] = await openAlexWorks('dois', [doi]).catch(() => []);
  if (hit) return hit;
  const record = await crossrefWork(doi).catch(() => null);
  if (!record?.title) return null;
  return {
    ...emptyPaper(newId(), 'crossref'),
    title: record.title,
    doi: record.doi,
    year: record.year,
    venue: record.container,
    abstract: record.abstract,
    type: record.type,
    url: `https://doi.org/${record.doi}`,
    authors: record.authors.map((name) => ({ name })),
  };
}

export async function importDoi(projectId: string, input: string) {
  const found = await lookupDoi(input);
  if (!found) throw new HttpError(404, 'No record was found for this DOI in OpenAlex or Crossref.');
  return addIncluded(projectId, found, 'doi');
}

/** BibTeX or RIS records into papers. Only records with a title are kept. */
export function parseBibliography(text: string, format: 'bibtex' | 'ris'): FoundPaper[] {
  const records: Record<string, string>[] = [];
  if (format === 'ris') {
    let current: Record<string, string> = {};
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9]{2})\s+-\s?(.*)$/);
      if (!m) continue;
      if (m[1] === 'ER') {
        records.push(current);
        current = {};
      } else current[m[1]] = current[m[1]] ? `${current[m[1]]}; ${m[2]}` : m[2];
    }
    if (Object.keys(current).length) records.push(current);
  } else {
    const starts = [...text.matchAll(/@\w+\s*\{[^,]+,/g)];
    for (let r = 0; r < starts.length; r++) {
      const body = text.slice(starts[r].index! + starts[r][0].length, starts[r + 1]?.index ?? text.length);
      const record: Record<string, string> = {};
      const re = /(\w+)\s*=\s*/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(body))) {
        let i = re.lastIndex;
        let value = '';
        const opening = body[i];
        if (opening === '{' || opening === '"') {
          i++;
          let depth = opening === '{' ? 1 : 0;
          for (; i < body.length; i++) {
            const ch = body[i];
            if (opening === '{' && ch === '{') depth++;
            if (opening === '{' && ch === '}' && --depth === 0) break;
            if (opening === '"' && ch === '"' && body[i - 1] !== '\\') break;
            value += ch;
          }
          re.lastIndex = i + 1;
        } else {
          const end = body.indexOf(',', i);
          value = body.slice(i, end < 0 ? body.length : end);
          re.lastIndex = end < 0 ? body.length : end + 1;
        }
        record[match[1].toLowerCase()] = value.replace(/[{}]/g, '').trim();
      }
      records.push(record);
    }
  }
  return records
    .filter((r) => r.title || r.TI || r.T1)
    .map((r) => ({
      ...emptyPaper(newId(), 'upload'),
      title: r.title || r.TI || r.T1,
      doi: (r.doi || r.DO || '').replace(/^https?:\/\/(dx\.)?doi\.org\//, '') || null,
      year: Number((r.year || r.PY || r.Y1 || '').slice(0, 4)) || null,
      abstract: r.abstract || r.AB || null,
      venue: r.journal || r.JO || r.T2 || null,
      url: r.url || r.UR || null,
      authors: (r.author || r.AU || '')
        .split(/\s+and\s+|;\s*/)
        .filter(Boolean)
        .map((name) => ({ name })),
    }));
}

export async function importBibliography(projectId: string, text: string, format: 'bibtex' | 'ris') {
  const records = parseBibliography(text, format);
  if (!records.length) throw new HttpError(400, `No ${format === 'ris' ? 'RIS' : 'BibTeX'} records with a title were found.`);
  if (records.length > MAX_RECORDS) throw new HttpError(400, `Import at most ${MAX_RECORDS} records at a time.`);
  let created = 0;
  for (const record of records) if ((await addIncluded(projectId, record, format)).created) created++;
  return { records: records.length, created };
}

/** A private PDF: its text is stored with the paper (the file itself is not kept). */
export async function importPdf(projectId: string, bytes: Uint8Array, fileName: string) {
  if (bytes.byteLength > MAX_PDF_BYTES) throw new HttpError(413, 'PDFs up to 25 MB are supported.');
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') throw new HttpError(400, 'Choose a valid PDF file.');
  const { PDFParse } = await import('pdf-parse');
  const parser = new PDFParse({ data: bytes });
  let pages: { num: number; text: string }[];
  try {
    pages = (await parser.getText()).pages;
  } catch {
    throw new HttpError(422, 'This PDF could not be read. Try an unencrypted PDF with selectable text.');
  } finally {
    await parser.destroy();
  }
  if (!pages.some((p) => p.text.trim().length > 30))
    throw new HttpError(422, 'This PDF contains no readable text. Run OCR on scanned pages before uploading.');
  const text = pages.map((p) => p.text).join('\n');
  const doi = text.match(/10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i)?.[0]?.replace(/[.,;]+$/, '') ?? null;
  const name = fileName.replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 180) || 'paper.pdf';
  // Prefer real metadata when the PDF names its DOI; otherwise take the first substantial line as the title.
  const metadata = doi ? await lookupDoi(doi).catch(() => null) : null;
  const title =
    pages[0].text
      .split('\n')
      .find((l) => l.trim().length > 15 && !/doi|https?:/i.test(l))
      ?.trim()
      .slice(0, 300) || name.replace(/\.pdf$/i, '');
  const found: FoundPaper = metadata ?? { ...emptyPaper(newId(), 'upload'), title, doi };
  return addIncluded(projectId, found, 'pdf', text);
}
