import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { Reader } from "./reader.js";
import type { Store } from "./store.js";

/** Read-only tools over what everyone may see. No model runs here, so callers only spend their own. */
export function mcpHandler(store: Store, version: string) {
  return createMcpHandler(async () => {
    const reader = new Reader(store, 1);
    const { name } = await store.get("assistant");
    const server = new McpServer({ name: "openwhoami", title: name, version }, {
      instructions: `${name} answers questions about the person who runs this server. Every statement says what it rests on: "linked" has a public source you can open, "private_source" was checked against a source that is not public, and "self_declared" is the person's own statement. Say which one it is when you repeat a claim, and do not fill gaps with guesses.`,
    });
    const readOnly = { readOnlyHint: true, openWorldHint: false };
    const reply = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });

    server.registerTool("get_profile", { description: "Who this person is: name, summary, skills and how to get in touch.", annotations: readOnly },
      async () => reply(await reader.profile()));
    server.registerTool("get_experience", { description: "Work, education, memberships, certifications and publications, newest first.", annotations: readOnly },
      async () => reply(await reader.experience()));
    server.registerTool("list_projects", { description: "Projects with a short description and the technologies they use.", annotations: readOnly },
      async () => reply(await reader.projects()));
    server.registerTool("get_project", {
      description: "Everything published about one project, with evidence.", annotations: readOnly,
      inputSchema: z.object({ id: z.string().regex(/^\d{1,18}$/).describe("The id from list_projects") }),
    }, async ({ id }) => {
      const project = await reader.project(id);
      return project ? reply(project) : { ...reply({ error: "No such project." }), isError: true };
    });
    server.registerTool("search_facts", {
      description: "Search published facts by keyword, for example a technology or an employer.", annotations: readOnly,
      inputSchema: z.object({ query: z.string().min(1).max(200), limit: z.number().int().min(1).max(50).default(20) }),
    }, async ({ query, limit }) => reply(await reader.search(query, limit)));
    return server;
  });
}
