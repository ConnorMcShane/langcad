import { defineConfig } from 'vite';
// Variant: legal comments kept as an explicit boolean option (Vite 8 / rolldown accepts only a boolean here).
export default defineConfig({
  build: {
    minify: true,
    outDir: "dist-legal",
    rolldownOptions: { output: { comments: { legal: true } } },
  },
});
