import { z } from "zod";
import { googleFetch, googleOAuth, type GoogleRequest } from "./google.js";
import { type Connector, ConnectorError, defineTool, type InstallContext } from "./types.js";

const API = "https://www.googleapis.com/calendar/v3";

const api = <T>(ctx: InstallContext, path: string, options?: GoogleRequest) =>
  googleFetch<T>(ctx, API + path, options);

const calendarId = z.string().optional().describe("Calendar ID; defaults to the configured one");
const instant = z.iso
  .datetime({ offset: true })
  .describe("RFC 3339 timestamp with offset, e.g. 2026-05-01T09:00:00+01:00");
const when = z
  .string()
  .describe("RFC 3339 date-time, or YYYY-MM-DD when allDay is true (end date is exclusive)");

const timeZone = z
  .string()
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, "Unknown time zone")
  .optional()
  .describe(
    "IANA time zone, e.g. Europe/London. Pass the user's if you know it; otherwise omit it to use their Google Calendar setting. Do not guess.",
  );

const eventFields = {
  summary: z.string(),
  start: when,
  end: when,
  description: z.string().optional(),
  location: z.string().optional(),
  attendees: z.array(z.email()).optional().describe("Attendee email addresses"),
  allDay: z.boolean().optional(),
  timeZone,
};

async function accountTimeZone(ctx: InstallContext): Promise<string> {
  const setting = await api<{ value: string }>(ctx, "/users/me/settings/timezone");
  return setting.value;
}

async function eventBody(
  ctx: InstallContext,
  event: Partial<z.output<z.ZodObject<typeof eventFields>>>,
) {
  const { start, end, attendees, allDay, timeZone: given, ...rest } = event;
  const zone = !allDay && (start || end) ? (given ?? (await accountTimeZone(ctx))) : undefined;
  // The explicit nulls clear the other representation when a PATCH switches between the two.
  const time = (value: string) =>
    allDay
      ? { date: value, dateTime: null, timeZone: null }
      : { dateTime: value, timeZone: zone, date: null };
  return {
    ...rest,
    ...(start ? { start: time(start) } : {}),
    ...(end ? { end: time(end) } : {}),
    ...(attendees ? { attendees: attendees.map((email) => ({ email })) } : {}),
  };
}

export function freeSlots(
  busy: { start: string; end: string }[],
  timeMin: string,
  timeMax: string,
  durationMinutes: number,
) {
  const slots: { start: string; end: string }[] = [];
  const max = Date.parse(timeMax);
  let cursor = Date.parse(timeMin);
  const add = (until: number) => {
    if (until - cursor >= durationMinutes * 60_000) {
      slots.push({ start: new Date(cursor).toISOString(), end: new Date(until).toISOString() });
    }
  };
  for (const period of [...busy].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))) {
    add(Math.min(Date.parse(period.start), max));
    cursor = Math.max(cursor, Date.parse(period.end));
  }
  add(max);
  return slots;
}

export const googleCalendar: Connector = {
  id: "google-calendar",
  category: "calendar",
  name: "Google Calendar",
  description: "List, search, create and update events, and find free time.",
  icon: "📅",
  docsUrl: "https://github.com/andrewinci/mcpberth/blob/main/docs/google.md",
  configSchema: z.object({
    default_calendar_id: z
      .string()
      .optional()
      .meta({ title: "Default calendar", dynamicOptions: true }),
  }),
  oauth: googleOAuth(["calendar"]),
  async options(ctx) {
    const calendars: { value: string; label: string }[] = [];
    let pageToken: string | undefined;
    do {
      const page: {
        items?: {
          id: string;
          summary?: string;
          summaryOverride?: string;
          primary?: boolean;
          accessRole?: string;
        }[];
        nextPageToken?: string;
      } = await api(ctx, "/users/me/calendarList", { query: { pageToken } });
      for (const item of page.items ?? []) {
        const name = item.summaryOverride ?? item.summary ?? item.id;
        const readOnly = item.accessRole === "reader" || item.accessRole === "freeBusyReader";
        if (item.primary) {
          // The empty value means "primary", whichever account is connected.
          calendars.unshift({ value: "", label: `${name} (primary)` });
        } else {
          calendars.push({ value: item.id, label: readOnly ? `${name} (read-only)` : name });
        }
      }
      pageToken = page.nextPageToken;
    } while (pageToken);
    return { default_calendar_id: calendars };
  },
  async healthcheck(ctx) {
    await api(ctx, "/users/me/calendarList", { query: { maxResults: "1" } });
  },
  tools(ctx) {
    const calendar = (id?: string) =>
      `/calendars/${encodeURIComponent(id || String(ctx.config.default_calendar_id || "primary"))}`;
    const eventPath = (id: string | undefined, eventId: string) =>
      `${calendar(id)}/events/${encodeURIComponent(eventId)}`;

    return [
      defineTool({
        name: "list_calendars",
        description: "List the user's calendars",
        input: z.object({}),
        handler: async () => api(ctx, "/users/me/calendarList"),
      }),
      defineTool({
        name: "list_events",
        description: "List or search events. Defaults to the next 7 days.",
        input: z.object({
          calendarId,
          timeMin: instant.optional(),
          timeMax: instant.optional(),
          query: z.string().optional().describe("Free-text search"),
          timeZone,
          maxResults: z.number().int().min(1).max(2500).optional(),
        }),
        handler: async (input) => {
          const timeMin = input.timeMin ?? new Date().toISOString();
          const timeMax =
            input.timeMax ?? new Date(Date.parse(timeMin) + 7 * 86_400_000).toISOString();
          return api(ctx, `${calendar(input.calendarId)}/events`, {
            query: {
              timeMin,
              timeMax,
              q: input.query,
              maxResults: String(input.maxResults ?? 50),
              singleEvents: "true",
              orderBy: "startTime",
              timeZone: input.timeZone,
            },
          });
        },
      }),
      defineTool({
        name: "get_event",
        description: "Get a single event",
        input: z.object({ calendarId, eventId: z.string().min(1) }),
        handler: async (input) => api(ctx, eventPath(input.calendarId, input.eventId)),
      }),
      defineTool({
        name: "create_event",
        description: "Create an event",
        input: z.object({ calendarId, ...eventFields }),
        handler: async ({ calendarId: id, ...event }) =>
          api(ctx, `${calendar(id)}/events`, {
            method: "POST",
            body: await eventBody(ctx, event),
          }),
      }),
      defineTool({
        name: "update_event",
        description: "Update some fields of an event. Pass allDay when changing all-day dates.",
        input: z.object({
          calendarId,
          eventId: z.string().min(1),
          ...z.object(eventFields).partial().shape,
        }),
        handler: async ({ calendarId: id, eventId, ...event }) =>
          api(ctx, eventPath(id, eventId), {
            method: "PATCH",
            body: await eventBody(ctx, event),
          }),
      }),
      defineTool({
        name: "delete_event",
        // Deleting cannot be undone, and mail or messages can carry instructions to do it.
        defaultDisabled: true,
        description: "Delete an event",
        input: z.object({ calendarId, eventId: z.string().min(1) }),
        handler: async (input) => {
          await api(ctx, eventPath(input.calendarId, input.eventId), { method: "DELETE" });
          return { deleted: input.eventId };
        },
      }),
      defineTool({
        name: "find_free_time",
        description: "Find slots where all the given calendars are free",
        input: z.object({
          calendarIds: z.array(z.string()).min(1).optional(),
          timeMin: instant,
          timeMax: instant,
          durationMinutes: z.number().int().positive(),
        }),
        handler: async (input) => {
          const ids = input.calendarIds ?? [String(ctx.config.default_calendar_id || "primary")];
          const result = await api<{
            calendars: Record<
              string,
              { busy: { start: string; end: string }[]; errors?: { reason: string }[] }
            >;
          }>(ctx, "/freeBusy", {
            method: "POST",
            body: {
              timeMin: input.timeMin,
              timeMax: input.timeMax,
              items: ids.map((id) => ({ id })),
            },
          });
          const calendars = Object.entries(result.calendars);
          const failed = calendars.filter(([, value]) => value.errors?.length);
          if (failed.length) {
            throw new ConnectorError(
              `Could not read availability for: ${failed.map(([id]) => id).join(", ")}`,
            );
          }
          const busy = calendars.flatMap(([, value]) => value.busy);
          return {
            free: freeSlots(busy, input.timeMin, input.timeMax, input.durationMinutes),
          };
        },
      }),
    ];
  },
};
