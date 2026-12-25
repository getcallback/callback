/**
 * Loaded before an engine script (KEEP_OUT in refused.mjs). A link can lead on to a refused site, and only the
 * script sees that. So no refused site gets an address here: not for the script, and not for the browser it
 * starts, which the engine sends through this process (engine/lib/egress-proxy.mjs).
 */
import dns from 'node:dns';
import { refusesSoftware } from './refused.mjs';

const refusal = (host) => refusesSoftware(`https://${host}`) && Object.assign(new Error(`${host} lets no software in`), { code: 'ENOTFOUND' });

// A Proxy keeps what util.promisify and the engine's own cache (engine/providers/_dns-cache.mjs) read off the function.
dns.lookup = new Proxy(dns.lookup, {
  apply(lookup, self, args) {
    const no = refusal(args[0]);
    return no ? process.nextTick(args.at(-1), no) : Reflect.apply(lookup, self, args);
  },
});
dns.promises.lookup = new Proxy(dns.promises.lookup, {
  apply(lookup, self, args) {
    const no = refusal(args[0]);
    return no ? Promise.reject(no) : Reflect.apply(lookup, self, args);
  },
});
