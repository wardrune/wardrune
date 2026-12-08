import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { docsSchema } from "@astrojs/starlight/schema";

// src/content/docs is a symlink to the repo's docs/, so GitHub and the site share one source.
export const collections = {
  docs: defineCollection({
    loader: glob({ pattern: ["**/*.md", "!research/**"], base: "./src/content/docs" }),
    schema: docsSchema(),
  }),
};
