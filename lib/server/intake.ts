import "server-only";
import { createHash } from "node:crypto";
import { emptyPaper, type FoundPaper } from "@/lib/research/sources/types";
import { planOf } from "@/lib/plans";
import { db, newId, now } from "./db";
import { HttpError } from "./http";
import {
  getPaper,
  saveFullText,
  setScreening,
  upsertPaper,
  fullTextOf,
} from "./papers";
import { deleteObject, getObject, putObject } from "./storage";

export type Upload = {
  id: string;
  project_id: string;
  paper_id: string;
  filename: string;
  size: number;
  storage_key: string;
  mime: string;
};
const uploadQueues = new Map<string, Promise<void>>();
export async function storePdf(
  projectId: string,
  user: { id: string; plan: string },
  file: File,
) {
  const previous = uploadQueues.get(user.id) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  uploadQueues.set(user.id, current);
  await previous;
  try {
    return await storePdfNow(projectId, user, file);
  } finally {
    release();
    if (uploadQueues.get(user.id) === current) uploadQueues.delete(user.id);
  }
}
async function storePdfNow(
  projectId: string,
  user: { id: string; plan: string },
  file: File,
) {
  if (file.size > 20 * 1024 * 1024)
    throw new HttpError(413, "Upload at most 20 MB per PDF.");
  const bytes = Buffer.from(await file.arrayBuffer());
  const hash = createHash("sha256").update(bytes).digest("hex");
  const existing = await db.first<Upload>("uploads", {
    project_id: projectId,
    content_hash: hash,
  });
  if (existing)
    return {
      paper: await getPaper(existing.paper_id),
      upload: {
        id: existing.id,
        filename: existing.filename,
        size: existing.size,
        pages: (await fullTextOf(existing.paper_id))?.length ?? 0,
      },
    };
  const ceiling = planOf(user.plan).pdfStorageMb * 1024 * 1024;
  const projectIds = (
    await db.find<{ id: string }>("projects", { owner_id: user.id }, { select: ["id"] })
  ).map((p) => p.id);
  let used = 0;
  for (const id of projectIds)
    for (const u of await db.find<{ size: number }>("uploads", { project_id: id }, { select: ["size"] }))
      used += Number(u.size ?? 0);
  if (file.size > 20 * 1024 * 1024 || used + file.size > ceiling)
    throw new HttpError(
      413,
      "PDF exceeds the 20 MB per-file or account storage limit.",
    );
  if (bytes.subarray(0, 5).toString() !== "%PDF-")
    throw new HttpError(400, "Choose a valid PDF file.");
  // Loaded lazily so a PDF library problem only affects uploads, not every importing route.
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: bytes });
  let pages: { num: number; text: string }[];
  try {
    const result = await parser.getText();
    pages = result.pages;
  } catch {
    throw new HttpError(
      422,
      "This PDF could not be read. Try an unencrypted PDF with selectable text.",
    );
  } finally {
    await parser.destroy();
  }
  if (!pages.some((p) => p.text.trim().length > 30))
    throw new HttpError(
      422,
      "This PDF contains no readable text. Run OCR on scanned pages before uploading.",
    );
  const text = pages.map((p) => p.text).join("\n");
  const doi =
    text
      .match(/10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i)?.[0]
      ?.replace(/[.,;]+$/, "") ?? null;
  const name =
    file.name.replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 180) || "paper.pdf";
  const title =
    pages[0].text
      .split("\n")
      .find((l) => l.trim().length > 15 && !/doi|https?:/i.test(l))
      ?.trim()
      .slice(0, 300) || name.replace(/\.pdf$/i, "");
  const found: FoundPaper = {
    ...emptyPaper(newId(), "upload"),
    title,
    doi,
    abstract: null,
  };
  const { paper } = await upsertPaper(
    projectId,
    found,
    {
      search_id: newId(),
      query: name,
      provider: "upload",
      purpose: "private PDF upload",
    },
    "upload",
  );
  const sections = pages.map((p) => ({
    heading: `Page ${p.num}`,
    paragraphs: p.text
      .split(/\n\s*\n/)
      .map((t) => t.trim())
      .filter(Boolean),
  }));
  await saveFullText(paper.id, "read", sections);
  await setScreening(
    paper.id,
    "included",
    "Paper supplied by the project owner; review eligibility.",
    "user",
  );
  const id = newId(),
    key = `private/${user.id}/${projectId}/${id}.pdf`;
  await putObject(key, new Uint8Array(bytes), "application/pdf");
  await db.set("uploads", id, {
    project_id: projectId,
    paper_id: paper.id,
    filename: name,
    size: file.size,
    storage_key: key,
    mime: "application/pdf",
    created_at: now(),
    content_hash: hash,
  });
  return {
    paper: await getPaper(paper.id),
    upload: { id, filename: name, size: file.size, pages: pages.length },
  };
}
export async function uploadBytes(upload: Upload): Promise<Uint8Array> {
  const bytes = await getObject(upload.storage_key);
  if (!bytes) throw new HttpError(404, "File not found.");
  return bytes;
}
export async function deleteUploads(projectId: string) {
  for (const upload of await privateUploads(projectId))
    await deleteObject(upload.storage_key);
}

/** BibTeX values are parsed with balanced braces so titles containing braces are preserved. */
export function parseBibliography(
  text: string,
  format: "bibtex" | "ris",
): FoundPaper[] {
  const records: Record<string, string>[] = [];
  if (format === "ris") {
    let current: Record<string, string> = {};
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9]{2})\s+-\s?(.*)$/);
      if (!m) continue;
      if (m[1] === "ER") {
        records.push(current);
        current = {};
      } else current[m[1]] = current[m[1]] ? `${current[m[1]]}; ${m[2]}` : m[2];
    }
    if (Object.keys(current).length) records.push(current);
  } else {
    const starts = [...text.matchAll(/@\w+\s*\{[^,]+,/g)];
    for (let r = 0; r < starts.length; r++) {
      const body = text.slice(
          starts[r].index! + starts[r][0].length,
          starts[r + 1]?.index ?? text.length,
        ),
        record: Record<string, string> = {};
      const re = /(\w+)\s*=\s*/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(body))) {
        let i = re.lastIndex,
          value = "";
        const opening = body[i];
        if (opening === "{" || opening === '"') {
          i++;
          let depth = opening === "{" ? 1 : 0;
          for (; i < body.length; i++) {
            const ch = body[i];
            if (opening === "{" && ch === "{") depth++;
            if (opening === "{" && ch === "}" && --depth === 0) break;
            if (opening === '"' && ch === '"' && body[i - 1] !== "\\") break;
            value += ch;
          }
          re.lastIndex = i + 1;
        } else {
          const end = body.indexOf(",", i);
          value = body.slice(i, end < 0 ? body.length : end);
          re.lastIndex = end < 0 ? body.length : end + 1;
        }
        record[match[1].toLowerCase()] = value.replace(/[{}]/g, "").trim();
      }
      records.push(record);
    }
  }
  return records
    .filter((r) => r.title || r.TI || r.T1)
    .map((r) => ({
      ...emptyPaper(newId(), "upload"),
      title: r.title || r.TI || r.T1,
      doi:
        (r.doi || r.DO || "").replace(/^https?:\/\/(dx\.)?doi\.org\//, "") ||
        null,
      year: Number((r.year || r.PY || r.Y1 || "").slice(0, 4)) || null,
      abstract: r.abstract || r.AB || null,
      venue: r.journal || r.JO || r.T2 || null,
      url: r.url || r.UR || null,
      authors: (r.author || r.AU || "")
        .split(/\s+and\s+|;\s*/)
        .filter(Boolean)
        .map((name) => ({ name })),
    }));
}
export async function importPapers(
  projectId: string,
  papers: FoundPaper[],
  label: string,
) {
  if (papers.length > 1000)
    throw new HttpError(400, "Import up to 1,000 records at a time.");
  let added = 0;
  const ids: string[] = [];
  for (const found of papers) {
    const result = await upsertPaper(
      projectId,
      found,
      {
        search_id: newId(),
        query: label,
        provider: found.providers.join(","),
        purpose: "user import",
      },
      "import",
    );
    if (result.isNew) added++;
    ids.push(result.paper.id);
  }
  return { added, duplicates: papers.length - added, paperIds: ids };
}
export async function copyLibrary(projectId: string, ownerId: string, ids: string[]) {
  let added = 0;
  const imported: string[] = [];
  for (const id of ids) {
    const p = await getPaper(id);
    const owner = p
      ? await db.get<{ owner_id: string | null }>("projects", p.project_id)
      : undefined;
    if (!p || owner?.owner_id !== ownerId)
      throw new HttpError(404, "Library paper not found.");
    const found: FoundPaper = {
      ...emptyPaper(p.id, "upload"),
      ...p,
      cited_by_count: p.cited_by,
      is_oa: !!p.oa_url,
      type: null,
      journal: null,
      tldr: null,
      study_type: p.study_type as FoundPaper["study_type"],
      references: p.references ?? undefined,
    };
    const target = await upsertPaper(
      projectId,
      found,
      {
        search_id: newId(),
        query: p.title,
        provider: "upload",
        purpose: "Selected from your library",
      },
      "import",
    );
    if (target.isNew) added++;
    imported.push(target.paper.id);
    const sections = await fullTextOf(p.id);
    if (sections) await saveFullText(target.paper.id, "read", sections);
    await setScreening(
      target.paper.id,
      "included",
      "Selected by you from your private library; review eligibility.",
      "user",
    );
  }
  return { added, duplicates: ids.length - added, paperIds: imported };
}
export function privateUploads(projectId: string) {
  return db.find<Upload>("uploads", { project_id: projectId });
}
