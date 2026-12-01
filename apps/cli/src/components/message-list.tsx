import { Box, Text } from "ink";

export type Role = "you" | "sprat" | "info";
export type Line = { id: number; role: Role; text: string };

const colors = { you: "cyan", sprat: "green", info: "gray" } as const;

export const MessageList = ({ lines }: { lines: Line[] }) => (
  <Box flexDirection="column" paddingX={1}>
    {lines.map((line) => (
      <Box key={line.id} marginTop={line.role === "you" ? 1 : 0}>
        <Text color={colors[line.role]}>
          {line.role === "info" ? "  " : `${line.role} › `}
        </Text>
        <Text dimColor={line.role === "info"}>{line.text}</Text>
      </Box>
    ))}
  </Box>
);
