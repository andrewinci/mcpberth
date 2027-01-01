import { z } from "zod";
import { serverBase, serverUrl } from "./server-url.js";
import { type Connector, ConnectorError, defineTool, type InstallContext } from "./types.js";

/** Seerr refuses queries with reserved characters, including spaces sent as `+`. */
const encode = (value: string) =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

async function api<T>(
  ctx: InstallContext,
  path: string,
  options: {
    method?: string;
    query?: Record<string, string | number | undefined>;
    body?: unknown;
  } = {},
): Promise<T> {
  const base = serverBase(ctx, ctx.config.server_url, "Seerr");
  const query = Object.entries(options.query ?? {})
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${encode(String(value))}`)
    .join("&");
  const key = ctx.getSecret("api_key");
  if (!key) throw new ConnectorError("Enter your Seerr API key in mcpberth.");
  let response: Response;
  try {
    response = await ctx.fetch(`${base}/api/v1${path}${query && `?${query}`}`, {
      method: options.method ?? "GET",
      headers: {
        "x-api-key": key,
        ...(options.body !== undefined && { "content-type": "application/json" }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      // A redirect would take the API key somewhere the user did not configure.
      redirect: "error",
      signal: ctx.signal,
    });
  } catch {
    throw new ConnectorError(`Cannot reach the Seerr server at ${base}`);
  }
  if (response.status === 401) throw new ConnectorError("Seerr rejected the API key.");
  if (!response.ok) {
    const error = (await response.json().catch(() => ({}))) as { message?: string };
    throw new ConnectorError(
      `Seerr error ${response.status}: ${error.message ?? response.statusText}`,
    );
  }
  // 202 means there was nothing left to request.
  if (response.status === 202) {
    throw new ConnectorError("Nothing new to request: it is already requested or available.");
  }
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

const mediaStatuses: Record<number, string> = {
  1: "unknown",
  2: "pending",
  3: "processing",
  4: "partially available",
  5: "available",
  6: "blocklisted",
  7: "deleted",
};

const requestStatuses: Record<number, string> = {
  1: "pending approval",
  2: "approved",
  3: "declined",
  4: "failed",
  5: "completed",
};

interface Media {
  id: number;
  mediaType?: string;
  title?: string;
  name?: string;
  releaseDate?: string;
  firstAirDate?: string;
  overview?: string;
  voteAverage?: number;
  genres?: { name: string }[];
  seasons?: { seasonNumber: number; episodeCount?: number }[];
  mediaInfo?: { status?: number; seasons?: { seasonNumber: number; status: number }[] };
}

export function summary(media: Media, mediaType = media.mediaType) {
  return {
    mediaType,
    mediaId: media.id,
    title: media.title ?? media.name,
    year: (media.releaseDate ?? media.firstAirDate)?.slice(0, 4) || undefined,
    status: media.mediaInfo?.status ? mediaStatuses[media.mediaInfo.status] : "not requested",
    overview: media.overview,
  };
}

/** Search and trending also list people, who cannot be requested. */
const titles = (result: { page: number; totalPages: number; results: Media[] }) => ({
  page: result.page,
  totalPages: result.totalPages,
  results: result.results
    .filter((media) => media.mediaType === "movie" || media.mediaType === "tv")
    .map((media) => summary(media)),
});

interface Request {
  id: number;
  status: number;
  createdAt?: string;
  is4k?: boolean;
  type?: string;
  media?: { tmdbId?: number; mediaType?: string; status?: number };
  requestedBy?: { displayName?: string };
  seasons?: { seasonNumber: number }[];
}

const mediaType = z.enum(["movie", "tv"]);
const mediaId = z.number().int().positive().describe("The TMDB ID, as returned by search");
const requestId = z.number().int().positive();
const page = z.number().int().min(1).optional();

export const seerr: Connector = {
  id: "seerr",
  category: "media",
  name: "Seerr",
  description: "Find films and series, request them on your Seerr server and follow the requests.",
  icon: "🎬",
  highlights: ["The API key acts as the server's administrator"],
  docsUrl: "https://github.com/andrewinci/mcpberth/blob/main/docs/seerr.md",
  configSchema: z.object({
    server_url: serverUrl.meta({
      title: "Server URL",
      description: "As reachable from mcpberth, e.g. http://seerr.internal:5055",
    }),
    api_key: z
      .string()
      .trim()
      .min(1)
      .meta({ title: "API key", description: "From Settings, General in Seerr", secret: true }),
  }),
  async healthcheck(ctx) {
    // Unlike /status, this needs a valid key.
    await api(ctx, "/auth/me");
  },
  tools: (ctx) => {
    const details = (type: "movie" | "tv", id: number) => api<Media>(ctx, `/${type}/${id}`);
    const act = async (id: number, action: "approve" | "decline") => {
      const request = await api<Request>(ctx, `/request/${id}/${action}`, { method: "POST" });
      return { requestId: id, status: requestStatuses[request.status] };
    };
    return [
      defineTool({
        name: "search",
        description: "Search for films and series",
        input: z.object({ query: z.string().trim().min(1), page }),
        handler: async (input) =>
          titles(await api(ctx, "/search", { query: { query: input.query, page: input.page } })),
      }),
      defineTool({
        name: "trending",
        description: "List films and series that are popular now",
        input: z.object({ page }),
        handler: async (input) =>
          titles(await api(ctx, "/discover/trending", { query: { page: input.page } })),
      }),
      defineTool({
        name: "get_media",
        description: "Get a film or series, whether it is available, and the seasons of a series",
        input: z.object({ mediaType, mediaId }),
        handler: async (input) => {
          const media = await details(input.mediaType, input.mediaId);
          return {
            ...summary(media, input.mediaType),
            rating: media.voteAverage,
            genres: media.genres?.map((genre) => genre.name),
            seasons: media.seasons?.map(({ seasonNumber, episodeCount }) => {
              const known = media.mediaInfo?.seasons?.find((s) => s.seasonNumber === seasonNumber);
              return {
                seasonNumber,
                episodeCount,
                status: known ? mediaStatuses[known.status] : undefined,
              };
            }),
          };
        },
      }),
      defineTool({
        name: "list_requests",
        description: "List requests, newest first",
        input: z.object({
          filter: z
            .enum(["all", "pending", "approved", "processing", "available", "failed"])
            .optional(),
          limit: z.number().int().min(1).max(50).optional(),
          skip: z.number().int().min(0).optional(),
        }),
        handler: async (input) => {
          const result = await api<{ pageInfo: { results: number }; results: Request[] }>(
            ctx,
            "/request",
            {
              query: {
                filter: input.filter,
                take: input.limit ?? 10,
                skip: input.skip,
                sort: "added",
              },
            },
          );
          // Requests carry only IDs, so titles are looked up one by one.
          const requests = await Promise.all(
            result.results.map(async (request) => {
              const type = mediaType.safeParse(request.media?.mediaType ?? request.type).data;
              const tmdbId = request.media?.tmdbId;
              const media =
                type && tmdbId ? await details(type, tmdbId).catch(() => undefined) : undefined;
              return {
                requestId: request.id,
                title: media?.title ?? media?.name,
                mediaType: type,
                mediaId: tmdbId,
                status: requestStatuses[request.status],
                mediaStatus: request.media?.status && mediaStatuses[request.media.status],
                requestedBy: request.requestedBy?.displayName,
                created: request.createdAt,
                is4k: request.is4k,
                seasons: request.seasons?.map((season) => season.seasonNumber),
              };
            }),
          );
          return { total: result.pageInfo.results, requests };
        },
      }),
      defineTool({
        name: "create_request",
        description: "Request a film or series. With an administrator's key it is approved at once",
        input: z.object({
          mediaType,
          mediaId,
          seasons: z
            .array(z.number().int().min(0))
            .min(1)
            .optional()
            .describe("For series: season numbers; all seasons if left out"),
          is4k: z.boolean().optional(),
        }),
        handler: async (input) => {
          const request = await api<Request>(ctx, "/request", {
            method: "POST",
            body: {
              mediaType: input.mediaType,
              mediaId: input.mediaId,
              is4k: input.is4k,
              seasons: input.mediaType === "tv" ? (input.seasons ?? "all") : undefined,
            },
          });
          return { requestId: request.id, status: requestStatuses[request.status] };
        },
      }),
      defineTool({
        name: "approve_request",
        description: "Approve a pending request, which starts the download",
        // Decides on what other people asked for.
        defaultDisabled: true,
        input: z.object({ requestId }),
        handler: async (input) => act(input.requestId, "approve"),
      }),
      defineTool({
        name: "decline_request",
        description: "Decline a pending request",
        defaultDisabled: true,
        input: z.object({ requestId }),
        handler: async (input) => act(input.requestId, "decline"),
      }),
      defineTool({
        name: "delete_request",
        description: "Delete a request",
        defaultDisabled: true,
        input: z.object({ requestId }),
        handler: async (input) => {
          await api(ctx, `/request/${input.requestId}`, { method: "DELETE" });
          return { deleted: input.requestId };
        },
      }),
    ];
  },
};
