import { ProjectsHome } from '@/components/ProjectsHome';

export default function Home() {
  return (
    <>
      <section className="mb-8 max-w-3xl">
        <h1 className="font-serif text-3xl font-semibold tracking-tight">Find research gaps you can defend</h1>
        <p className="mt-3 text-muted">
          Search OpenAlex, Semantic Scholar, Crossref, PubMed, Europe PMC and arXiv, screen the abstracts, extract an evidence matrix
          and get gap candidates that cite the exact passages they rest on. Then check each gap against fresh searches.
        </p>
      </section>
      <ProjectsHome />
    </>
  );
}
