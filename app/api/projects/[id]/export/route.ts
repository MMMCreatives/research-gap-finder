
/**
 * File exports: Markdown, CSV, BibTeX and RIS. (PDF, Word and Excel reports are part of the hosted
 * edition.) Private: ownership is checked and responses are never cached.
 */
import { HttpError, readProject, route, type Ctx } from '@/lib/server/api';
import {
  bibliography,
  gapMarkdown,
  gapsCsv,
  matrixCsv,
  buildSnapshot,
  snapshotMarkdown,
} from '@/lib/server/reports';
import { gapInProject } from '@/lib/server/gaps';

const file = (content: string, name: string, type: string) =>
  new Response(content, {
    headers: {
      'Content-Type': `${type}; charset=utf-8`,
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex',
    },
  });

export const GET = route(
  async (request: Request, ctx: Ctx<{ id: string }>) => {
    const { project } = await readProject(request, ctx);
    const sp = new URL(request.url).searchParams;
    const slug =
      project.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .slice(0, 40) || 'project';
    const gapId = sp.get('gapId') ?? undefined;
    if (gapId && !(await gapInProject(project.id, gapId)))
      throw new HttpError(404, 'Gap not found.');
    switch (sp.get('type')) {
      case 'gaps_md':
        return file(
          snapshotMarkdown(await buildSnapshot(project.id), 'gaps'),
          `${slug}-gaps.md`,
          'text/markdown',
        );
      case 'matrix_csv':
        return file(
          await matrixCsv(project.id),
          `${slug}-evidence-matrix.csv`,
          'text/csv',
        );
      case 'gaps_csv':
        return file(await gapsCsv(project.id), `${slug}-gaps.csv`, 'text/csv');
      case 'bibtex':
        return file(
          await bibliography(
            project.id,
            'bibtex',
            sp.get('scope') === 'all' ? 'all' : 'included',
            gapId,
          ),
          `${slug}.bib`,
          'application/x-bibtex',
        );
      case 'ris':
        return file(
          await bibliography(
            project.id,
            'ris',
            sp.get('scope') === 'all' ? 'all' : 'included',
            gapId,
          ),
          `${slug}.ris`,
          'application/x-research-info-systems',
        );
      case 'gap_md': {
        if (!gapId) throw new HttpError(400, 'gapId is required.');
        return file(
          await gapMarkdown(gapId),
          `${slug}-${(await gapInProject(project.id, gapId))!.code}.md`,
          'text/markdown',
        );
      }
      default:
        throw new HttpError(400, 'Unknown export type.');
    }
  },
);
