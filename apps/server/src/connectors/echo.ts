import { z } from "zod";
import { type Connector, defineTool } from "./types.js";

export const echo: Connector = {
  id: "echo",
  category: "developer",
  name: "Echo",
  description: "Returns whatever you send it. Useful for checking that your client is connected.",
  icon: "🔁",
  configSchema: z.object({
    prefix: z.string().optional().meta({ title: "Prefix", description: "Added before each reply" }),
  }),
  tools: (ctx) => [
    defineTool({
      name: "echo",
      description: "Echo a message back",
      input: z.object({ message: z.string() }),
      handler: async ({ message }) => `${ctx.config.prefix ?? ""}${message}`,
    }),
  ],
  healthcheck: async () => {},
};
