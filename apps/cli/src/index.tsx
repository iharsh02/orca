#!/usr/bin/env node
import { render } from "ink";
import { useEffect, useState } from "react";
import { Chat } from "./components/chat.js";
import { Header } from "./components/header.js";
import { checkProviders, model, type ProviderStatus } from "./utils/agent.js";

export const App = () => {
  const [providers, setProviders] = useState<ProviderStatus[] | null>(null);

  useEffect(() => {
    checkProviders()
      .then(setProviders)
      .catch(() => setProviders([]));
  }, []);

  return (
    <>
      <Header model={model} providers={providers} />
      <Chat />
    </>
  );
};

render(<App />);
