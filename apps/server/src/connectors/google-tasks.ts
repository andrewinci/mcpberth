import { z } from "zod";
import { googleFetch, googleOAuth, type GoogleRequest } from "./google.js";
import { type Connector, defineTool, type InstallContext } from "./types.js";

const API = "https://tasks.googleapis.com/tasks/v1";

const api = <T>(ctx: InstallContext, path: string, options?: GoogleRequest) =>
  googleFetch<T>(ctx, API + path, options);

interface TaskList {
  id: string;
  title: string;
}

const taskListId = z.string().optional().describe("Task list ID; defaults to the configured one");
const taskFields = {
  title: z.string().min(1),
  notes: z.string().optional(),
  due: z.iso.date().optional().describe("YYYY-MM-DD"),
};
const due = (date?: string) => (date ? { due: `${date}T00:00:00.000Z` } : {});

export const googleTasks: Connector = {
  id: "google-tasks",
  category: "calendar",
  name: "Google Tasks",
  description: "List, add, complete and remove tasks.",
  icon: "✅",
  docsUrl: "https://github.com/andrewinci/mcpberth/blob/main/docs/google.md",
  configSchema: z.object({
    default_task_list: z
      .string()
      .optional()
      .meta({ title: "Default task list", dynamicOptions: true }),
  }),
  oauth: googleOAuth(["tasks"]),
  async options(ctx) {
    const lists = await api<{ items?: TaskList[] }>(ctx, "/users/@me/lists", {
      query: { maxResults: "100" },
    });
    return {
      default_task_list: [
        { value: "", label: "My default list" },
        ...(lists.items ?? []).map((list) => ({ value: list.id, label: list.title })),
      ],
    };
  },
  async healthcheck(ctx) {
    await api(ctx, "/users/@me/lists", { query: { maxResults: "1" } });
  },
  tools(ctx) {
    const tasks = (id?: string) =>
      `/lists/${encodeURIComponent(id || String(ctx.config.default_task_list || "@default"))}/tasks`;
    const task = (list: string | undefined, id: string) =>
      `${tasks(list)}/${encodeURIComponent(id)}`;

    return [
      defineTool({
        name: "list_task_lists",
        description: "List the task lists",
        input: z.object({}),
        handler: async () => api(ctx, "/users/@me/lists"),
      }),
      defineTool({
        name: "list_tasks",
        description: "List tasks",
        input: z.object({ taskListId, showCompleted: z.boolean().optional() }),
        handler: async (input) =>
          api(ctx, tasks(input.taskListId), {
            query: {
              maxResults: "100",
              showCompleted: String(input.showCompleted ?? false),
              // Tasks completed in Google's own apps are hidden ones.
              showHidden: String(input.showCompleted ?? false),
            },
          }),
      }),
      defineTool({
        name: "create_task",
        description: "Add a task",
        input: z.object({ taskListId, ...taskFields }),
        handler: async ({ taskListId: list, due: date, ...fields }) =>
          api(ctx, tasks(list), { method: "POST", body: { ...fields, ...due(date) } }),
      }),
      defineTool({
        name: "update_task",
        description: "Change a task, or mark it completed",
        input: z.object({
          taskListId,
          taskId: z.string().min(1),
          ...z.object(taskFields).partial().shape,
          completed: z.boolean().optional(),
        }),
        handler: async ({ taskListId: list, taskId, due: date, completed, ...fields }) =>
          api(ctx, task(list, taskId), {
            method: "PATCH",
            body: {
              ...fields,
              ...due(date),
              ...(completed !== undefined && {
                status: completed ? "completed" : "needsAction",
                ...(!completed && { completed: null }),
              }),
            },
          }),
      }),
      defineTool({
        name: "delete_task",
        defaultDisabled: true,
        description: "Delete a task",
        input: z.object({ taskListId, taskId: z.string().min(1) }),
        handler: async (input) => {
          await api(ctx, task(input.taskListId, input.taskId), { method: "DELETE" });
          return { deleted: input.taskId };
        },
      }),
    ];
  },
};
