import { logsRoutes } from '../stack-logs/routes.ts';
import { previewRoutes } from '../preview/routes.ts';
import type { Route } from '../router.ts';
import { setupRoutes } from '../setup/routes.ts';
import { storedSetupRoutes } from '../stored-setup/routes.ts';
import { pingRoute } from './ping.ts';
import { sessionEventsRoute } from './session-events.ts';

export const routes: readonly Route[] = [pingRoute, sessionEventsRoute, ...previewRoutes, ...logsRoutes, ...setupRoutes, ...storedSetupRoutes];
