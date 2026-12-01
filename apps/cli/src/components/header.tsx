import { Box, Text } from "ink";
import type { ProviderStatus } from "../utils/agent.js";

const providerText = (providers: ProviderStatus[] | null) => {
  if (providers === null) return "checking…";
  if (providers.length === 0) return "none";
  return providers
    .map(({ name, status }) =>
      status === "connected" ? `${name} ✓` : `${name} ✗ ${status}`,
    )
    .join(", ");
};

export const Header = ({
  model,
  providers,
}: {
  model: string;
  providers: ProviderStatus[] | null;
}) => (
  <Box flexDirection="column" paddingX={1}>
    <Text>
      <Text color="green" bold>
        sprat
      </Text>
      <Text dimColor> · Powered by Claude · {process.cwd()}</Text>
    </Text>
    <Text dimColor>
      model {model} · providers: {providerText(providers)}
    </Text>
  </Box>
);
