import express from 'express';
import { Hono } from 'hono';
import { getRequestListener } from '@hono/node-server';
import { createServer, getServerPort } from '@devvit/web/server';
import { createTelemetryRouter } from '@devvit/analytics/server/reddit';
import { api } from './routes/api.ts';
import { internal } from './routes/internal.ts';

const app = new Hono();
app.route('/api', api);
app.route('/internal', internal);

/**
 * Devvit Journeys: Reddit's official telemetry adapter (Express) handles
 * /api/telemetry/journey/*, so completions and streaks reach Reddit's Games
 * tab exactly as the SDK intends. It is mounted on its own path so its JSON
 * body parser never touches our other routes. Everything else goes to Hono.
 */
const honoListener = getRequestListener(app.fetch);
const server = express();
server.use('/api/telemetry', createTelemetryRouter({ basePath: '' }));
server.use((req, res) => {
  void honoListener(req, res);
});

createServer(server).listen(getServerPort());
