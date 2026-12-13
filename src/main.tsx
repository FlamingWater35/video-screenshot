import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import App from "./App";
import { bootstrap } from "./lib/bootstrap";
import "./styles.css";

const container = document.getElementById("root");
if (!container) throw new Error("Root element missing");

// Settings and runtime facts are ready before the first paint: no placeholder
// output directory flash, no late keybinding swap.
bootstrap().finally(() => {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
