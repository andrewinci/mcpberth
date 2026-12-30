import { ResourceNotFoundError } from "@modelcontextprotocol/server";
import { skillEntry, type SkillSource } from "@modelcontextprotocol/server/ext/skills";
import type { Skill } from "@mcpberth/shared";
import type { Skills } from "../services/skills.js";

/** Our names may repeat or end in a dash, which the Agent Skills format does not allow. */
function skillNames(skills: Skill[]): Map<string, Skill> {
  const byName = new Map<string, Skill>();
  for (const skill of skills) {
    let base = skill.name.replace(/-+/g, "-").replace(/-$/, "");
    // Claude reserves this one and may hide every skill of a server that uses it.
    if (base === "anthropic-skills") base = "my-skills";
    let name = base;
    for (let n = 2; byName.has(name); n++) name = `${base}-${n}`;
    byName.set(name, skill);
  }
  return byName;
}

export function skillFile(name: string, skill: Skill): string {
  // A JSON string is a valid YAML one. Claude rejects "---" inside frontmatter values.
  const description = JSON.stringify(skill.description.replace(/-{3,}/g, "—"));
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n${skill.instructions}\n`;
}

/**
 * One user's skills, served over the MCP Skills extension. Read afresh on every request, so that
 * edits show at once.
 */
export function userSkillSource(
  skills: Skills,
  userId: string,
  onLoad: (skill: Skill) => void,
): SkillSource {
  const files = () =>
    new Map(
      [...skillNames(skills.list(userId))].map(([name, skill]) => [
        `skill://${name}/SKILL.md`,
        { name, skill, text: skillFile(name, skill) },
      ]),
    );
  const entry = ({ name, text }: { name: string; text: string }) =>
    skillEntry(name, { "SKILL.md": text });

  return {
    list: async () => ({ skills: await Promise.all([...files().values()].map(entry)) }),
    get: async (uri) => {
      const file = files().get(uri);
      return file && entry(file);
    },
    read: async (uri) => {
      const file = files().get(uri);
      if (!file) throw new ResourceNotFoundError(uri);
      onLoad(file.skill);
      return { text: file.text, mimeType: "text/markdown" };
    },
  };
}
