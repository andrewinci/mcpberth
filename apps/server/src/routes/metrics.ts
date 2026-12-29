import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { sha256 } from "../crypto.js";

export function metricsRoutes(app: FastifyInstance, { env, monitoring }: AppContext) {
  app.get("/metrics", async (request, reply) => {
    if (!env.METRICS_TOKEN) return reply.code(404).send({ error: "Not found" });
    const expected = Buffer.from(sha256(`Bearer ${env.METRICS_TOKEN}`));
    if (!timingSafeEqual(Buffer.from(sha256(request.headers.authorization ?? "")), expected)) {
      return reply.code(401).header("www-authenticate", "Bearer").send({ error: "Unauthorized" });
    }
    return reply.type(monitoring.registry.contentType).send(await monitoring.registry.metrics());
  });
}
