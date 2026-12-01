import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["brag-output*/**", 
      "apps/desktop/src-tauri/**",
      "**/dist/**",
      "**/node_modules/**",
      "**/.wrangler/**",
      "**/.vercel/**",
      "**/target/**",
      "**/migrations/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  // Node scripts
  { files: ["**/scripts/**/*.{js,mjs,ts}", "eslint.config.js"], languageOptions: { globals: globals.node } },
  // Static website (plain browser JS)
  { files: ["apps/website/**/*.js"], languageOptions: { globals: globals.browser } },
);
