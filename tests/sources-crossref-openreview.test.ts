import { describe, expect, it } from 'vitest';
import { crossrefToFound, openReviewToFound } from '@/lib/research/sources/providers';

describe('Crossref search records', () => {
  it('maps a journal article with a JATS abstract and an open licence', () => {
    const p = crossrefToFound({
      DOI: '10.1002/1348-9585.12345',
      type: 'journal-article',
      title: ['Remote work and sleep problems among workers in Japan'],
      author: [{ given: 'Aiko', family: 'Sato' }, { given: 'Ken', family: 'Ito' }],
      'container-title': ['Journal of Occupational Health &amp; Safety'],
      abstract: '<jats:title>ABSTRACT</jats:title><jats:p>Remote work has been established as a method of working.</jats:p>',
      published: { 'date-parts': [[2025, 6, 8]] },
      'is-referenced-by-count': 4,
      license: [{ URL: 'http://creativecommons.org/licenses/by/4.0/' }],
      link: [{ URL: 'https://example.org/a.pdf', 'content-type': 'application/pdf' }],
    });
    expect(p).toMatchObject({
      id: 'crossref:10.1002/1348-9585.12345',
      doi: '10.1002/1348-9585.12345',
      year: 2025,
      publication_date: '2025-06-08',
      venue: 'Journal of Occupational Health & Safety',
      abstract: 'Remote work has been established as a method of working.',
      cited_by_count: 4,
      is_oa: true,
      pdf_url: 'https://example.org/a.pdf',
      is_preprint: false,
      providers: ['crossref'],
    });
    expect(p.authors.map((a) => a.name)).toEqual(['Aiko Sato', 'Ken Ito']);
  });

  it('treats posted content as a preprint and leaves partial dates and closed links alone', () => {
    const p = crossrefToFound({
      DOI: '10.31234/osf.io/abcde',
      type: 'posted-content',
      title: ['A preprint'],
      issued: { 'date-parts': [[2024]] },
      link: [{ URL: 'https://example.org/b.pdf', 'content-type': 'application/pdf' }],
    });
    expect(p).toMatchObject({ year: 2024, publication_date: null, is_preprint: true, is_oa: false, pdf_url: null, abstract: null });
  });
});

describe('OpenReview search records', () => {
  const note = (content: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    id: 'abc123',
    forum: 'abc123',
    pdate: Date.UTC(2025, 0, 22),
    content: Object.fromEntries(Object.entries(content).map(([k, v]) => [k, { value: v }])),
    ...extra,
  });

  it('maps an accepted conference paper hosted on OpenReview', () => {
    const p = openReviewToFound(
      note({
        title: 'Multimodal sleep staging',
        authors: ['Ana Lee', 'Bo Chen'],
        abstract: 'We study sleep staging.',
        venue: 'ICLR 2025 Poster',
        venueid: 'ICLR.cc/2025/Conference',
        pdf: '/pdf/3b6e.pdf',
        keywords: ['Sleep staging', 'Multimodal'],
      }),
    )!;
    expect(p).toMatchObject({
      id: 'openreview:abc123',
      year: 2025,
      publication_date: '2025-01-22',
      venue: 'ICLR 2025 Poster',
      is_oa: true,
      pdf_url: 'https://openreview.net/pdf/3b6e.pdf',
      url: 'https://openreview.net/forum?id=abc123',
      is_preprint: false,
      keywords: ['Sleep staging', 'Multimodal'],
      providers: ['openreview'],
    });
    expect(p.journal?.name).toBe('ICLR 2025 Poster');
  });

  it('marks unaccepted submissions as preprints and drops withdrawn ones', () => {
    expect(openReviewToFound(note({ title: 'Under review', venue: 'Submitted to ICLR 2026', venueid: 'ICLR.cc/2026/Conference/Submission' }))?.is_preprint).toBe(true);
    expect(openReviewToFound(note({ title: 'Gone', venue: 'ICLR 2024 Conference Withdrawn Submission', venueid: 'ICLR.cc/2024/Conference/Withdrawn_Submission' }))).toBeNull();
    expect(openReviewToFound(note({ title: 'Gone', venue: 'NeurIPS 2024 Desk Rejected Submission' }))).toBeNull();
  });

  it('treats DBLP arXiv copies (CoRR) as preprints', () => {
    expect(openReviewToFound(note({ title: 'RAGAS', venue: 'CoRR 2023', venueid: 'dblp.org/journals/CORR/2023' }))?.is_preprint).toBe(true);
  });

  it('keeps imported DBLP records as published, without a made-up date', () => {
    const p = openReviewToFound(
      note(
        { title: 'Sleep sensing', authors: ['X Y'], venue: 'IEEE Trans. Biomed. Circuits Syst. 2017', venueid: 'dblp.org/journals/TBCAS/2017', pdf: 'https://ieeexplore.ieee.org/x.pdf' },
        { pdate: Date.UTC(2017, 0, 1) },
      ),
    )!;
    expect(p).toMatchObject({ year: 2017, publication_date: null, is_preprint: false, is_oa: false, pdf_url: null, url: 'https://ieeexplore.ieee.org/x.pdf' });
  });
});
