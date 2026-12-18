import { db } from 'ponder:api';
import schema from 'ponder:schema';
import { Hono } from 'hono';
import { client, graphql } from 'ponder';
import routes from './routes';

const app = new Hono();
app.route('/', routes);
// SQL over HTTP, incl. live queries (/sql/live): consumers subscribe to `SyncState` instead of polling
app.use('/sql/*', client({ db, schema }));
app.use('/', graphql({ db, schema }));

export default app;
