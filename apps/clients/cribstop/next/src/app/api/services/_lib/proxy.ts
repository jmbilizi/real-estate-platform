export { invalidRequest, proxyStaff as proxyServices } from '@/app/api/staff/_lib/proxy';

/** The gateway namespace of the Services API. The service serves `/profiles/*`. Ocelot rewrites. */
export const SERVICES_API = '/services';
