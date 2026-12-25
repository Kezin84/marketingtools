import { createCookieNicks } from '../inbox/cookieNicks';

export const instagramNicks = createCookieNicks({
  platform: 'instagram',
  name: 'Instagram',
  hosts: ['instagram.com'],
  idPrefix: 'ig',
  dir: 'igmsg',
  alertTag: 'igm',
  maxText: 1000,
});
