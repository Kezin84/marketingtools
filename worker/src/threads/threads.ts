import { createCookieNicks } from '../inbox/cookieNicks';
import { createThreadsEngine } from './threadsEngine';

export const threadsNicks = createCookieNicks({
  platform: 'threads',
  name: 'Threads',
  hosts: ['threads.com', 'threads.net'],
  idPrefix: 'th',
  dir: 'thmsg',
  alertTag: 'thm',
  maxText: 1000,
  launch: (input, onCookies) => createThreadsEngine({ ...input, onCookies }),
});
