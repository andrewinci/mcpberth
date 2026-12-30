import { randomUUID } from "node:crypto";
import ICAL from "ical.js";
import { z } from "zod";
import {
  appleUrl,
  appPassword,
  dav,
  davHome,
  hasType,
  HIGHLIGHT,
  multistatus,
  NS,
} from "./apple.js";
import { type Connector, ConnectorError, defineTool, type InstallContext } from "./types.js";

const ROOT = "https://caldav.icloud.com/";

type Component = InstanceType<typeof ICAL.Component>;
type Time = InstanceType<typeof ICAL.Time>;

async function calendars(ctx: InstallContext) {
  const home = await davHome(ctx, ROOT, "c:calendar-home-set");
  const body = `<d:propfind ${NS}><d:prop><d:displayname/><d:resourcetype/>
    <c:supported-calendar-component-set/></d:prop></d:propfind>`;
  const found = await multistatus(ctx, home, "PROPFIND", "1", body);
  return found
    .filter((resource) => {
      const set = resource.prop["supported-calendar-component-set"] as
        { comp?: { "@_name": string }[] } | undefined;
      // Reminder lists are calendars too, but hold no events.
      return hasType(resource, "calendar") && set?.comp?.some((c) => c["@_name"] === "VEVENT");
    })
    .map((resource) => ({
      calendarId: resource.url,
      name: String(resource.prop.displayname ?? "Calendar"),
    }));
}

async function chosenCalendar(ctx: InstallContext, calendarId?: string): Promise<string> {
  if (calendarId) return appleUrl(calendarId);
  const all = await calendars(ctx);
  const wanted = String(ctx.config.default_calendar ?? "").toLowerCase();
  const found = wanted ? all.find((c) => c.name.toLowerCase() === wanted) : all[0];
  if (!found) throw new ConnectorError("Calendar not found. Use list_calendars.");
  return found.calendarId;
}

function parseCalendar(data: string): Component {
  const calendar = new ICAL.Component(ICAL.parse(data));
  for (const zone of calendar.getAllSubcomponents("vtimezone")) {
    ICAL.TimezoneService.register(zone);
  }
  return calendar;
}

const format = (time: Time) => (time.isDate ? time.toString() : time.toJSDate().toISOString());

interface EventSummary {
  eventId: string;
  summary: string;
  start: string;
  end: string;
  location?: string;
  description?: string;
  recurring?: boolean;
}

/** The occurrences of the events in one .ics file that fall inside the range. */
export function occurrences(eventId: string, data: string, min: Date, max: Date): EventSummary[] {
  const events = parseCalendar(data).getAllSubcomponents("vevent");
  const master = events.find((e) => !e.hasProperty("recurrence-id")) ?? events[0];
  if (!master) return [];
  const event = new ICAL.Event(master);
  for (const other of events) {
    if (other !== master && other.hasProperty("recurrence-id")) event.relateException(other);
  }
  const found: EventSummary[] = [];
  const add = (item: InstanceType<typeof ICAL.Event>, start: Time, end: Time) => {
    if (end.toJSDate() <= min || start.toJSDate() >= max) return;
    found.push({
      eventId,
      summary: item.summary,
      start: format(start),
      end: format(end),
      location: item.location || undefined,
      description: item.description?.slice(0, 2_000) || undefined,
      recurring: event.isRecurring() || undefined,
    });
  };
  if (!event.isRecurring()) {
    add(event, event.startDate, event.endDate);
    return found;
  }
  const iterator = event.iterator();
  // Bounded, as a rule can repeat forever.
  for (let i = 0; i < 5_000; i++) {
    const next = iterator.next();
    if (!next || next.toJSDate() >= max) break;
    const occurrence = event.getOccurrenceDetails(next);
    add(occurrence.item, occurrence.startDate, occurrence.endDate);
  }
  return found;
}

const icalStamp = (date: Date) => date.toISOString().replace(/[-:]|\.\d{3}/g, "");

const when = z
  .union([z.iso.datetime({ offset: true }), z.iso.date()])
  .describe("RFC 3339 with offset, or YYYY-MM-DD for all-day events (end date is exclusive)");
const eventFields = {
  summary: z.string().min(1),
  start: when,
  end: when,
  location: z.string().optional(),
  description: z.string().optional(),
};
type Fields = Partial<z.output<z.ZodObject<typeof eventFields>>>;

const toTime = (value: string): Time =>
  value.length === 10
    ? ICAL.Time.fromDateString(value)
    : ICAL.Time.fromJSDate(new Date(value), true);

function apply(event: Component, fields: Fields) {
  for (const key of ["summary", "location", "description"] as const) {
    const value = fields[key];
    if (value !== undefined) event.updatePropertyWithValue(key, value);
  }
  for (const [property, value] of [
    ["dtstart", fields.start],
    ["dtend", fields.end],
  ] as const) {
    if (!value) continue;
    // Replaced rather than updated, to drop the old time zone and value type.
    event.removeAllProperties(property);
    event.addPropertyWithValue(property, toTime(value));
  }
  if (fields.end) event.removeAllProperties("duration");
  event.updatePropertyWithValue("dtstamp", ICAL.Time.fromJSDate(new Date(), true));
  const parsed = new ICAL.Event(event);
  if (parsed.startDate.isDate !== parsed.endDate.isDate) {
    throw new ConnectorError("Start and end must both be dates or both be times");
  }
  if (parsed.endDate.toJSDate() < parsed.startDate.toJSDate()) {
    throw new ConnectorError("The event would end before it starts");
  }
}

const eventId = z.string().min(1).describe("eventId from list_events");
const calendarId = z
  .string()
  .optional()
  .describe("calendarId from list_calendars; defaults to the configured calendar");
const put = { "content-type": "text/calendar; charset=utf-8" };

export const icloudCalendar: Connector = {
  id: "icloud-calendar",
  category: "calendar",
  name: "iCloud Calendar",
  description: "List, create, change and delete events.",
  icon: "🗓️",
  highlights: [HIGHLIGHT, "Reminders are not included: Apple offers no access to them"],
  docsUrl: "https://github.com/andrewinci/mcpberth/blob/main/docs/apple.md",
  configSchema: z.object({
    apple_id: z.email().meta({ title: "Apple Account email" }),
    app_password: appPassword,
    default_calendar: z
      .string()
      .optional()
      .meta({ title: "Default calendar", description: "Its name; empty uses the first one" }),
  }),
  async healthcheck(ctx) {
    await calendars(ctx);
  },
  tools: (ctx) => [
    defineTool({
      name: "list_calendars",
      description: "List calendars",
      input: z.object({}),
      handler: async () => calendars(ctx),
    }),
    defineTool({
      name: "list_events",
      description: "List or search events in all calendars or one. Defaults to the next 7 days.",
      input: z.object({
        calendarId: z.string().optional().describe("Defaults to every calendar"),
        timeMin: z.iso.datetime({ offset: true }).optional(),
        timeMax: z.iso.datetime({ offset: true }).optional(),
        query: z.string().optional(),
        maxResults: z.number().int().min(1).max(500).optional(),
      }),
      handler: async (input) => {
        const min = input.timeMin ? new Date(input.timeMin) : new Date();
        const max = input.timeMax
          ? new Date(input.timeMax)
          : new Date(min.getTime() + 7 * 86_400_000);
        const ids = input.calendarId
          ? [appleUrl(input.calendarId)]
          : (await calendars(ctx)).map((c) => c.calendarId);
        const body = `<c:calendar-query ${NS}><d:prop><c:calendar-data/></d:prop>
          <c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">
          <c:time-range start="${icalStamp(min)}" end="${icalStamp(max)}"/>
          </c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
        const results = await Promise.all(
          ids.map((id) => multistatus(ctx, id, "REPORT", "1", body)),
        );
        const query = input.query?.toLowerCase();
        return results
          .flat()
          .flatMap((r) => occurrences(r.url, String(r.prop["calendar-data"] ?? ""), min, max))
          .filter(
            (e) =>
              !query ||
              [e.summary, e.location, e.description].join(" ").toLowerCase().includes(query),
          )
          .sort((a, b) => a.start.localeCompare(b.start))
          .slice(0, input.maxResults ?? 100);
      },
    }),
    defineTool({
      name: "create_event",
      description: "Create an event",
      input: z.object({ calendarId, ...eventFields }),
      handler: async ({ calendarId: id, ...fields }) => {
        const calendar = new ICAL.Component("vcalendar");
        calendar.addPropertyWithValue("version", "2.0");
        calendar.addPropertyWithValue("prodid", "-//mcpberth//EN");
        const event = new ICAL.Component("vevent");
        const uid = randomUUID();
        event.addPropertyWithValue("uid", uid);
        apply(event, fields);
        calendar.addSubcomponent(event);
        const url = new URL(`${uid}.ics`, await chosenCalendar(ctx, id)).href;
        await dav(ctx, url, "PUT", {
          headers: { ...put, "if-none-match": "*" },
          body: calendar.toString(),
        });
        return { eventId: url };
      },
    }),
    defineTool({
      name: "update_event",
      description:
        "Change an event. For a repeating event this changes the whole series, and not its times.",
      input: z.object({ eventId, ...z.object(eventFields).partial().shape }),
      handler: async ({ eventId: id, ...fields }) => {
        const current = await dav(ctx, appleUrl(id), "GET");
        const calendar = parseCalendar(await current.response.text());
        const events = calendar.getAllSubcomponents("vevent");
        const event = events.find((e) => !e.hasProperty("recurrence-id")) ?? events[0];
        if (!event) throw new ConnectorError("Event not found");
        // New times would be stored in UTC and drift across daylight saving changes.
        if (event.hasProperty("rrule") && (fields.start || fields.end)) {
          throw new ConnectorError("Change the times of a repeating event in the Calendar app");
        }
        apply(event, fields);
        const sequence = Number(event.getFirstPropertyValue("sequence") ?? 0);
        event.updatePropertyWithValue("sequence", sequence + 1);
        const etag = current.response.headers.get("etag");
        await dav(ctx, current.url, "PUT", {
          headers: { ...put, ...(etag && { "if-match": etag }) },
          body: calendar.toString(),
        });
        return { eventId: id };
      },
    }),
    defineTool({
      name: "delete_event",
      defaultDisabled: true,
      description: "Delete an event, including all repeats of a repeating one",
      input: z.object({ eventId }),
      handler: async (input) => {
        if (!input.eventId.endsWith(".ics")) throw new ConnectorError("Not an event ID");
        await dav(ctx, appleUrl(input.eventId), "DELETE");
        return { deleted: input.eventId };
      },
    }),
  ],
};
