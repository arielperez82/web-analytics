import { defineCloudflareConfig } from "@opennextjs/cloudflare";

/** Every page and route is rendered per request, so there is nothing to keep in a cache. */
export default defineCloudflareConfig();
