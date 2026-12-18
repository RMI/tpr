import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

// index.html carries a default title, description and link-preview tags for
// tools that don't run JavaScript. Every page renders its own (PageMeta), so
// remove the defaults to leave exactly one of each.
document
  .querySelectorAll("head [data-default-meta]")
  .forEach((el) => el.remove());

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
