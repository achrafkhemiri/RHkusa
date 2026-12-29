import {
  DnsApi,
  ensureReachableDns,
  FALLBACK_DNS_SERVERS,
} from './dns-fallback';

describe('ensureReachableDns', () => {
  function fakeDns(servers: string[], probe: () => Promise<unknown>) {
    const api: DnsApi & { set: string[][]; probes: number } = {
      set: [],
      probes: 0,
      getServers: () => servers,
      setServers: (list) => api.set.push(list),
      probe: () => {
        api.probes++;
        return probe();
      },
    };
    return api;
  }
  const refused = () =>
    Promise.reject(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }));

  it('passe aux serveurs publics quand le DNS local ne répond pas', async () => {
    const api = fakeDns(['127.0.0.1'], refused);
    await expect(ensureReachableDns({}, api)).resolves.toEqual(
      FALLBACK_DNS_SERVERS,
    );
    expect(api.set).toEqual([FALLBACK_DNS_SERVERS]);
  });

  it('garde un DNS local qui répond, même sans résultat', async () => {
    const working = fakeDns(['127.0.0.1'], () => Promise.resolve(['1.2.3.4']));
    const empty = fakeDns(['::1'], () =>
      Promise.reject(Object.assign(new Error('x'), { code: 'ENOTFOUND' })),
    );
    await expect(ensureReachableDns({}, working)).resolves.toBeNull();
    await expect(ensureReachableDns({}, empty)).resolves.toBeNull();
    expect(working.set).toEqual([]);
    expect(empty.set).toEqual([]);
  });

  it('ne touche pas aux serveurs du réseau', async () => {
    const api = fakeDns(['192.168.1.1', '127.0.0.1'], refused);
    await expect(ensureReachableDns({}, api)).resolves.toBeNull();
    expect(api.probes).toBe(0);
    expect(api.set).toEqual([]);
  });

  it('applique DNS_SERVERS en priorité', async () => {
    const api = fakeDns(['127.0.0.1'], refused);
    await expect(
      ensureReachableDns({ DNS_SERVERS: ' 9.9.9.9, 1.0.0.1 ' }, api),
    ).resolves.toEqual(['9.9.9.9', '1.0.0.1']);
    expect(api.set).toEqual([['9.9.9.9', '1.0.0.1']]);
  });
});
