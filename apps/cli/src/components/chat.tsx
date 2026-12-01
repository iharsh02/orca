import { useApp, useInput } from "ink";
import { useRef, useState } from "react";
import type { Action } from "../utils/actions.js";
import { ask } from "../utils/agent.js";
import type { Plan } from "../utils/schema.js";
import { ActionView } from "./action-view.js";
import { InputBox } from "./input-box.js";
import { type Line, MessageList, type Role } from "./message-list.js";
import { PlanView } from "./plan-view.js";

type Pending =
  | { kind: "plan"; plan: Plan; answer: (approved: boolean) => void }
  | { kind: "action"; action: Action; answer: (approved: boolean) => void };

export const Chat = () => {
  const { exit } = useApp();
  const [lines, setLines] = useState<Line[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const sessionId = useRef<string | undefined>(undefined);
  const nextId = useRef(0);

  const add = (role: Role, text: string) =>
    setLines((previous) => [...previous, { id: nextId.current++, role, text }]);

  const onPlan = (plan: Plan) =>
    new Promise<boolean>((resolve) => {
      setPending({ kind: "plan", plan, answer: resolve });
    });

  const onAction = (action: Action) =>
    new Promise<boolean>((resolve) => {
      setPending({ kind: "action", action, answer: resolve });
    });

  const send = async (prompt: string) => {
    add("you", prompt);
    setBusy(true);
    try {
      for await (const message of ask(
        prompt,
        sessionId.current,
        onPlan,
        onAction,
      )) {
        if (message.type === "assistant") {
          for (const block of message.message.content) {
            if (block.type === "text" && block.text.trim()) {
              add("sprat", block.text.trim());
            } else if (
              block.type === "tool_use" &&
              block.name !== "mcp__sprat__submitPlan"
            ) {
              const input = block.input as {
                file_path?: string;
                packages?: string[];
                values?: { name: string }[];
              };
              const target =
                input.file_path ??
                input.packages?.join(" ") ??
                input.values?.map((value) => value.name).join(" ");
              const name = block.name.replace("mcp__sprat__", "");
              add("info", `${name}${target ? ` ${target}` : ""}`);
            }
          }
        } else if (message.type === "result") {
          sessionId.current = message.session_id;
          const auth = message.credential_expires_at
            ? "subscription"
            : "api key";
          const turns = `${message.num_turns} turn${message.num_turns === 1 ? "" : "s"}`;
          const status =
            message.subtype === "success" ? "" : ` · ${message.subtype}`;
          add(
            "info",
            `${auth} · ${turns} · ~$${message.total_cost_usd.toFixed(4)} session total${status}`,
          );
        }
      }
    } catch (error) {
      add("info", `error: ${String(error)}`);
    } finally {
      setPending(null);
      setBusy(false);
    }
  };

  useInput((char, key) => {
    if (pending) {
      if (char === "y" || char === "n") {
        const approved = char === "y";
        const what = pending.kind === "plan" ? "plan" : "account change";
        add("info", `${what} ${approved ? "approved" : "declined"}`);
        pending.answer(approved);
        setPending(null);
      }
      return;
    }
    if (busy) return;
    if (key.return) {
      const prompt = input.trim();
      setInput("");
      if (prompt === "exit") exit();
      else if (prompt) void send(prompt);
    } else if (key.backspace || key.delete) {
      setInput((previous) => previous.slice(0, -1));
    } else if (char && !key.ctrl && !key.meta) {
      setInput((previous) => previous + char);
    }
  });

  return (
    <>
      <MessageList lines={lines} />
      {pending?.kind === "plan" ? (
        <PlanView plan={pending.plan} />
      ) : pending?.kind === "action" ? (
        <ActionView action={pending.action} />
      ) : (
        <InputBox value={input} busy={busy} />
      )}
    </>
  );
};
