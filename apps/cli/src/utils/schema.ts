import { z } from "zod";

export const planSchema = z.object({
  summary: z.string().describe("One or two sentences on what will change"),
  files: z
    .array(
      z.object({
        path: z.string().describe("Path relative to the project root"),
        action: z.enum(["create", "edit"]),
        why: z.string(),
      }),
    )
    .describe("Every file you will create or edit"),
  packages: z
    .array(z.string())
    .describe("npm packages you will install with installPackages, or empty"),
  components: z
    .array(z.string())
    .describe("shadcn/ui components you will add with runShadcn, or empty"),
  actions: z
    .array(z.string())
    .describe(
      "Account changes you will make with approval tools, e.g. 'apply migration create_notes to Supabase project test-senpai', or empty",
    ),
  env: z
    .array(z.string())
    .describe("Environment variable names the developer must set, or empty"),
  todo: z
    .array(z.string())
    .describe(
      "Steps the developer must do outside the code, e.g. dashboard settings, migrations or commands, or empty",
    ),
});

export type Plan = z.infer<typeof planSchema>;

export const installSchema = z.object({
  packages: z
    .array(z.string())
    .min(1)
    .describe("Packages from the approved plan, e.g. @clerk/nextjs"),
  dev: z.boolean().optional().describe("Install as devDependencies"),
});

export const verifySchema = z.object({});

export const shadcnSchema = z.object({
  command: z
    .enum(["info", "docs", "search", "view", "init", "add"])
    .describe(
      "info, docs, search and view only read. init and add change the project and need an approved plan.",
    ),
  items: z
    .array(z.string())
    .describe(
      "Component or registry item names, e.g. button or @magicui/marquee. Required for docs, view and add.",
    ),
  query: z.string().optional().describe("Search text, for search only"),
});

export const envSchema = z.object({
  values: z
    .array(z.object({ name: z.string(), value: z.string() }))
    .min(1)
    .describe("Public env values to write, e.g. NEXT_PUBLIC_SUPABASE_URL"),
});
