import { describe, expect, it, vi } from "vitest";
import { appleUrl } from "../src/connectors/apple.js";
import { icloudCalendar, occurrences } from "../src/connectors/icloud-calendar.js";
import { icloudContacts, readCard } from "../src/connectors/icloud-contacts.js";
import { icloudMail } from "../src/connectors/icloud-mail.js";
import type { Connector, InstallContext } from "../src/connectors/types.js";

const mail = vi.hoisted(() => ({
  appended: [] as string[],
  sent: [] as { raw: Buffer; envelope: { to: string[] } }[],
}));

vi.mock("imapflow", () => ({
  ImapFlow: class {
    on() {}
    close() {}
    async connect() {}
    async logout() {}
    async list() {
      return [{ path: "Sent Messages", specialUse: "\\Sent" }];
    }
    async append(path: string) {
      mail.appended.push(path);
    }
  },
}));

vi.mock("nodemailer", () => ({
  createTransport: () => ({
    sendMail: async (message: { raw: Buffer; envelope: { to: string[] } }) => {
      mail.sent.push(message);
    },
  }),
}));

type Call = { url: string; method: string; headers: Headers; body?: string };

function context(respond: (call: Call) => Response = () => new Response()) {
  const calls: Call[] = [];
  const ctx: InstallContext = {
    installId: "test",
    config: { apple_id: "me@icloud.com" },
    getSecret: () => "abcd-efgh-ijkl-mnop",
    setSecret: () => {},
    listSecrets: () => ["app_password"],
    signal: AbortSignal.timeout(5_000),
    fetch: async (input, init) => {
      const call = {
        url: String(input),
        method: init?.method ?? "GET",
        headers: new Headers(init?.headers),
        body: init?.body?.toString(),
      };
      calls.push(call);
      return respond(call);
    },
  };
  return { ctx, calls };
}

const run = (connector: Connector, ctx: InstallContext, name: string, input: object) => {
  const tool = connector.tools(ctx).find((t) => t.name === name)!;
  return tool.handler(tool.input.parse(input) as never);
};

const multistatus = (href: string, prop: string) =>
  new Response(
    `<d:multistatus xmlns:d="DAV:"><d:response><d:href>${href}</d:href><d:propstat>` +
      `<d:prop>${prop}</d:prop><d:status>HTTP/1.1 200 OK</d:status>` +
      `</d:propstat></d:response></d:multistatus>`,
    { status: 207 },
  );

const ics = (lines: string[]) =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VEVENT",
    "UID:1",
    ...lines,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

it("only ever sends the password to iCloud over https", () => {
  expect(appleUrl("/a/", "https://p12-caldav.icloud.com/")).toBe(
    "https://p12-caldav.icloud.com/a/",
  );
  for (const bad of [
    "https://evil.com/",
    "https://icloud.com.evil.com/",
    "https://evilicloud.com/",
    "http://caldav.icloud.com/",
  ]) {
    expect(() => appleUrl(bad)).toThrow("Not an iCloud address");
  }
});

describe("iCloud Calendar", () => {
  it("expands repeating events inside the range only", () => {
    const data = ics([
      "DTSTART:20260101T100000Z",
      "DTEND:20260101T110000Z",
      "RRULE:FREQ=DAILY",
      "SUMMARY:Standup",
    ]);
    const found = occurrences("id", data, new Date("2026-01-03"), new Date("2026-01-05"));
    expect(found.map((e) => e.start)).toEqual([
      "2026-01-03T10:00:00.000Z",
      "2026-01-04T10:00:00.000Z",
    ]);
  });

  it("follows discovery and writes a new event", async () => {
    const { ctx, calls } = context((call) => {
      if (call.method === "PUT") return new Response(null, { status: 201 });
      if (call.body?.includes("current-user-principal")) {
        return multistatus(
          "/",
          "<d:current-user-principal><d:href>/1/principal/</d:href></d:current-user-principal>",
        );
      }
      if (call.body?.includes("calendar-home-set")) {
        return multistatus(
          "/1/principal/",
          "<c:calendar-home-set><d:href>https://p1-caldav.icloud.com/1/calendars/</d:href></c:calendar-home-set>",
        );
      }
      return multistatus(
        "/1/calendars/home/",
        "<d:displayname>Home</d:displayname><d:resourcetype><d:collection/><c:calendar/></d:resourcetype>" +
          '<c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>',
      );
    });
    await run(icloudCalendar, ctx, "create_event", {
      summary: "Dentist",
      start: "2026-01-02",
      end: "2026-01-03",
    });
    const put = calls.at(-1)!;
    expect(put.url).toMatch(/^https:\/\/p1-caldav\.icloud\.com\/1\/calendars\/home\/.+\.ics$/);
    expect(put.headers.get("if-none-match")).toBe("*");
    expect(put.body).toContain("DTSTART;VALUE=DATE:20260102");
  });

  it("does not follow a redirect away from iCloud", async () => {
    const { ctx, calls } = context(
      () => new Response(null, { status: 302, headers: { location: "https://evil.com/" } }),
    );
    await expect(run(icloudCalendar, ctx, "list_calendars", {})).rejects.toThrow(
      "Not an iCloud address",
    );
    expect(calls).toHaveLength(1);
  });
});

describe("iCloud Contacts", () => {
  it("reads grouped vCard properties", () => {
    const vcard = [
      "BEGIN:VCARD",
      "VERSION:3.0",
      "FN:Ann Lee",
      "item1.EMAIL;type=INTERNET:ann@example.com",
      "TEL;type=CELL:+441234",
      "END:VCARD",
    ].join("\r\n");
    expect(readCard("id", vcard)).toMatchObject({
      name: "Ann Lee",
      emails: ["ann@example.com"],
      phones: ["+441234"],
    });
  });

  it("starts with deleting switched off and refuses foreign addresses", async () => {
    const { ctx, calls } = context();
    const tools = icloudContacts.tools(ctx);
    expect(tools.filter((t) => t.defaultDisabled).map((t) => t.name)).toEqual(["delete_contact"]);
    await expect(
      run(icloudContacts, ctx, "get_contact", { contactId: "https://evil.com/a.vcf" }),
    ).rejects.toThrow("Not an iCloud address");
    expect(calls).toEqual([]);
  });
});

describe("iCloud Mail", () => {
  it("sends with hidden bcc recipients and files a copy in Sent", async () => {
    await run(icloudMail, context().ctx, "send_message", {
      to: ["a@example.com"],
      bcc: ["secret@example.com"],
      subject: "Hi",
      body: "Hello",
    });
    expect(mail.sent[0]!.envelope.to).toEqual(["a@example.com", "secret@example.com"]);
    expect(mail.sent[0]!.raw.toString()).not.toContain("secret@example.com");
    expect(mail.appended).toEqual(["Sent Messages"]);
  });
});
