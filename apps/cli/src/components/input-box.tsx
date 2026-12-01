import { Box, Text } from "ink";

export const InputBox = ({ value, busy }: { value: string; busy: boolean }) => (
  <Box marginTop={1} paddingX={1}>
    {busy ? (
      <Text color="yellow">sprat is thinking…</Text>
    ) : (
      <Text>
        <Text color="cyan">› </Text>
        {value}
        <Text inverse> </Text>
      </Text>
    )}
  </Box>
);
