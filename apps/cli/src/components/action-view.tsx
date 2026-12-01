import { Box, Text } from "ink";
import type { Action } from "../utils/actions.js";

export const ActionView = ({ action }: { action: Action }) => (
  <Box
    flexDirection="column"
    marginTop={1}
    marginX={1}
    paddingX={1}
    borderStyle="round"
    borderColor="red"
  >
    <Text bold color="red">
      Account change
    </Text>
    <Text>{action.title}</Text>
    <Box marginTop={1}>
      <Text>{action.details}</Text>
    </Box>
    <Box marginTop={1}>
      <Text>
        Run this on your account? <Text color="green">y</Text> /{" "}
        <Text color="red">n</Text>
      </Text>
    </Box>
  </Box>
);
