export type Action = { title: string; details: string };

export type OnAction = (action: Action) => Promise<boolean>;

export const describeAction = (tool: string, input: unknown): Action => {
  const args = (input ?? {}) as Record<string, unknown>;
  const text = (key: string) =>
    typeof args[key] === "string" ? (args[key] as string) : null;
  const short = tool.split("__").pop() ?? tool;
  const parts = [
    short,
    text("name") && `"${text("name")}"`,
    text("project_id") && `on project ${text("project_id")}`,
    text("region") && `in ${text("region")}`,
    text("organization_id") && `for organization ${text("organization_id")}`,
  ].filter(Boolean);
  return {
    title: parts.join(" "),
    details: text("query") ?? JSON.stringify(input, null, 2),
  };
};
