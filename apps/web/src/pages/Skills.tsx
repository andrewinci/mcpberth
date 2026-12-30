import type { CatalogSkill, Me, Skill, SkillInput } from "@mcpberth/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api } from "../api";
import {
  Button,
  Card,
  Checkbox,
  Empty,
  ErrorText,
  Input,
  Loading,
  PageHeader,
} from "../components/ui";

const blank: SkillInput = { name: "", description: "", instructions: "", shared: false };

/** Reads the frontmatter of a SKILL.md file into the form. */
export function parseSkillFile(text: string): Partial<SkillInput> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text.trim());
  if (!match) return { instructions: text };
  const field = (name: string) =>
    new RegExp(`^${name}:\\s*(.+)$`, "m")
      .exec(match[1]!)?.[1]
      ?.trim()
      .replace(/^(["'])(.*)\1$/, "$2");
  return {
    name: field("name"),
    description: field("description")?.slice(0, 300),
    instructions: match[2]!.trim(),
  };
}

const textarea =
  "w-full rounded-md border border-neutral-300 bg-white px-3 py-2 font-mono text-base sm:text-xs dark:border-neutral-700 dark:bg-neutral-900";

function Editor({ skill, onDone }: { skill?: Skill; onDone: () => void }) {
  const [form, setForm] = useState<SkillInput>(skill ? { ...skill } : blank);
  const save = useMutation({
    mutationFn: () => {
      const { name, description, instructions, shared } = form;
      const body = { name, description, instructions, shared };
      return skill ? api(`/api/skills/${skill.id}`, "PUT", body) : api("/api/skills", "POST", body);
    },
    onSuccess: onDone,
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate();
  };
  // Pasting a whole SKILL.md fills in the other fields.
  const setInstructions = (value: string) => {
    const parsed = value.startsWith("---") ? parseSkillFile(value) : { instructions: value };
    setForm((current) => ({
      ...current,
      name: parsed.name ?? current.name,
      description: parsed.description ?? current.description,
      instructions: parsed.instructions ?? value,
    }));
  };

  return (
    <Card title={skill ? `Edit ${skill.name}` : "New skill"}>
      <form onSubmit={submit} className="space-y-3">
        <label className="block text-sm">
          Name
          <Input
            required
            placeholder="expense-report"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </label>
        <label className="block text-sm">
          When to use it
          <Input
            required
            maxLength={300}
            placeholder="The assistant reads this to decide whether the skill applies"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </label>
        <label className="block text-sm">
          Instructions (Markdown, or paste a whole SKILL.md)
          <textarea
            required
            rows={12}
            className={textarea}
            value={form.instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
        </label>
        <label className="flex items-start gap-2 text-sm">
          <Checkbox
            checked={form.shared ?? false}
            onChange={(e) => setForm({ ...form, shared: e.target.checked })}
          />
          Share in the catalog with everyone on this server. Leave out anything private.
        </label>
        <ErrorText error={save.error} />
        <div className="flex gap-2">
          <Button type="submit" disabled={save.isPending}>
            Save
          </Button>
          <Button variant="outline" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

export function Skills({ me }: { me: Me }) {
  const queryClient = useQueryClient();
  const own = useQuery({ queryKey: ["skills"], queryFn: () => api<Skill[]>("/api/skills") });
  const catalog = useQuery({
    queryKey: ["skills", "catalog"],
    queryFn: () => api<CatalogSkill[]>("/api/skills/catalog"),
  });
  const [editing, setEditing] = useState<Skill | "new">();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["skills"] });
  const add = useMutation({
    mutationFn: (id: string) => api(`/api/skills/catalog/${encodeURIComponent(id)}/add`, "POST"),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/skills/${id}`, "DELETE"),
    onSuccess: refresh,
  });
  const unpublish = useMutation({
    mutationFn: (id: string) => api(`/api/admin/skills/${id}/unpublish`, "POST"),
    onSuccess: refresh,
  });

  const done = () => {
    setEditing(undefined);
    void refresh();
  };

  return (
    <>
      <PageHeader
        title="Skills"
        description="Reusable instructions your assistant can load through your MCP endpoint."
        actions={<Button onClick={() => setEditing("new")}>New skill</Button>}
      />
      <ErrorText error={own.error ?? catalog.error ?? add.error ?? remove.error} />
      {editing && (
        <Editor
          key={editing === "new" ? "new" : editing.id}
          skill={editing === "new" ? undefined : editing}
          onDone={done}
        />
      )}

      <Card title="Your skills">
        {own.isPending && <Loading />}
        {own.data?.length === 0 && <Empty>None yet. Write one, or add one from the catalog.</Empty>}
        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {own.data?.map((skill) => (
            <li key={skill.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {skill.name}
                  {skill.shared && <span className="ml-2 text-xs text-neutral-500">shared</span>}
                </p>
                <p className="text-sm text-neutral-500">{skill.description}</p>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => setEditing(skill)}>
                  Edit
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => confirm(`Delete ${skill.name}?`) && remove.mutate(skill.id)}
                >
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <h2 className="pt-2 font-medium">Skill catalog</h2>
      {catalog.isPending && <Loading />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {catalog.data?.map((skill) => (
          <Card key={skill.id} className="flex flex-col">
            <h3 className="font-medium">{skill.name}</h3>
            <p className="text-xs text-neutral-500">by {skill.author}</p>
            <p className="mt-1 text-sm">{skill.description}</p>
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer text-neutral-500">Read the instructions</summary>
              <pre className="mt-2 max-h-60 overflow-auto text-xs whitespace-pre-wrap">
                {skill.instructions}
              </pre>
            </details>
            <div className="mt-3 flex-1" />
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={skill.added || skill.mine || add.isPending}
                onClick={() => add.mutate(skill.id)}
              >
                {skill.mine ? "Yours" : skill.added ? "Added" : "Add"}
              </Button>
              {me.isAdmin && !skill.builtin && !skill.mine && (
                <Button variant="danger" onClick={() => unpublish.mutate(skill.id)}>
                  Unpublish
                </Button>
              )}
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}
