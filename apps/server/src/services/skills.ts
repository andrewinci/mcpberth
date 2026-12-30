import { randomUUID } from "node:crypto";
import type { CatalogSkill, Skill, SkillInput } from "@mcpberth/shared";
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { skills, users } from "../db/schema.js";
import { builtinSkills } from "./builtin-skills.js";

const MAX_SKILLS = 100;

export class SkillError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
  }
}

export class Skills {
  constructor(private readonly db: Db) {}

  list(userId: string): Skill[] {
    return this.db
      .select()
      .from(skills)
      .where(eq(skills.userId, userId))
      .orderBy(asc(skills.name))
      .all()
      .map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        instructions: row.instructions,
        shared: row.shared,
        sourceId: row.sourceId,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      }));
  }

  get(userId: string, id: string): Skill | undefined {
    return this.list(userId).find((skill) => skill.id === id);
  }

  /** Built-in skills and those other people share, noting which this user already has. */
  catalog(userId: string): CatalogSkill[] {
    const own = new Set(this.list(userId).map((skill) => skill.sourceId));
    const shared = this.db
      .select({ skill: skills, email: users.email, name: users.name })
      .from(skills)
      .innerJoin(users, eq(users.id, skills.userId))
      .where(eq(skills.shared, true))
      .orderBy(asc(skills.name))
      .all()
      .map(({ skill, email, name }) => ({
        id: skill.id,
        name: skill.name,
        description: skill.description,
        instructions: skill.instructions,
        builtin: false,
        mine: skill.userId === userId,
        author: name ?? email,
      }));
    const builtin = builtinSkills.map((skill) => ({
      ...skill,
      builtin: true,
      mine: false,
      author: "mcpberth",
    }));
    return [...builtin, ...shared].map((skill) => ({ ...skill, added: own.has(skill.id) }));
  }

  create(userId: string, input: SkillInput, sourceId: string | null = null): Skill {
    const own = this.list(userId);
    if (own.length >= MAX_SKILLS) throw new SkillError("You have too many skills");
    if (own.some((skill) => skill.name === input.name)) {
      throw new SkillError(`You already have a skill called ${input.name}`, 409);
    }
    const now = Date.now();
    const row = {
      id: randomUUID(),
      name: input.name,
      description: input.description,
      instructions: input.instructions,
      shared: input.shared ?? false,
      sourceId,
      createdAt: now,
      updatedAt: now,
    };
    this.db
      .insert(skills)
      .values({ ...row, userId })
      .run();
    return row;
  }

  update(userId: string, id: string, input: SkillInput): Skill {
    const current = this.get(userId, id);
    if (!current) throw new SkillError("Skill not found", 404);
    if (this.list(userId).some((s) => s.id !== id && s.name === input.name)) {
      throw new SkillError(`You already have a skill called ${input.name}`, 409);
    }
    const next = { ...current, ...input, shared: input.shared ?? current.shared };
    next.updatedAt = Date.now();
    this.db.update(skills).set(next).where(eq(skills.id, id)).run();
    return next;
  }

  remove(userId: string, id: string): boolean {
    const where = and(eq(skills.id, id), eq(skills.userId, userId));
    return this.db.delete(skills).where(where).run().changes > 0;
  }

  /** Copies a catalog skill, so that later edits by its author do not reach this user. */
  add(userId: string, catalogId: string): Skill {
    const found = this.catalog(userId).find((skill) => skill.id === catalogId);
    if (!found) throw new SkillError("Skill not found", 404);
    if (found.added || found.mine) throw new SkillError("You already have this skill", 409);
    const names = new Set(this.list(userId).map((skill) => skill.name));
    let name = found.name;
    for (let n = 2; names.has(name); n++) name = `${found.name.slice(0, 44)}-${n}`;
    const { description, instructions } = found;
    return this.create(userId, { name, description, instructions }, found.id);
  }

  unpublish(id: string): boolean {
    return this.db.update(skills).set({ shared: false }).where(eq(skills.id, id)).run().changes > 0;
  }
}
