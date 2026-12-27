import { pageLabel } from "./page_map.ts";

export type Crumb = { href: string; label: string };

function homeCrumb(titles: Record<string, string>): Crumb {
  return { href: "/", label: pageLabel("/", titles["/"]) };
}

export function breadcrumbs(path: string, titles: Record<string, string> = {}): Crumb[] {
  if (path === "/") return [homeCrumb(titles)];
  const crumbs: Crumb[] = [homeCrumb(titles)];
  if (path === "/p" || path.startsWith("/p/")) {
    crumbs.push({ href: "/p", label: "Reports" });
    if (path === "/p") return crumbs;
    const segs = path.slice("/p/".length).split("/").filter(Boolean);
    let href = "/p";
    for (const seg of segs) {
      href += `/${seg}`;
      crumbs.push({ href, label: pageLabel(href, titles[href]) });
    }
    return crumbs;
  }
  crumbs.push({ href: path, label: pageLabel(path, titles[path]) });
  return crumbs;
}
