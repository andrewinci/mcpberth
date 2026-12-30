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

const ROOT = "https://contacts.icloud.com/";

async function addressBooks(ctx: InstallContext): Promise<string[]> {
  const home = await davHome(ctx, ROOT, "a:addressbook-home-set");
  const body = `<d:propfind ${NS}><d:prop><d:resourcetype/></d:prop></d:propfind>`;
  const found = await multistatus(ctx, home, "PROPFIND", "1", body);
  return found.filter((r) => hasType(r, "addressbook")).map((r) => r.url);
}

export function readCard(contactId: string, data: string) {
  const card = new ICAL.Component(ICAL.parse(data));
  const values = (name: string) =>
    card.getAllProperties(name).map((property) => String(property.getFirstValue()));
  const first = (name: string) => values(name)[0];
  return {
    contactId,
    name: first("fn"),
    emails: values("email"),
    phones: values("tel"),
    organization: first("org")?.replace(/,+$/, ""),
    birthday: first("bday"),
    note: first("note")?.slice(0, 2_000),
  };
}

const contactId = z.string().min(1).describe("contactId from search_contacts");
const card = (id: string) => {
  if (!id.endsWith(".vcf")) throw new ConnectorError("Not a contact ID");
  return appleUrl(id);
};

export const icloudContacts: Connector = {
  id: "icloud-contacts",
  category: "files",
  name: "iCloud Contacts",
  description: "Search contacts, read their details and add new ones.",
  icon: "📇",
  highlights: [HIGHLIGHT],
  docsUrl: "https://github.com/andrewinci/mcpberth/blob/main/docs/apple.md",
  configSchema: z.object({
    apple_id: z.email().meta({ title: "Apple Account email" }),
    app_password: appPassword,
  }),
  async healthcheck(ctx) {
    await addressBooks(ctx);
  },
  tools: (ctx) => [
    defineTool({
      name: "search_contacts",
      description: "Find contacts by name, email, phone or organisation",
      input: z.object({
        query: z.string().optional(),
        maxResults: z.number().int().min(1).max(200).optional(),
      }),
      handler: async (input) => {
        const body = `<a:addressbook-query ${NS}><d:prop><a:address-data/></d:prop>
          </a:addressbook-query>`;
        const books = await addressBooks(ctx);
        const cards = await Promise.all(
          books.map((book) => multistatus(ctx, book, "REPORT", "1", body)),
        );
        const query = input.query?.toLowerCase();
        return cards
          .flat()
          .filter((r) => r.prop["address-data"])
          .map((r) => readCard(r.url, String(r.prop["address-data"])))
          .filter(
            (c) =>
              !query ||
              [c.name, c.organization, ...c.emails, ...c.phones]
                .join(" ")
                .toLowerCase()
                .includes(query),
          )
          .slice(0, input.maxResults ?? 50);
      },
    }),
    defineTool({
      name: "get_contact",
      description: "Get one contact",
      input: z.object({ contactId }),
      handler: async (input) => {
        const found = await dav(ctx, card(input.contactId), "GET");
        return readCard(input.contactId, await found.response.text());
      },
    }),
    defineTool({
      name: "create_contact",
      description: "Add a contact",
      input: z.object({
        firstName: z.string().min(1),
        lastName: z.string().optional(),
        emails: z.array(z.email()).optional(),
        phones: z.array(z.string()).optional(),
        organization: z.string().optional(),
        note: z.string().optional(),
      }),
      handler: async (input) => {
        const [book] = await addressBooks(ctx);
        if (!book) throw new ConnectorError("No address book found");
        const vcard = new ICAL.Component("vcard");
        const uid = randomUUID();
        vcard.addPropertyWithValue("version", "3.0");
        vcard.addPropertyWithValue("uid", uid);
        const name = [input.firstName, input.lastName].filter(Boolean).join(" ");
        vcard.addPropertyWithValue("fn", name);
        const n = new ICAL.Property("n", vcard);
        n.setValue([input.lastName ?? "", input.firstName, "", "", ""]);
        vcard.addProperty(n);
        for (const email of input.emails ?? []) vcard.addPropertyWithValue("email", email);
        for (const phone of input.phones ?? []) vcard.addPropertyWithValue("tel", phone);
        if (input.organization) vcard.addPropertyWithValue("org", input.organization);
        if (input.note) vcard.addPropertyWithValue("note", input.note);
        const url = new URL(`${uid}.vcf`, book).href;
        await dav(ctx, url, "PUT", {
          headers: { "content-type": "text/vcard; charset=utf-8", "if-none-match": "*" },
          body: vcard.toString(),
        });
        return { contactId: url };
      },
    }),
    defineTool({
      name: "delete_contact",
      description: "Delete a contact permanently",
      defaultDisabled: true,
      input: z.object({ contactId }),
      handler: async (input) => {
        await dav(ctx, card(input.contactId), "DELETE");
        return { deleted: input.contactId };
      },
    }),
  ],
};
