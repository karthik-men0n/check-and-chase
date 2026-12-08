import { defineConfig } from 'vite';

/**
 * Plain browser preview of the client, outside Reddit. The game detects that
 * the Devvit server is missing and plays an unranked local challenge.
 * Open /game.html (add ?piece=bishop&size=10 to try other combinations).
 */
export default defineConfig({
  root: 'src/client',
  server: { port: 5199, strictPort: true },
});
