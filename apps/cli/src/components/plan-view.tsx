import { Box, Text } from "ink";
import type { Plan } from "../utils/schema.js";

export const PlanView = ({ plan }: { plan: Plan }) => (
  <Box
    flexDirection="column"
    marginTop={1}
    marginX={1}
    paddingX={1}
    borderStyle="round"
    borderColor="yellow"
  >
    <Text bold color="yellow">
      Plan
    </Text>
    <Text>{plan.summary}</Text>
    <Box flexDirection="column" marginTop={1}>
      {plan.files.map((file) => (
        <Text key={file.path}>
          <Text color={file.action === "create" ? "green" : "cyan"}>
            {file.action === "create" ? "+ " : "~ "}
            {file.path}
          </Text>
          <Text dimColor> {file.why}</Text>
        </Text>
      ))}
    </Box>
    {plan.packages.length > 0 && (
      <Text>
        <Text dimColor>packages </Text>
        {plan.packages.join(", ")}
      </Text>
    )}
    {plan.components.length > 0 && (
      <Text>
        <Text dimColor>components </Text>
        {plan.components.join(", ")}
      </Text>
    )}
    {plan.actions.length > 0 && (
      <Box flexDirection="column" marginTop={1}>
        <Text color="red">account changes (you approve each one)</Text>
        {plan.actions.map((action) => (
          <Text key={action}>- {action}</Text>
        ))}
      </Box>
    )}
    {plan.env.length > 0 && (
      <Text>
        <Text dimColor>env </Text>
        {plan.env.join(", ")}
      </Text>
    )}
    {plan.todo.length > 0 && (
      <Box flexDirection="column" marginTop={1}>
        <Text dimColor>you will need to</Text>
        {plan.todo.map((step) => (
          <Text key={step}>- {step}</Text>
        ))}
      </Box>
    )}
    <Box marginTop={1}>
      <Text>
        Approve? <Text color="green">y</Text> / <Text color="red">n</Text>
      </Text>
    </Box>
  </Box>
);
