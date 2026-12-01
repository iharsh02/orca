import { execFile } from "node:child_process";

export type RunResult = { ok: boolean; output: string };

export type Run = (
  command: string,
  args: string[],
  cwd: string,
) => Promise<RunResult>;

export const runCommand: Run = (command, args, cwd) =>
  new Promise((resolve) => {
    const child = execFile(
      command,
      args,
      {
        cwd,
        env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
        timeout: 10 * 60_000,
        maxBuffer: 20 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        resolve({ ok: !error, output: `${stdout}\n${stderr}`.trim() });
      },
    );
    child.stdin?.end();
  });

export const reply = (text: string) => ({
  content: [{ type: "text" as const, text }],
});
