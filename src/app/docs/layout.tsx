import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { DocsNav } from "@/components/docs/docs-nav";
import { groupedDocs } from "@/lib/docs";

export default function DocsLayout({ children }: LayoutProps<"/docs">) {
  const groups = groupedDocs().map((g) => ({ group: g.group, docs: g.docs.map((d) => ({ slug: d.slug, title: d.title })) }));
  return (
    <>
      <SiteHeader />
      <div className="paper flex-1">
        <div className="mx-auto max-w-[1240px] px-5 lg:grid lg:grid-cols-[232px_minmax(0,1fr)] lg:gap-10">
          <DocsNav groups={groups} />
          <div className="min-w-0">{children}</div>
        </div>
      </div>
      <SiteFooter />
    </>
  );
}
