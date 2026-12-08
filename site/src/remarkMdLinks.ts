// Docs link each other as `page.md` so they work on GitHub. On the site each page is a
// directory (/wardrune/page/), so `page.md#x` becomes `/base/page/#x`.
type Node = { type: string; url?: string; children?: Node[] };

export default function remarkMdLinks({ base }: { base: string }) {
  const walk = (node: Node) => {
    if (node.type === "link" && node.url) {
      node.url = node.url.replace(/^([\w-]+)\.md(#.*)?$/, `${base}/$1/$2`);
    }
    node.children?.forEach(walk);
  };
  return walk;
}
