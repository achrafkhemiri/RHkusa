import { promises as dnsPromises, getServers, setServers } from 'node:dns';
import { Logger } from '@nestjs/common';

/** Serveurs DNS publics, si ceux du système sont injoignables. */
export const FALLBACK_DNS_SERVERS = ['8.8.8.8', '1.1.1.1'];

const LOOPBACK = /^(127\.|::1$|\[::1\])/;

export interface DnsApi {
  getServers(): string[];
  setServers(servers: string[]): void;
  /** Résout un nom avec les serveurs donnés ; rejette si aucun ne répond. */
  probe(servers: string[], hostname: string): Promise<unknown>;
}

const nodeDns: DnsApi = {
  getServers,
  setServers,
  probe: (servers, hostname) => {
    const resolver = new dnsPromises.Resolver({ timeout: 2_000, tries: 1 });
    resolver.setServers(servers);
    return resolver.resolve4(hostname);
  },
};

/**
 * Sous Windows, Node lit parfois mal la configuration DNS du système et ne garde que
 * 127.0.0.1, où rien ne répond : les adresses mongodb+srv:// échouent alors
 * (« querySrv ECONNREFUSED »), alors que le reste du système résout normalement.
 * DNS_SERVERS (liste séparée par des virgules) impose des serveurs ; sinon, si les serveurs
 * vus par Node sont tous locaux et ne répondent pas, on passe à des serveurs publics.
 * Renvoie les serveurs retenus quand ils ont été changés.
 */
export async function ensureReachableDns(
  env: NodeJS.ProcessEnv = process.env,
  api: DnsApi = nodeDns,
): Promise<string[] | null> {
  const configured = (env.DNS_SERVERS ?? '')
    .split(',')
    .map((server) => server.trim())
    .filter(Boolean);
  if (configured.length) {
    api.setServers(configured);
    return configured;
  }

  const current = api.getServers();
  if (!current.length || !current.every((server) => LOOPBACK.test(server))) {
    return null;
  }
  try {
    await api.probe(current, 'localhost.mongodb.net');
    return null;
  } catch (error) {
    const code = (error as { code?: string }).code;
    // Le serveur local répond, même sans résultat : il fonctionne.
    if (code === 'ENOTFOUND' || code === 'ENODATA') return null;
  }
  api.setServers(FALLBACK_DNS_SERVERS);
  new Logger('Dns').warn(
    `Serveur DNS local injoignable (${current.join(', ')}) : utilisation de ${FALLBACK_DNS_SERVERS.join(', ')}. Définir DNS_SERVERS pour en choisir d'autres.`,
  );
  return FALLBACK_DNS_SERVERS;
}
