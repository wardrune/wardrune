import { defineRouteMiddleware } from "@astrojs/starlight/route-data";

// Edit links point at docs/ in the repo, not the site's symlink to it.
export const onRequest = defineRouteMiddleware((context) => {
  const route = context.locals.starlightRoute;
  if (route.editUrl) route.editUrl = new URL(route.editUrl.href.replace("/site/src/content/docs/", "/docs/"));
});
