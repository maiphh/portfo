import type { APIRoute } from "astro";
import { shareApi } from "~/lib/wall-admin/gateway";

export const prerender = false;
export const ALL: APIRoute = shareApi;
