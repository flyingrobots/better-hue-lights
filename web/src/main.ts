import { createApp } from "vue";
import App from "./App.vue";
import { adoptOldKeys } from "@/lib/browser-data";
import "vue-sonner/style.css";
import "./index.css";

try {
  adoptOldKeys(localStorage);
} catch {
  // A browser that blocks storage has no old choices to move.
}

createApp(App).mount("#app");
