import "./polyfills"; // must be first: sets up Buffer before stellar-sdk loads
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "@fontsource/alfa-slab-one/latin-400.css";
import "@fontsource/atkinson-hyperlegible/latin-400.css";
import "@fontsource/atkinson-hyperlegible/latin-700.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
