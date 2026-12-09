import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DocEmbed } from "@/components/docs/embed";
import { Toc } from "@/components/docs/toc";
import { BRAND } from "@/lib/brand";
import { getDoc, neighbours, renderDoc } from "@/lib/docs";

// Embeds read the evidence and deployment records on each request.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/docs/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const d = getDoc(slug);
  if (!d) return { title: "Not found" };
  return { title: d.title, description: d.description, alternates: { canonical: `/docs/${d.slug}` }, openGraph: { title: d.title, description: d.description } };
}

export default async function DocPage({ params }: PageProps<"/docs/[slug]">) {
  const { slug } = await params;
  const doc = getDoc(slug);
  if (!doc) notFound();
  const { segments, toc } = renderDoc(doc.body);
  const { prev, next } = neighbours(doc.slug);
  const repo = BRAND.repo.replace(/\/$/, "");

  return (
    <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_200px] xl:gap-10">
      <main id="main" className="min-w-0 py-8 lg:py-12">
        <article>
          <header>
            <h1 className="display text-[2.2rem] [overflow-wrap:anywhere] sm:text-5xl">{doc.title}</h1>
            {doc.description && <p className="mt-4 max-w-[62ch] text-lg text-prussian/80">{doc.description}</p>}
          </header>
          <Toc items={toc} variant="inline" />
          <div className="mt-6">
            {segments.map((s, i) =>
              s.kind === "embed" ? (
                <DocEmbed key={i} name={s.name} slug={doc.slug} />
              ) : (
                <div
                  key={i}
                  className="prose-doc [&_a.anchor]:no-underline! [&_a.anchor]:text-inherit [&_a.anchor:hover]:underline! [&_h2]:scroll-mt-24 [&_h3]:scroll-mt-24 [&_.table-wrap]:overflow-x-auto [&_pre]:max-w-full [&_p_code]:[overflow-wrap:anywhere] [&_li_code]:[overflow-wrap:anywhere] [&_td_code]:[overflow-wrap:anywhere] [&_ul_ul]:my-1 [&_li]:my-1"
                  dangerouslySetInnerHTML={{ __html: s.html }}
                />
              ),
            )}
          </div>
        </article>

        <footer className="mt-14 border-t border-prussian/25 pt-6">
          {repo && (
            <p className="mb-6 text-sm">
              <a href={doc.slug === "spec" ? `${repo}/blob/main/docs/spec.md` : `${repo}/blob/main/content/docs/${doc.slug}.md`} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                Edit this page
              </a>
            </p>
          )}
          <nav aria-label="Previous and next" className="grid gap-3 sm:grid-cols-2">
            {prev ? (
              <Link href={`/docs/${prev.slug}`} className="block border border-prussian/25 p-4 hover:border-prussian">
                <span className="block text-sm text-prussian/70">Previous</span>
                <span className="font-semibold">{prev.title}</span>
              </Link>
            ) : (
              <span />
            )}
            {next && (
              <Link href={`/docs/${next.slug}`} className="block border border-prussian/25 p-4 text-right hover:border-prussian">
                <span className="block text-sm text-prussian/70">Next</span>
                <span className="font-semibold">{next.title}</span>
              </Link>
            )}
          </nav>
        </footer>
      </main>
      <aside className="hidden py-12 xl:block">
        <Toc items={toc} variant="side" />
      </aside>
    </div>
  );
}
