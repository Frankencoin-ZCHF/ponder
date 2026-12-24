import { db } from 'ponder:api';
import schema from 'ponder:schema';
import { Hono } from 'hono';
import { graphql } from 'ponder';
import routes from './routes';

const app = new Hono();
app.route('/', routes);
app.use('/', graphql({ db, schema }));

export default app;
