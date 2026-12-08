import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import starlightLinksValidator from "starlight-links-validator";
import starlightLlmsTxt from "starlight-llms-txt";
import remarkMdLinks from "./src/remarkMdLinks.ts";

const repo = "https://github.com/wardrune/wardrune";

export default defineConfig({
  site: "https://wardrune.github.io",
  base: "/wardrune",
  trailingSlash: "always",
  markdown: { remarkPlugins: [[remarkMdLinks, { base: "/wardrune" }]] },
  integrations: [
    starlight({
      title: "Wardrune",
      description:
        "A local, encrypted password manager for your terminal. No account, no server, no sync.",
      logo: {
        dark: "./src/assets/logo-dark.svg",
        light: "./src/assets/logo-light.svg",
        alt: "Wardrune",
      },
      favicon: "/favicon.svg",
      social: [{ icon: "github", label: "GitHub", href: repo }],
      editLink: { baseUrl: `${repo}/edit/main/site/` },
      routeMiddleware: "./src/routeData.ts",
      customCss: ["./src/styles.css"],
      lastUpdated: true,
      plugins: [starlightLinksValidator(), starlightLlmsTxt()],
      sidebar: [
        { label: "Start", items: ["getting-started", "configuration"] },
        {
          label: "Guides",
          items: [
            "import",
            "backup",
            "second-factor",
            "browser-fill",
            "iphone",
            "agent-broker",
            "ssh-agent",
          ],
        },
        { label: "Reference", items: ["cli", "shortcuts"] },
        { label: "Security", items: ["security", "agent-broker-threat-model"] },
        {
          label: "Project",
          items: [
            "roadmap",
            { label: "Contributing", link: `${repo}/blob/main/CONTRIBUTING.md` },
            { label: "License (AGPL-3.0)", link: `${repo}/blob/main/LICENSE` },
          ],
        },
      ],
    }),
  ],
});
