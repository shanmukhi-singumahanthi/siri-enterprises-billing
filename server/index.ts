import { env } from './config/env.js';
import { app } from './app.js';

app.listen(env.PORT, () => {
  console.log(
    `[SIRI ENTERPRISES API] Running in ${env.NODE_ENV} mode on http://localhost:${env.PORT} (DATABASE_URL: ${env.DATABASE_URL ? 'configured' : 'MISSING'})`
  );
});
